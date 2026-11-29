// Consulta as fontes oficiais AGORA (dados reais) e mostra o resultado normalizado.
// Não grava nada e não envia alertas. Uso: npm run check:sources
import { SERVICES } from '../src/services.js';
import { COLLECTORS, resolveCollector } from '../src/collectors/index.js';

const memo = new Map();
const ctx = { env: process.env, now: Date.now(), timeoutMs: 10000, shared: (k, f) => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k); } };
let failures = 0;
for (const svc of SERVICES) {
  const name = resolveCollector(svc, process.env);
  try {
    const r = await COLLECTORS[name](svc, ctx);
    console.log(`${svc.name.padEnd(20)} ${r.status.padEnd(12)} ${String(r.incidents.length).padStart(2)} incid. · ${r.source?.type}`);
  } catch (e) {
    failures++;
    console.log(`${svc.name.padEnd(20)} FALHA DO MONITOR · ${e.message}`);
  }
}
process.exitCode = failures ? 1 : 0;
