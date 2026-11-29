// Utilitários de teste. TODOS os incidentes daqui são SIMULADOS e existem só nos testes.

export function memoryKV() {
  const data = new Map();
  const ops = { get: 0, put: 0 };
  return {
    data, ops,
    async get(k) { ops.get++; return data.has(k) ? data.get(k) : null; },
    async put(k, v) { ops.put++; data.set(k, v); },
  };
}

export const healthy = {
  google: [],
  msConsumer: [
    { ServiceDisplayName: 'Outlook.com', ServiceWorkloadName: 'Outlook.com', Id: null, AuthoredDateTime: '0001-01-01T00:00:00+00:00', LastUpdatedTime: '2026-11-29T03:00:00Z', Title: '', Message: '', Status: 'Operational' },
  ],
  msMac: { Id: 'x', AuthoredDateTime: '2026-11-14T05:42:35+00:00', LastUpdatedTime: '2026-11-29T03:00:00Z', Title: '', Message: '<div>info</div>', Status: 'Available' },
  statuspage: (name) => ({
    page: { id: 'p', name, url: `https://status.${name}.test` },
    status: { indicator: 'none', description: 'All Systems Operational' },
    components: [{ id: 'c1', name: 'Platform', status: 'operational', group: false }],
    incidents: [],
    scheduled_maintenances: [],
  }),
};

export function simulatedGoogleOutage(productId = 'prPt2Yra2CbGsbEm9cpC', title = 'Gmail') {
  return {
    id: 'SIMULADO123',
    begin: '2026-11-29T02:00:00+00:00',
    created: '2026-11-29T02:05:00+00:00',
    modified: '2026-11-29T02:10:00+00:00',
    external_desc: '**Summary:**\nSIMULADO: usuários não conseguem enviar e-mails\n**Description:**\nTeste',
    most_recent_update: { status: 'SERVICE_OUTAGE', text: '**Summary:**\nSIMULADO: usuários não conseguem enviar e-mails\n**Description:**\nTeste' },
    status_impact: 'SERVICE_OUTAGE',
    severity: 'high',
    service_name: title,
    affected_products: [{ title, id: productId }],
    uri: 'incidents/SIMULADO123',
  };
}

/**
 * Cria um fetch falso. `routes` mapeia trecho da URL -> função que devolve
 * { status, body } ou lança erro. Registra chamadas em `calls`.
 */
export function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    for (const [frag, handler] of Object.entries(routes)) {
      if (String(url).includes(frag)) {
        const r = await handler(String(url), init);
        const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
        return new Response(body, { status: r.status || 200, headers: { 'content-type': 'application/json' } });
      }
    }
    return new Response('not found', { status: 404 });
  };
  fn.calls = calls;
  return fn;
}

export function routesFor(scenario) {
  return {
    'appsstatus/dashboard/incidents.json': () => scenario.google instanceof Error ? (() => { throw scenario.google; })() : { body: scenario.google },
    'api/posts/m365Consumer': () => ({ body: scenario.msConsumer }),
    'api/posts/mac': () => ({ body: scenario.msMac }),
    'status.monday.com/api/v2/summary.json': () => ({ body: scenario.monday }),
    'status.clickup.com/api/v2/summary.json': () => ({ body: scenario.clickup }),
    'api.telegram.org': () => ({ body: { ok: true } }),
    'api.resend.com': () => ({ body: { id: 'e1' } }),
  };
}

export function baseScenario() {
  return {
    google: healthy.google,
    msConsumer: healthy.msConsumer,
    msMac: healthy.msMac,
    monday: healthy.statuspage('monday'),
    clickup: healthy.statuspage('clickup'),
  };
}
