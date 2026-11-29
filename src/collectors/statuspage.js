import { fetchSource } from '../lib/http.js';
import {
  STATUS, worst, fromStatuspageComponent, fromStatuspageIndicator, fromStatuspageImpact,
} from '../lib/status.js';
import { stripHtml, truncate } from '../lib/time.js';

// Coletor para páginas no padrão Statuspage /api/v2 (Atlassian Statuspage e
// páginas compatíveis, como incident.io usada pelo ClickUp).
export function parseStatuspage(summary, incidentsDoc, base) {
  if (!summary || typeof summary !== 'object' || !summary.status) throw new Error('Formato inesperado do Statuspage');
  const pageUrl = summary.page?.url || base;
  const statuses = [];

  const ind = fromStatuspageIndicator(summary.status.indicator);
  if (ind) statuses.push(ind);

  for (const c of summary.components || []) {
    if (c.group) continue;
    const s = fromStatuspageComponent(c.status);
    if (s) statuses.push(s);
  }

  const incidents = [];
  const open = (summary.incidents || incidentsDoc?.incidents || [])
    .filter((i) => i && !['resolved', 'postmortem', 'completed'].includes(i.status) && !i.resolved_at);
  for (const i of open) {
    const lvl = fromStatuspageImpact(i.impact);
    statuses.push(lvl);
    const last = (i.incident_updates || [])[0];
    incidents.push({
      id: `${base}:${i.id}`,
      title: truncate(i.name || 'Incidente', 140),
      level: lvl,
      startedAt: i.started_at || i.created_at,
      updatedAt: i.updated_at || i.created_at,
      url: i.shortlink || `${pageUrl.replace(/\/$/, '')}/incidents/${i.id}`,
      description: truncate(stripHtml(last?.body || ''), 400),
    });
  }

  for (const m of summary.scheduled_maintenances || []) {
    if (m.status !== 'in_progress' && m.status !== 'verifying') continue;
    statuses.push(STATUS.MAINTENANCE);
    incidents.push({
      id: `${base}:${m.id}`,
      title: truncate(m.name || 'Manutenção programada', 140),
      level: STATUS.MAINTENANCE,
      startedAt: m.scheduled_for || m.created_at,
      updatedAt: m.updated_at || m.created_at,
      url: m.shortlink || `${pageUrl.replace(/\/$/, '')}/incidents/${m.id}`,
      description: truncate(stripHtml((m.incident_updates || [])[0]?.body || ''), 400),
    });
  }

  const status = statuses.length ? worst(statuses) : STATUS.UNKNOWN;
  const desc = summary.status.description;
  return {
    status,
    summary: status === STATUS.OPERATIONAL ? 'Todos os componentes operacionais.' : (desc ? `Fornecedor informa: ${desc}.` : 'Alteração de status publicada pelo fornecedor.'),
    incidents,
    source: { name: summary.page?.name ? `Status oficial ${summary.page.name}` : 'Página oficial de status', type: 'API JSON oficial (/api/v2)', url: pageUrl, confidence: 'alta' },
  };
}

export async function collectStatuspage(service, ctx) {
  const base = service.params.base.replace(/\/$/, '');
  const summary = await fetchSource(`${base}/api/v2/summary.json`, { fetchImpl: ctx.fetch, timeoutMs: ctx.timeoutMs });
  let incidentsDoc = null;
  // Algumas páginas compatíveis (ex.: ClickUp/incident.io) não trazem incidentes no summary.
  if (!Array.isArray(summary.incidents)) {
    try {
      incidentsDoc = await fetchSource(`${base}/api/v2/incidents/unresolved.json`, { fetchImpl: ctx.fetch, timeoutMs: ctx.timeoutMs });
    } catch {
      incidentsDoc = await fetchSource(`${base}/api/v2/incidents.json`, { fetchImpl: ctx.fetch, timeoutMs: ctx.timeoutMs });
    }
  }
  return parseStatuspage(summary, incidentsDoc, base);
}
