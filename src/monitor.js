import { SERVICES, GROUPS } from './services.js';
import { COLLECTORS, resolveCollector } from './collectors/index.js';
import { STATUS, STATUS_LABEL } from './lib/status.js';
import { loadState, saveState, appendHistory } from './lib/store.js';
import { dispatchAlerts, alertChannels } from './lib/alerts.js';

export const MONITOR_FAIL_THRESHOLD = 3; // 3 falhas seguidas (~15 min) antes de alertar
const SENT_KEYS_MAX = 200;

function counts(services) {
  const c = { operational: 0, degraded: 0, outage: 0, maintenance: 0, unknown: 0, unconfirmed: 0 };
  for (const s of services) c[s.status] = (c[s.status] || 0) + 1;
  return c;
}

function overall(c) {
  if (c.outage) return { status: STATUS.OUTAGE, text: 'Há interrupção confirmada em pelo menos um serviço.' };
  if (c.degraded) return { status: STATUS.DEGRADED, text: 'Há instabilidade confirmada em pelo menos um serviço.' };
  if (c.maintenance) return { status: STATUS.MAINTENANCE, text: 'Há manutenção em andamento.' };
  if (c.unknown) return { status: STATUS.UNKNOWN, text: 'Todos os serviços com dados estão operacionais, mas algumas fontes não responderam.' };
  return { status: STATUS.OPERATIONAL, text: 'Todos os serviços com fonte oficial estão operacionais.' };
}

/**
 * Executa uma verificação completa: consulta as fontes, compara com o estado
 * anterior, registra histórico, envia alertas deduplicados e grava no KV.
 */
