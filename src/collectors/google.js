import { fetchSource } from '../lib/http.js';
import { STATUS, worst } from '../lib/status.js';
import { stripHtml, truncate } from '../lib/time.js';
import { GOOGLE_DASHBOARD } from '../services.js';

export const GOOGLE_INCIDENTS_URL = 'https://www.google.com/appsstatus/dashboard/incidents.json';

const SOURCE = {
  name: 'Google Workspace Status Dashboard',
  type: 'JSON oficial (incidents.json)',
  url: GOOGLE_DASHBOARD,
  confidence: 'alta',
};

function impactToStatus(impact) {
  if (impact === 'SERVICE_OUTAGE') return STATUS.OUTAGE;
  if (impact === 'SERVICE_DISRUPTION') return STATUS.DEGRADED;
  return null; // SERVICE_INFORMATION: aviso informativo, não altera o status
}

export function isGoogleIncidentActive(inc, now = Date.now()) {
  if (!inc) return false;
  if (inc.end) {
    const end = Date.parse(inc.end);
    if (!Number.isNaN(end) && end <= now) return false;
  }
  return inc.most_recent_update?.status !== 'AVAILABLE' || !inc.end;
}

export function parseGoogle(incidents, { productId, productTitle }, now = Date.now()) {
  if (!Array.isArray(incidents)) throw new Error('Formato inesperado do Google (esperado array)');
  const mine = incidents.filter((inc) =>
    (inc.affected_products || []).some((p) => p.id === productId || p.title === productTitle) && isGoogleIncidentActive(inc, now));

  const out = [];
  const statuses = [];
  for (const inc of mine) {
    const s = impactToStatus(inc.status_impact);
    if (s) statuses.push(s);
    const text = stripHtml(inc.most_recent_update?.text || inc.external_desc || '');
    const summary = (text.match(/Summary:\s*(.*?)(Description:|$)/i)?.[1] || text).trim();
    out.push({
      id: `google:${inc.id}`,
      title: truncate(summary || inc.service_name || 'Incidente Google Workspace', 140),
      level: s || 'info',
      startedAt: inc.begin || inc.created,
      updatedAt: inc.modified || inc.created,
      url: GOOGLE_DASHBOARD + (inc.uri || `incidents/${inc.id}`),
      description: truncate(text, 400),
    });
  }
  const status = statuses.length ? worst(statuses) : STATUS.OPERATIONAL;
  const summary = status === STATUS.OPERATIONAL
    ? (out.length ? 'Operacional, com aviso informativo publicado pelo Google.' : 'Nenhum incidente ativo publicado pelo Google.')
    : `${out.length} incidente(s) ativo(s) publicado(s) pelo Google.`;
  return { status, summary, incidents: out, source: SOURCE };
}

export async function collectGoogle(service, ctx) {
  const data = await ctx.shared('google', () => fetchSource(GOOGLE_INCIDENTS_URL, { fetchImpl: ctx.fetch, timeoutMs: ctx.timeoutMs }));
  return parseGoogle(data, service.params, ctx.now);
}
