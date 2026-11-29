import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { runCheck } from '../src/monitor.js';
import { memoryKV, fakeFetch, routesFor, baseScenario } from './helpers.js';

function makeEnv(extra = {}) {
  return {
    STATUS_KV: memoryKV(),
    ASSETS: { fetch: async () => new Response('<html>painel</html>', { headers: { 'content-type': 'text/html' } }) },
    TELEGRAM_BOT_TOKEN: 'tok-SECRETO-123', TELEGRAM_CHAT_ID: '999', ADMIN_TOKEN: 'admin-SECRETO', MS_CLIENT_SECRET: undefined,
    ...extra,
  };
}

test('/api/status não expõe segredos e informa integrações', async () => {
  const env = makeEnv();
  await runCheck({ env, kv: env.STATUS_KV, fetchImpl: fakeFetch(routesFor(baseScenario())) });
  const res = await worker.fetch(new Request('https://x/api/status'), env, {});
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(!text.includes('tok-SECRETO'));
  assert.ok(!text.includes('admin-SECRETO'));
  const data = JSON.parse(text);
  assert.equal(data.integrations.telegram, true);
  assert.equal(data.integrations.email, false);
  assert.equal(data.services.length, 9);
  assert.equal(data.timezone, 'America/Sao_Paulo');
  assert.equal(data.stale, false);
});

test('/api/status antes da primeira verificação mostra "Sem dados", não dados inventados', async () => {
  const env = makeEnv();
  const data = await (await worker.fetch(new Request('https://x/api/status'), env, {})).json();
  assert.ok(data.services.every((s) => s.status === 'unknown'));
  assert.equal(data.stale, true);
});

test('/api/refresh respeita intervalo mínimo (protege a cota do KV)', async () => {
  const env = makeEnv();
  await runCheck({ env, kv: env.STATUS_KV, fetchImpl: fakeFetch(routesFor(baseScenario())) });
  const res = await worker.fetch(new Request('https://x/api/refresh', { method: 'POST' }), env, {});
  const data = await res.json();
  assert.equal(data.throttled, true);
  assert.ok(data.retryInSeconds > 0);
});

test('/api/test-alert exige token de administrador', async () => {
  const env = makeEnv();
  const res = await worker.fetch(new Request('https://x/api/test-alert', { method: 'POST' }), env, {});
  assert.equal(res.status, 401);
  const res2 = await worker.fetch(new Request('https://x/api/test-alert', { method: 'POST', headers: { authorization: 'Bearer errado' } }), env, {});
  assert.equal(res2.status, 401);
});

test('rotas desconhecidas da API retornam 404 e o resto vai para os arquivos estáticos', async () => {
  const env = makeEnv();
  assert.equal((await worker.fetch(new Request('https://x/api/nada'), env, {})).status, 404);
  const page = await worker.fetch(new Request('https://x/'), env, {});
  assert.match(await page.text(), /painel/);
});

test('/api/history filtra por serviço', async () => {
  const env = makeEnv();
  await env.STATUS_KV.put('history:v1', JSON.stringify([{ serviceId: 'gmail', type: 'status_change' }, { serviceId: 'monday', type: 'status_change' }]));
  const data = await (await worker.fetch(new Request('https://x/api/history?service=gmail'), env, {})).json();
  assert.equal(data.items.length, 1);
});
