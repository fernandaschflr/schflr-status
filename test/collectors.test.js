import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseGoogle } from '../src/collectors/google.js';
import { parseStatuspage } from '../src/collectors/statuspage.js';
import { parseMicrosoftPublic, parseGraph } from '../src/collectors/microsoft.js';
import { fetchSource, SourceError } from '../src/lib/http.js';
import { fromFreeText } from '../src/lib/status.js';
import { simulatedGoogleOutage } from './helpers.js';

const GMAIL = { productId: 'prPt2Yra2CbGsbEm9cpC', productTitle: 'Gmail' };
const fixture = (f) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url)));

test('Google: amostra real (incidentes encerrados) resulta em operacional', () => {
  const r = parseGoogle(fixture('google-incidents-real-sample.json'), GMAIL, Date.parse('2026-11-29T03:00:00Z'));
  assert.equal(r.status, 'operational');
  assert.equal(r.incidents.length, 0);
});

test('Google: interrupção simulada ativa no Gmail', () => {
  const r = parseGoogle([simulatedGoogleOutage()], GMAIL);
  assert.equal(r.status, 'outage');
  assert.equal(r.incidents.length, 1);
  assert.match(r.incidents[0].title, /SIMULADO/);
  assert.match(r.incidents[0].url, /appsstatus\/dashboard\/incidents\/SIMULADO123/);
});

test('Google: incidente de outro produto não afeta o Gmail', () => {
  const r = parseGoogle([simulatedGoogleOutage('outroId', 'Google Chat')], GMAIL);
  assert.equal(r.status, 'operational');
});

test('Google: incidente encerrado é ignorado; informativo não altera status', () => {
  const ended = { ...simulatedGoogleOutage(), end: '2026-11-29T02:30:00+00:00', most_recent_update: { status: 'AVAILABLE', text: 'ok' } };
  assert.equal(parseGoogle([ended], GMAIL, Date.parse('2026-11-29T03:00:00Z')).status, 'operational');
  const info = { ...simulatedGoogleOutage(), status_impact: 'SERVICE_INFORMATION' };
  const r = parseGoogle([info], GMAIL);
  assert.equal(r.status, 'operational');
  assert.equal(r.incidents[0].level, 'info');
});

test('Google: formato inválido gera erro (falha do monitor, não do serviço)', () => {
  assert.throws(() => parseGoogle({ nope: true }, GMAIL));
});

test('Statuspage: amostra real do monday.com', () => {
  const r = parseStatuspage(fixture('monday-summary-real-sample.json'), null, 'https://status.monday.com');
  assert.ok(['operational', 'degraded', 'outage', 'maintenance'].includes(r.status));
});

test('Statuspage: componente em major_outage simulado vira interrupção', () => {
  const r = parseStatuspage({
    page: { name: 'monday.com', url: 'https://status.monday.com' },
    status: { indicator: 'major', description: 'Major System Outage' },
    components: [{ name: 'Platform', status: 'major_outage', group: false }, { name: 'US', status: 'operational', group: true }],
    incidents: [{ id: 'i1', name: 'SIMULADO: boards não carregam', status: 'investigating', impact: 'major', created_at: '2026-11-29T02:00:00Z', incident_updates: [{ body: 'Investigando' }] }],
    scheduled_maintenances: [],
  }, null, 'https://status.monday.com');
  assert.equal(r.status, 'outage');
  assert.equal(r.incidents[0].url, 'https://status.monday.com/incidents/i1');
});

test('Statuspage: manutenção em andamento e degradação', () => {
  const r = parseStatuspage({
    page: { name: 'X', url: 'https://x' }, status: { indicator: 'maintenance', description: 'Under maintenance' },
    components: [{ name: 'API', status: 'under_maintenance', group: false }],
    incidents: [], scheduled_maintenances: [{ id: 'm1', name: 'SIMULADO: janela', status: 'in_progress' }],
  }, null, 'https://x');
  assert.equal(r.status, 'maintenance');
  const d = parseStatuspage({ page: {}, status: { indicator: 'minor' }, components: [{ status: 'partial_outage' }], incidents: [] }, null, 'https://x');
  assert.equal(d.status, 'degraded');
});

