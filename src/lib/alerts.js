import { STATUS_LABEL } from './status.js';
import { formatBR } from './time.js';
import { fetchSource } from './http.js';

// Canais opcionais e gratuitos: Telegram (Bot API) e e-mail via Resend (plano gratuito).
// WhatsApp fica fora até existir integração oficial (WhatsApp Business Platform) aprovada.

export function alertChannels(env) {
  return {
    telegram: Boolean(env?.TELEGRAM_BOT_TOKEN && env?.TELEGRAM_CHAT_ID),
    email: Boolean(env?.RESEND_API_KEY && env?.ALERT_EMAIL_TO && env?.ALERT_EMAIL_FROM),
  };
}

const ICON = { operational: '🟢', degraded: '🟠', outage: '🔴', maintenance: '🔵', unknown: '⚪', unconfirmed: '⚪' };

export function formatAlert(ev, dashboardUrl) {
  const when = formatBR(ev.at);
  let title;
  let body;
  if (ev.type === 'status_change') {
    title = `${ICON[ev.to] || ''} ${ev.serviceName}: ${STATUS_LABEL[ev.to]}`;
    body = `Mudou de ${STATUS_LABEL[ev.from] || ev.from} para ${STATUS_LABEL[ev.to]}.`;
  } else if (ev.type === 'monitor_failure') {
    title = `⚠️ Falha no monitoramento: ${ev.serviceName}`;
    body = `Não foi possível consultar a fonte oficial em ${ev.count} verificações seguidas. Isso NÃO significa que o serviço caiu. Erro: ${ev.detail}`;
  } else if (ev.type === 'monitor_recovered') {
    title = `✅ Monitoramento restabelecido: ${ev.serviceName}`;
    body = 'A fonte oficial voltou a responder.';
  } else if (ev.type === 'test') {
    title = '🧪 TESTE de alerta SCHFLR Status';
    body = 'Mensagem de teste. Nenhum serviço mudou de status.';
  } else {
    title = ev.title || 'SCHFLR Status';
    body = ev.detail || '';
  }
  const lines = [title, body];
  if (ev.incidentTitle) lines.push(`Comunicado: ${ev.incidentTitle}`);
  if (ev.url) lines.push(`Fonte oficial: ${ev.url}`);
  lines.push(`Horário: ${when}`);
  if (dashboardUrl) lines.push(`Painel: ${dashboardUrl}`);
  return { title, text: lines.filter(Boolean).join('\n') };
}

export async function sendTelegram(env, text, fetchImpl) {
  return fetchSource(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    fetchImpl,
    timeoutMs: 8000,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, disable_web_page_preview: true }),
  });
}

export async function sendEmail(env, subject, text, fetchImpl) {
  return fetchSource('https://api.resend.com/emails', {
    method: 'POST',
    fetchImpl,
    timeoutMs: 8000,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${env.RESEND_API_KEY}` },
    body: JSON.stringify({ from: env.ALERT_EMAIL_FROM, to: env.ALERT_EMAIL_TO.split(',').map((s) => s.trim()), subject, text }),
  });
}

/** Envia os eventos pelos canais configurados. Nunca lança erro (registra falhas). */
export async function dispatchAlerts(env, events, { fetchImpl, dashboardUrl } = {}) {
  const ch = alertChannels(env);
  const results = [];
  if (!events.length || (!ch.telegram && !ch.email)) return results;
  for (const ev of events) {
    const { title, text } = formatAlert(ev, dashboardUrl);
    if (ch.telegram) {
      try { await sendTelegram(env, text, fetchImpl); results.push({ key: ev.key, channel: 'telegram', ok: true }); } catch (e) { results.push({ key: ev.key, channel: 'telegram', ok: false, error: e.message }); }
    }
    if (ch.email) {
      try { await sendEmail(env, `[SCHFLR Status] ${title}`, text, fetchImpl); results.push({ key: ev.key, channel: 'email', ok: true }); } catch (e) { results.push({ key: ev.key, channel: 'email', ok: false, error: e.message }); }
    }
  }
  return results;
}
