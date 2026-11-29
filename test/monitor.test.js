import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCheck, MONITOR_FAIL_THRESHOLD } from '../src/monitor.js';
import { KEYS } from '../src/lib/store.js';
import { memoryKV, fakeFetch, routesFor, baseScenario, simulatedGoogleOutage } from './helpers.js';

const ENV = { TELEGRAM_BOT_TOKEN: 'tok-SECRETO', TELEGRAM_CHAT_ID: '123', ALERT_CONFIRMATIONS: '2' };
let clock = Date.parse('2026-11-29T03:00:00Z');
const tick = () => (clock += 5 * 60_000);

async function check(kv, scenario, env = ENV) {
  const f = fakeFetch(routesFor(scenario));
  const r = await runCheck({ env, kv, fetchImpl: f, now: tick(), dashboardUrl: 'https://painel.test' });
  r.telegramCalls = f.calls.filter((c) => c.url.includes('api.telegram.org'));
  return r;
}

test('primeira verificação vira linha de base sem alertas', async () => {
  const kv = memoryKV();
  const r = await check(kv, baseScenario());
  assert.equal(r.alerts.length, 0);
  assert.equal(r.state.counts.operational, 8);
  assert.equal(r.state.counts.unconfirmed, 1); // WhatsApp
  assert.equal(r.state.services.whatsapp.status, 'unconfirmed');
  assert.equal(kv.ops.put, 1); // só o estado; histórico não muda
});

test('interrupção simulada: alerta só após confirmação, sem duplicar, e alerta de recuperação', async () => {
  const kv = memoryKV();
  await check(kv, baseScenario());
  const bad = { ...baseScenario(), google: [simulatedGoogleOutage()] };

  const r1 = await check(kv, bad);
  assert.equal(r1.state.services.gmail.status, 'outage');
  assert.equal(r1.alerts.length, 0, 'primeira leitura ainda não confirma');
  assert.ok(r1.history.some((h) => h.type === 'status_change' && h.to === 'outage'));
  assert.ok(r1.history.some((h) => h.type === 'incident_open'));

  const r2 = await check(kv, bad);
  assert.equal(r2.alerts.length, 1);
  assert.equal(r2.alerts[0].to, 'outage');
  assert.equal(r2.telegramCalls.length, 1);
  const body = JSON.parse(r2.telegramCalls[0].init.body);
  assert.match(body.text, /Gmail: Interrupção/);
  assert.match(body.text, /Brasília/);

  const r3 = await check(kv, bad);
  assert.equal(r3.alerts.length, 0, 'sem mensagens duplicadas');
  assert.equal(r3.history.length, 0, 'sem histórico repetido');

  await check(kv, baseScenario());
  const r5 = await check(kv, baseScenario());
  assert.equal(r5.alerts.length, 1);
  assert.equal(r5.alerts[0].to, 'operational');

  const hist = JSON.parse(kv.data.get(KEYS.history));
  assert.ok(hist.some((h) => h.type === 'incident_resolved'));
});

test('oscilação de uma única leitura não gera alerta', async () => {
  const kv = memoryKV();
  await check(kv, baseScenario());
  await check(kv, { ...baseScenario(), google: [simulatedGoogleOutage()] });
  const r = await check(kv, baseScenario());
  assert.equal(r.alerts.length, 0);
});

test('falha do MONITOR é distinta de falha do SERVIÇO', async () => {
  const kv = memoryKV();
  await check(kv, baseScenario());
  const broken = { ...baseScenario(), google: new Error('SIMULADO: fonte fora do ar') };
  let r;
  for (let i = 1; i <= MONITOR_FAIL_THRESHOLD; i++) {
    r = await check(kv, broken);
    const g = r.state.services.gmail;
    assert.equal(g.status, 'unknown');
    assert.equal(g.monitor.ok, false);
    assert.equal(g.lastKnownStatus, 'operational', 'mantém o último estado conhecido');
    assert.equal(r.alerts.filter((a) => a.type === 'status_change').length, 0, 'não alerta queda do serviço');
  }
  // 4 serviços Google compartilham a fonte: 1 alerta de monitor por serviço, uma única vez
  assert.equal(r.alerts.filter((a) => a.type === 'monitor_failure').length, 4);
  const again = await check(kv, broken);
  assert.equal(again.alerts.length, 0);
  // Outros serviços seguem normais
  assert.equal(r.state.services.monday.status, 'operational');

  const back = await check(kv, baseScenario());
  assert.equal(back.alerts.filter((a) => a.type === 'monitor_recovered').length, 4);
  assert.equal(back.alerts.filter((a) => a.type === 'status_change').length, 0, 'voltar a responder não é mudança de status do serviço');
});

test('sem canais configurados: monitora normalmente e não chama Telegram', async () => {
  const kv = memoryKV();
  await check(kv, baseScenario(), {});
  await check(kv, { ...baseScenario(), google: [simulatedGoogleOutage()] }, {});
  const r = await check(kv, { ...baseScenario(), google: [simulatedGoogleOutage()] }, {});
  assert.equal(r.alerts.length, 1);
  assert.equal(r.telegramCalls.length, 0);
});

test('gravações no KV ficam dentro do plano gratuito', async () => {
  const kv = memoryKV();
  for (let i = 0; i < 20; i++) await check(kv, baseScenario());
  assert.equal(kv.ops.put, 20, '1 gravação por verificação sem mudanças');
  // 288 verificações/dia => 288 gravações, abaixo de 1.000/dia
});