export async function runCheck({ env, kv, fetchImpl, now = Date.now(), trigger = 'cron', services = SERVICES, dashboardUrl } = {}) {
  const started = Date.now();
  const nowIso = new Date(now).toISOString();
  const prev = (await loadState(kv)) || { services: {}, alerts: { sent: [] } };
  const confirmations = Math.max(1, Number(env?.ALERT_CONFIRMATIONS || 2));
  const timeoutMs = Number(env?.SOURCE_TIMEOUT_MS || 8000);

  const memo = new Map();
  const ctx = {
    env, now, timeoutMs, fetch: fetchImpl,
    shared(key, loader) { if (!memo.has(key)) memo.set(key, loader()); return memo.get(key); },
  };

  const results = await Promise.allSettled(services.map(async (svc) => {
    const name = resolveCollector(svc, env);
    const fn = COLLECTORS[name];
    if (!fn) throw new Error(`Coletor desconhecido: ${name}`);
    return fn(svc, ctx);
  }));

  const history = [];
  const alerts = [];
  const sent = new Set(prev.alerts?.sent || []);
  const nextServices = {};

  services.forEach((svc, idx) => {
    const r = results[idx];
    const p = prev.services?.[svc.id];
    const base = { id: svc.id, name: svc.name, group: svc.group, groupLabel: GROUPS[svc.group] || svc.group, links: svc.links || [] };
    const evBase = { at: nowIso, serviceId: svc.id, serviceName: svc.name };
    let entry;

    if (r.status === 'fulfilled') {
      const v = r.value;
      entry = {
        ...base,
        status: v.status,
        statusLabel: STATUS_LABEL[v.status],
        summary: v.summary,
        note: v.note || null,
        incidents: v.incidents || [],
        source: v.source,
        monitor: { ok: true, error: null, consecutiveFailures: 0, lastSuccess: nowIso },
        lastKnownStatus: v.status,
        lastKnownAt: nowIso,
      };
      const prevKnown = p ? (p.status === STATUS.UNKNOWN && !p.monitor?.ok ? p.lastKnownStatus : p.status) : null;

      // Histórico: mudança de status e abertura/encerramento de incidentes
      if (prevKnown && prevKnown !== v.status) {
        history.push({ ...evBase, type: 'status_change', from: prevKnown, to: v.status, url: v.incidents?.[0]?.url || svc.links?.[0]?.url || null, title: v.incidents?.[0]?.title || null });
      }
      if (p && p.monitor?.ok) {
        const before = new Map((p.incidents || []).map((i) => [i.id, i]));
        const after = new Map(entry.incidents.map((i) => [i.id, i]));
        for (const [id, i] of after) if (!before.has(id)) history.push({ ...evBase, type: 'incident_open', title: i.title, level: i.level, url: i.url, incidentId: id });
        for (const [id, i] of before) if (!after.has(id)) history.push({ ...evBase, type: 'incident_resolved', title: i.title, url: i.url, incidentId: id });
      }
      if (p && (p.monitor?.consecutiveFailures || 0) >= MONITOR_FAIL_THRESHOLD) {
        const ev = { ...evBase, type: 'monitor_recovered', key: `${svc.id}:monitor_recovered:${nowIso}` };
        history.push(ev);
        alerts.push(ev);
      }

      // Alertas com confirmação (evita alarme por oscilação) e deduplicação
      entry.statusChangedAt = p && p.status === v.status ? (p.statusChangedAt || nowIso) : nowIso;
      if (v.status === STATUS.UNCONFIRMED || v.status === STATUS.UNKNOWN) {
        entry.alertedStatus = p?.alertedStatus ?? null;
        entry.pending = null;
      } else if (!p || !p.alertedStatus) {
        entry.alertedStatus = v.status; // primeira leitura vira linha de base, sem alerta
        entry.pending = null;
      } else if (v.status !== p.alertedStatus) {
        const count = p.pending?.status === v.status ? p.pending.count + 1 : 1;
        if (count >= confirmations) {
          const key = `${svc.id}:${p.alertedStatus}->${v.status}:${entry.statusChangedAt}`;
          if (!sent.has(key)) {
            alerts.push({ ...evBase, type: 'status_change', from: p.alertedStatus, to: v.status, key, url: v.incidents?.[0]?.url || svc.links?.[0]?.url || null, incidentTitle: v.incidents?.[0]?.title || null });
          }
          entry.alertedStatus = v.status;
          entry.pending = null;
        } else {
          entry.alertedStatus = p.alertedStatus;
          entry.pending = { status: v.status, count };
        }
      } else {
        entry.alertedStatus = p.alertedStatus;
        entry.pending = null;
      }
    } else {
      // Falha do MONITORAMENTO (não do serviço): mantém o último estado conhecido separado.
      const err = r.reason;
      const failures = (p?.monitor?.consecutiveFailures || 0) + 1;
      entry = {
        ...base,
        status: STATUS.UNKNOWN,
        statusLabel: STATUS_LABEL.unknown,
        summary: 'Não foi possível consultar a fonte oficial nesta verificação.',
        note: p?.note || null,
        incidents: [],
        source: p?.source || null,
        monitor: {
          ok: false,
          error: String(err?.message || err || 'Erro desconhecido').slice(0, 200),
          errorKind: err?.kind || 'parse',
          consecutiveFailures: failures,
          lastSuccess: p?.monitor?.lastSuccess || null,
        },
        lastKnownStatus: p?.lastKnownStatus ?? null,
        lastKnownAt: p?.lastKnownAt ?? null,
        lastKnownIncidents: p?.monitor?.ok ? (p.incidents || []) : (p?.lastKnownIncidents || []),
        statusChangedAt: p?.status === STATUS.UNKNOWN ? (p.statusChangedAt || nowIso) : nowIso,
        alertedStatus: p?.alertedStatus ?? null,
        pending: p?.pending ?? null,
      };
      if (failures === MONITOR_FAIL_THRESHOLD) {
        const ev = { ...evBase, type: 'monitor_failure', count: failures, detail: entry.monitor.error, key: `${svc.id}:monitor_failure:${entry.statusChangedAt}` };
        history.push(ev);
        if (!sent.has(ev.key)) alerts.push(ev);
      }
    }
    nextServices[svc.id] = entry;
  });

  const list = services.map((s) => nextServices[s.id]);
  const c = counts(list);
  const alertResults = await dispatchAlerts(env, alerts, { fetchImpl, dashboardUrl });
  // Só marca como enviado o que realmente saiu (ou quando não há canal configurado).
  const channels = alertChannels(env);
  const anyChannel = channels.telegram || channels.email;
  for (const a of alerts) {
    const ok = !anyChannel || alertResults.some((x) => x.key === a.key && x.ok);
    if (ok && a.key) sent.add(a.key);
  }

  const state = {
    version: 1,
    lastCheck: nowIso,
    durationMs: Date.now() - started,
    trigger,
    order: services.map((s) => s.id),
    services: nextServices,
    counts: c,
    overall: overall(c),
    alerts: {
      sent: [...sent].slice(-SENT_KEYS_MAX),
      lastResults: alertResults.length ? alertResults.map(({ channel, ok, error }) => ({ channel, ok, error: error || null, at: nowIso })) : (prev.alerts?.lastResults || []),
    },
  };

  await saveState(kv, state);
  await appendHistory(kv, history);
  return { state, history, alerts, alertResults };
}
