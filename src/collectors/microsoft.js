import { fetchSource, SourceError } from '../lib/http.js';
import { STATUS, worst, fromFreeText } from '../lib/status.js';
import { stripHtml, truncate } from '../lib/time.js';

export const MS_STATUS_BASE = 'https://status.cloud.microsoft';

// ---------- Página pública oficial (status.cloud.microsoft) ----------
// JSON público que alimenta a própria página oficial da Microsoft. Não é uma API
// documentada, por isso é marcado com confiabilidade "média" e qualquer valor de
// status não reconhecido vira "Sem dados" (nunca é interpretado por suposição).

function publicSource(feed) {
  return {
    name: 'Microsoft Service Status (status.cloud.microsoft)',
    type: feed === 'mac' ? 'JSON público da página oficial · cobertura parcial' : 'JSON público da página oficial · não documentado',
    url: `${MS_STATUS_BASE}/`,
    confidence: 'média',
  };
}

export function parseMicrosoftPublic(data, { feed, workload }) {
  const items = Array.isArray(data) ? data : data ? [data] : [];
  if (!items.length) throw new Error('Resposta vazia da página de status da Microsoft');
  let item = items[0];
  if (workload) {
    item = items.find((x) => x.ServiceWorkloadName === workload || x.ServiceDisplayName === workload);
    if (!item) throw new Error(`Serviço ${workload} não encontrado na página da Microsoft`);
  }
  const raw = item.Status;
  const status = fromFreeText(raw);
  const message = truncate(stripHtml(item.Message || ''), 400);
  const title = stripHtml(item.Title || '');
  const incidents = [];
  if (status && status !== STATUS.OPERATIONAL) {
    incidents.push({
      id: `ms:${feed}:${item.Id || title || raw}`,
      title: truncate(title || `Microsoft informa: ${raw}`, 140),
      level: status,
      startedAt: item.AuthoredDateTime && !item.AuthoredDateTime.startsWith('0001') ? item.AuthoredDateTime : null,
      updatedAt: item.LastUpdatedTime || null,
      url: `${MS_STATUS_BASE}/`,
      description: message,
    });
  }
  const note = feed === 'mac'
    ? 'Esta fonte pública só registra falhas amplas que impedem o acesso ao Service Health. Para cobertura completa do tenant, configure a Microsoft Graph (ver README).'
    : null;
  if (!status) {
    return { status: STATUS.UNKNOWN, summary: `Status não reconhecido publicado pela Microsoft: "${raw}". Confira o link oficial.`, incidents, source: publicSource(feed), note };
  }
  return {
    status,
    summary: status === STATUS.OPERATIONAL ? 'Nenhum problema publicado pela Microsoft.' : (title || message || `Microsoft informa: ${raw}`),
    incidents,
    source: publicSource(feed),
    note,
  };
}

export async function collectMicrosoftPublic(service, ctx) {
  const feed = service.params.feed;
  const data = await ctx.shared(`ms:${feed}`, () => fetchSource(`${MS_STATUS_BASE}/api/posts/${feed}`, { fetchImpl: ctx.fetch, timeoutMs: ctx.timeoutMs }));
  return parseMicrosoftPublic(data, service.params);
}

// ---------- Microsoft Graph (API oficial, opcional) ----------
// Requer registro de app no Entra ID com permissão ServiceHealth.Read.All (aplicativo)
// e os segredos MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET.

export function graphConfigured(env) {
  return Boolean(env?.MS_TENANT_ID && env?.MS_CLIENT_ID && env?.MS_CLIENT_SECRET);
}

export function parseGraph(overviews, issues, wanted) {
  const list = overviews?.value;
  if (!Array.isArray(list)) throw new Error('Formato inesperado da Microsoft Graph');
  const selected = list.filter((o) => wanted.includes(o.service));
  if (!selected.length) throw new Error('Nenhum dos serviços configurados foi encontrado na Graph');
  const statuses = selected.map((o) => fromFreeText(o.status) || STATUS.UNKNOWN);
  const incidents = (issues?.value || [])
    .filter((i) => !i.isResolved && wanted.includes(i.service))
    .map((i) => ({
      id: `graph:${i.id}`,
      title: truncate(`${i.service}: ${i.title}`, 140),
      level: fromFreeText(i.status) || (i.classification === 'incident' ? STATUS.OUTAGE : STATUS.DEGRADED),
      startedAt: i.startDateTime,
      updatedAt: i.lastModifiedDateTime,
      url: `https://admin.microsoft.com/Adminportal/Home#/servicehealth/:/alerts/${encodeURIComponent(i.id)}`,
      description: truncate(i.impactDescription || '', 400),
    }));
  const status = worst(statuses);
  const affected = selected.filter((o, k) => statuses[k] !== STATUS.OPERATIONAL).map((o) => o.service);
  return {
    status,
    summary: status === STATUS.OPERATIONAL ? 'Todos os serviços do tenant operacionais.' : `Afetados: ${affected.join(', ')}.`,
    incidents,
    source: { name: 'Microsoft Graph · Service Health', type: 'API oficial documentada', url: 'https://admin.microsoft.com/Adminportal/Home#/servicehealth', confidence: 'alta' },
  };
}

export async function collectMicrosoftGraph(service, ctx) {
  const { env } = ctx;
  const tokenRes = await fetchSource(`https://login.microsoftonline.com/${encodeURIComponent(env.MS_TENANT_ID)}/oauth2/v2.0/token`, {
    method: 'POST',
    fetchImpl: ctx.fetch,
    timeoutMs: ctx.timeoutMs,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.MS_CLIENT_ID,
      client_secret: env.MS_CLIENT_SECRET,
      scope: 'https://graph.microsoft.com/.default',
      grant_type: 'client_credentials',
    }).toString(),
  });
  if (!tokenRes?.access_token) throw new SourceError('Não foi possível autenticar na Microsoft Graph', { kind: 'auth' });
  const headers = { authorization: `Bearer ${tokenRes.access_token}` };
  const [overviews, issues] = await Promise.all([
    fetchSource('https://graph.microsoft.com/v1.0/admin/serviceAnnouncement/healthOverviews', { fetchImpl: ctx.fetch, timeoutMs: ctx.timeoutMs, headers }),
    fetchSource('https://graph.microsoft.com/v1.0/admin/serviceAnnouncement/issues?$filter=isResolved%20eq%20false&$top=50', { fetchImpl: ctx.fetch, timeoutMs: ctx.timeoutMs, headers }),
  ]);
  return parseGraph(overviews, issues, service.params.graphServices);
}
