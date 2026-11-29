// Persistência no Workers KV.
// Plano gratuito: 1.000 gravações/dia. Cada verificação grava 1 chave (estado);
// o histórico só é gravado quando há mudança. 288 verificações/dia + atualizações
// manuais limitadas = bem abaixo do limite.

export const KEYS = { state: 'state:v1', history: 'history:v1' };
export const HISTORY_MAX = 300;

export async function loadState(kv) {
  const raw = await kv.get(KEYS.state);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

export async function saveState(kv, state) {
  await kv.put(KEYS.state, JSON.stringify(state));
}

export async function loadHistory(kv) {
  const raw = await kv.get(KEYS.history);
  if (!raw) return [];
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
}

export async function appendHistory(kv, events) {
  if (!events.length) return null;
  const current = await loadHistory(kv);
  const next = [...events.slice().reverse(), ...current].slice(0, HISTORY_MAX);
  await kv.put(KEYS.history, JSON.stringify(next));
  return next;
}