test('Statuspage compatível (ClickUp/incident.io): incidentes vindos do incidents.json, resolvidos ignorados', () => {
  const summary = { page: { name: 'ClickUp', url: 'https://status.clickup.com/' }, status: { indicator: 'none' }, components: [{ status: 'operational' }] };
  const incidents = { incidents: [
    { id: 'a', name: 'antigo', status: 'resolved', resolved_at: '2026-01-01T00:00:00Z', impact: 'minor' },
    { id: 'b', name: 'SIMULADO: lentidão em Docs', status: 'monitoring', resolved_at: null, impact: 'minor' },
  ] };
  const r = parseStatuspage(summary, incidents, 'https://status.clickup.com');
  assert.equal(r.status, 'degraded');
  assert.equal(r.incidents.length, 1);
});

test('Microsoft pública: amostra real do Outlook.com', () => {
  const r = parseMicrosoftPublic(fixture('ms-consumer-real-sample.json'), { feed: 'm365Consumer', workload: 'Outlook.com' });
  assert.equal(r.status, 'operational');
  assert.equal(r.source.confidence, 'média');
});

test('Microsoft pública: status não reconhecido NÃO é interpretado por suposição', () => {
  const r = parseMicrosoftPublic([{ ServiceWorkloadName: 'Outlook.com', Status: 'Xyz123' }], { feed: 'm365Consumer', workload: 'Outlook.com' });
  assert.equal(r.status, 'unknown');
  assert.match(r.summary, /não reconhecido/);
});

test('Microsoft pública: degradação simulada', () => {
  const r = parseMicrosoftPublic([{ ServiceWorkloadName: 'Outlook.com', Status: 'ServiceDegradation', Title: 'SIMULADO: atraso na entrega', Id: 'EX1' }], { feed: 'm365Consumer', workload: 'Outlook.com' });
  assert.equal(r.status, 'degraded');
  assert.equal(r.incidents.length, 1);
});

test('Microsoft Graph: interrupção simulada no Exchange', () => {
  const r = parseGraph(
    { value: [{ service: 'Exchange Online', status: 'serviceInterruption' }, { service: 'Microsoft Teams', status: 'serviceOperational' }] },
    { value: [{ id: 'EX999', service: 'Exchange Online', title: 'SIMULADO', status: 'serviceInterruption', isResolved: false, classification: 'incident' }] },
    ['Exchange Online', 'Microsoft Teams'],
  );
  assert.equal(r.status, 'outage');
  assert.match(r.summary, /Exchange Online/);
  assert.equal(r.incidents.length, 1);
});

test('fromFreeText mapeia termos da Microsoft', () => {
  assert.equal(fromFreeText('serviceOperational'), 'operational');
  assert.equal(fromFreeText('investigationSuspended'), 'operational');
  assert.equal(fromFreeText('restoringService'), 'degraded');
  assert.equal(fromFreeText('serviceInterruption'), 'outage');
  assert.equal(fromFreeText('qualquer coisa'), null);
});

test('fetchSource: timeout, HTTP de erro e JSON inválido viram SourceError', async () => {
  const slow = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason)));
  const keepAlive = setInterval(() => {}, 1000); // AbortSignal.timeout não segura o event loop no Node
  try {
    await assert.rejects(fetchSource('https://x', { fetchImpl: slow, timeoutMs: 50 }), (e) => e instanceof SourceError && e.kind === 'timeout');
  } finally { clearInterval(keepAlive); }
  await assert.rejects(fetchSource('https://x', { fetchImpl: async () => new Response('x', { status: 503 }) }), (e) => e.kind === 'http' && e.httpStatus === 503);
  await assert.rejects(fetchSource('https://x', { fetchImpl: async () => new Response('<html>') }), (e) => e.kind === 'parse');
  await assert.rejects(fetchSource('https://x', { fetchImpl: async () => { throw new TypeError('reset'); } }), (e) => e.kind === 'network');
});
