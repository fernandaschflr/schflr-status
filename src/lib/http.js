export const USER_AGENT = 'SCHFLR-Status/1.0 (+https://github.com/schflr-status)';

export class SourceError extends Error {
  constructor(message, { url, httpStatus, kind } = {}) {
    super(message);
    this.name = 'SourceError';
    this.url = url;
    this.httpStatus = httpStatus;
    this.kind = kind || 'fetch';
  }
}

/**
 * fetch com timeout, verificação de HTTP e de tipo de conteúdo.
 * as: 'json' | 'text'
 */
export async function fetchSource(url, { as = 'json', timeoutMs = 8000, headers = {}, method = 'GET', body, fetchImpl } = {}) {
  const f = fetchImpl || globalThis.fetch;
  let res;
  try {
    res = await f(url, {
      method,
      body,
      headers: { 'user-agent': USER_AGENT, accept: as === 'json' ? 'application/json' : '*/*', ...headers },
      signal: AbortSignal.timeout(timeoutMs),
      cf: { cacheTtl: 60 },
    });
  } catch (err) {
    const timeout = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new SourceError(timeout ? `Tempo esgotado após ${timeoutMs / 1000}s` : `Falha de rede: ${err?.message || err}`, { url, kind: timeout ? 'timeout' : 'network' });
  }
  if (!res.ok) throw new SourceError(`HTTP ${res.status}`, { url, httpStatus: res.status, kind: 'http' });
  const text = await res.text();
  if (as === 'text') return text;
  try {
    return JSON.parse(text);
  } catch {
    throw new SourceError('Resposta não é JSON válido', { url, kind: 'parse' });
  }
}
