import { runCheck } from './monitor.js';
import { loadState, loadHistory } from './lib/store.js';
import { alertChannels, dispatchAlerts } from './lib/alerts.js';
import { graphConfigured } from './collectors/microsoft.js';
import { SERVICES, GROUPS } from './services.js';
import { STATUS_LABEL } from './lib/status.js';

const MANUAL_MIN_INTERVAL_MS = 180_000; // atualização manual no máximo a cada 3 min
const STALE_AFTER_MS = 15 * 60_000; // sem verificação há 15 min = monitoramento atrasado

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
};

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS, ...extra },
  });
}

function timingSafeEqual(a, b) {
  const x = new TextEncoder().encode(String(a));
  const y = new TextEncoder().encode(String(b));
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function isAdmin(request, env) {
  if (!env.ADMIN_TOKEN) return false;
  const h = request.headers.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  return token && timingSafeEqual(token, env.ADMIN_TOKEN);
}

function publicView(state, env, now = Date.now()) {
  const ageMs = state?.lastCheck ? now - Date.parse(state.lastCheck) : null;
  const ch = alertChannels(env);
  return {
    ok: true,
    generatedAt: new Date(now).toISOString(),
    timezone: 'America/Sao_Paulo',
    lastCheck: state?.lastCheck || null,
    nextCheckApprox: state?.lastCheck ? new Date(Date.parse(state.lastCheck) + 5 * 60_000).toISOString() : null,
    stale: ageMs == null ? true : ageMs > STALE_AFTER_MS,
    durationMs: state?.durationMs ?? null,
    trigger: state?.trigger ?? null,
    overall: state?.overall || null,
    counts: state?.counts || null,
    labels: STATUS_LABEL,
    groups: GROUPS,
    services: state ? state.order.map((id) => state.services[id]).filter(Boolean) : SERVICES.map((s) => ({ id: s.id, name: s.name, group: s.group, groupLabel: GROUPS[s.group], status: 'unknown', statusLabel: STATUS_LABEL.unknown, summary: 'Aguardando a primeira verificação.', incidents: [], links: s.links, monitor: { ok: false, error: 'Ainda não verificado', consecutiveFailures: 0 } })),
    integrations: {
      telegram: ch.telegram,
      email: ch.email,
      microsoftGraph: graphConfigured(env),
      lastAlertResults: state?.alerts?.lastResults || [],
    },
  };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const dashboardUrl = env.DASHBOARD_URL || url.origin;
    try {
      if (url.pathname === '/api/status' && request.method === 'GET') {
        const state = await loadState(env.STATUS_KV);
        return json(publicView(state, env));
      }

      if (url.pathname === '/api/history' && request.method === 'GET') {
        const limit = Math.min(300, Math.max(1, Number(url.searchParams.get('limit')) || 100));
        const service = url.searchParams.get('service');
        let items = await loadHistory(env.STATUS_KV);
        if (service) items = items.filter((e) => e.serviceId === service);
        return json({ ok: true, items: items.slice(0, limit) });
      }

      if (url.pathname === '/api/refresh' && request.method === 'POST') {
        const state = await loadState(env.STATUS_KV);
        const age = state?.lastCheck ? Date.now() - Date.parse(state.lastCheck) : Infinity;
        if (age < MANUAL_MIN_INTERVAL_MS) {
          return json({ ...publicView(state, env), throttled: true, retryInSeconds: Math.ceil((MANUAL_MIN_INTERVAL_MS - age) / 1000) });
        }
        const { state: fresh } = await runCheck({ env, kv: env.STATUS_KV, trigger: 'manual', dashboardUrl });
        return json({ ...publicView(fresh, env), throttled: false });
      }

      if (url.pathname === '/api/health' && request.method === 'GET') {
        const state = await loadState(env.STATUS_KV);
        const v = publicView(state, env);
        return json({ ok: !v.stale, lastCheck: v.lastCheck, stale: v.stale }, v.stale ? 503 : 200);
      }

      if (url.pathname === '/api/test-alert' && request.method === 'POST') {
        if (!isAdmin(request, env)) return json({ ok: false, error: 'Não autorizado' }, 401);
        const ch = alertChannels(env);
        if (!ch.telegram && !ch.email) return json({ ok: false, error: 'Nenhum canal de alerta configurado' }, 400);
        const results = await dispatchAlerts(env, [{ type: 'test', at: new Date().toISOString(), key: 'test' }], { dashboardUrl });
        return json({ ok: results.every((r) => r.ok), results: results.map(({ channel, ok, error }) => ({ channel, ok, error: error || null })) });
      }

      if (url.pathname.startsWith('/api/')) return json({ ok: false, error: 'Rota não encontrada' }, 404);
      return env.ASSETS.fetch(request);
    } catch (err) {
      console.error('Erro na requisição', url.pathname, err);
      return json({ ok: false, error: 'Erro interno ao processar a requisição' }, 500);
    }
  },

  async scheduled(controller, env, ctx) {
    try {
      const { state, alerts } = await runCheck({ env, kv: env.STATUS_KV, trigger: 'cron', dashboardUrl: env.DASHBOARD_URL });
      console.log(JSON.stringify({ msg: 'verificação concluída', overall: state.overall.status, counts: state.counts, alerts: alerts.length, ms: state.durationMs }));
    } catch (err) {
      console.error('Falha na verificação agendada', err);
      throw err;
    }
  },
};
