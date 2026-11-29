'use strict';
(() => {
  const TZ = 'America/Sao_Paulo';
  const POLL_MS = 60_000;
  const HISTORY_POLL_MS = 5 * 60_000;
  const $ = (id) => document.getElementById(id);

  const LABEL = {
    operational: 'Operacional', degraded: 'Instabilidade', outage: 'Interrupção',
    maintenance: 'Manutenção', unknown: 'Sem dados', unconfirmed: 'Sem confirmação', info: 'Informativo',
  };
  const EVENT_LABEL = {
    status_change: 'Mudança de status', incident_open: 'Incidente publicado', incident_resolved: 'Incidente encerrado',
    monitor_failure: 'Falha no monitoramento', monitor_recovered: 'Monitoramento restabelecido',
  };
  const PROBLEM = new Set(['degraded', 'outage', 'maintenance']);

  const state = { data: null, history: [], historyShown: 20, group: 'all', status: 'all', historyService: '', loading: false };

  // ---------- utilidades ----------
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => { try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : null; } catch { return null; } };
  const link = (u, text) => { const s = safeUrl(u); return s ? `<a href="${esc(s)}" target="_blank" rel="noopener noreferrer">${esc(text)} ↗</a>` : ''; };
  const fmt = (iso, opts) => (iso ? new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, ...opts }).format(new Date(iso)) : '—');
  const fmtTime = (iso) => fmt(iso, { hour: '2-digit', minute: '2-digit' });
  const fmtDate = (iso) => fmt(iso, { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  const fmtFull = (iso) => fmt(iso, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  function rel(iso) {
    if (!iso) return '';
    const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
    if (s < 60) return 'há menos de 1 minuto';
    const m = Math.round(s / 60);
    if (m < 60) return `há ${m} min`;
    const h = Math.round(m / 60);
    return h < 48 ? `há ${h} h` : `há ${Math.round(h / 24)} dias`;
  }
  const pill = (status) => `<span class="pill pill--${esc(status)} s-${esc(status)}"><span class="dot"></span>${esc(LABEL[status] || status)}</span>`;
  const pad = (n) => String(n).padStart(2, '0');

  async function api(path, opts) {
    const res = await fetch(path, { headers: { accept: 'application/json' }, cache: 'no-store', ...opts });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) throw new Error(body?.error || `HTTP ${res.status}`);
    return body;
  }

  // ---------- renderização ----------
  function renderHeader(d) {
    $('svc-count').textContent = `${pad(d.services.length)} serviços`;
    $('last-time').textContent = d.lastCheck ? fmtTime(d.lastCheck) : '--:--';
    $('last-date').textContent = d.lastCheck ? `${fmtDate(d.lastCheck)} · Brasília` : 'Aguardando a primeira verificação';
    $('last-rel').textContent = d.lastCheck ? `${rel(d.lastCheck)} · ${d.trigger === 'manual' ? 'atualização manual' : 'verificação automática'}` : '';
    const o = d.overall;
    $('overall-text').textContent = o ? o.text : 'Ainda não há verificação registrada.';
    const c = d.counts || {};
    const items = [
      ['operational', c.operational], ['degraded', c.degraded], ['outage', c.outage], ['maintenance', c.maintenance],
      ['unknown', (c.unknown || 0) + (c.unconfirmed || 0), 'Sem dados / confirmação'],
    ];
    $('stats').innerHTML = items.map(([k, n, l]) => `<div class="stat s-${k}"><div class="stat__n">${pad(n || 0)}</div><div class="stat__l"><span class="dot"></span>${esc(l || LABEL[k])}</div></div>`).join('');

    const banner = $('banner');
    const monitorFails = d.services.filter((s) => s.monitor && !s.monitor.ok && s.status === 'unknown' && d.lastCheck);
    if (d.stale && d.lastCheck) {
      banner.hidden = false;
      banner.innerHTML = `<strong>Monitoramento atrasado.</strong> A última verificação foi ${esc(rel(d.lastCheck))}. Isto indica falha do monitor, não dos serviços.`;
    } else if (!d.lastCheck) {
      banner.hidden = false;
      banner.innerHTML = '<strong>Aguardando a primeira verificação.</strong> Nenhum status é exibido até haver dados das fontes oficiais.';
    } else if (monitorFails.length) {
      banner.hidden = false;
      banner.innerHTML = `<strong>Falha de monitoramento</strong> em ${monitorFails.map((s) => esc(s.name)).join(', ')}: a fonte oficial não respondeu. Isso não confirma queda do serviço.`;
    } else {
      banner.hidden = true;
    }
  }

  function renderFilters(d) {
    const groups = [['all', 'Todos'], ...Object.entries(d.groups || {})];
    $('filter-group').innerHTML = groups.map(([k, l]) => `<button type="button" class="chip" data-group="${esc(k)}" aria-pressed="${state.group === k}">${esc(l)}</button>`).join('');
    const sts = [['all', 'Qualquer situação'], ['problem', 'Com problema'], ['monitor', 'Falha de monitoramento'], ['manual', 'Sem confirmação']];
    $('filter-status').innerHTML = sts.map(([k, l]) => `<button type="button" class="chip" data-status="${esc(k)}" aria-pressed="${state.status === k}">${esc(l)}</button>`).join('');
  }

  function passes(s) {
    if (state.group !== 'all' && s.group !== state.group) return false;
    if (state.status === 'problem') return PROBLEM.has(s.status);
    if (state.status === 'monitor') return s.monitor && !s.monitor.ok;
    if (state.status === 'manual') return s.status === 'unconfirmed';
    return true;
  }

  function card(s, i) {
    const problem = PROBLEM.has(s.status);
    const monitor = s.monitor || {};
    const src = s.source || {};
    let monitorLine;
    if (s.status === 'unconfirmed') monitorLine = '<span>Monitoramento: <b>não automatizado</b> (consulta manual)</span>';
    else if (monitor.ok) monitorLine = `<span>Monitoramento: <b>ok</b> · fonte respondeu ${esc(rel(monitor.lastSuccess))}</span>`;
    else monitorLine = `<span class="monitor-fail">Falha do monitoramento (${esc(monitor.consecutiveFailures || 0)}×): ${esc(monitor.error || 'sem resposta')}</span>`;

    const lastKnown = !monitor.ok && s.lastKnownStatus
      ? `<p class="card__note">Último estado conhecido: <b>${esc(LABEL[s.lastKnownStatus] || s.lastKnownStatus)}</b> em ${esc(fmtFull(s.lastKnownAt))}.</p>` : '';
    const incidents = (s.incidents || []).slice(0, 3).map((x) => `<li>${pill(x.level)}<div>${esc(x.title)}</div>${link(x.url, 'Comunicado oficial')}</li>`).join('');
    const since = problem && s.statusChangedAt ? ` desde ${esc(fmtFull(s.statusChangedAt))}` : '';

    return `<article class="card s-${esc(s.status)} ${problem ? 'card--problem' : ''}" aria-label="${esc(s.name)}: ${esc(LABEL[s.status])}">
      <div class="card__head">
        <span class="card__idx">${pad(i + 1)}</span>
        <div class="card__title"><h3 class="card__name">${esc(s.name)}</h3><p class="kicker kicker--dim card__group">${esc(s.groupLabel || '')}</p></div>
        ${pill(s.status)}
      </div>
      <p class="card__summary">${esc(s.summary || '')}${since}</p>
      ${incidents ? `<ul class="card__inc">${incidents}</ul>` : ''}
      ${lastKnown}
      ${s.note ? `<p class="card__note">${esc(s.note)}</p>` : ''}
      <div class="card__meta">
        <span>Fonte: <b>${esc(src.name || '—')}</b></span>
        <span>${esc(src.type || '')}${src.confidence && src.confidence !== '—' ? ` · confiabilidade ${esc(src.confidence)}` : ''}</span>
        ${monitorLine}
      </div>
      <div class="card__links">${(s.links || []).map((l) => link(l.url, l.label)).join('')}</div>
    </article>`;
  }

  function renderCards(d) {
    const list = d.services.map((s, i) => [s, i]).filter(([s]) => passes(s));
    $('cards').innerHTML = list.map(([s, i]) => card(s, i)).join('');
    $('cards-empty').hidden = list.length > 0;
    $('visible-count').textContent = `${pad(list.length)} / ${pad(d.services.length)}`;
  }

  function renderIncidents(d) {
    const rows = [];
    for (const s of d.services) for (const x of s.incidents || []) rows.push({ s, x });
    rows.sort((a, b) => Date.parse(b.x.updatedAt || 0) - Date.parse(a.x.updatedAt || 0));
    $('incident-count').textContent = pad(rows.length);
    $('incidents').innerHTML = rows.length
      ? rows.map(({ s, x }) => `<div class="row">
          <span class="row__when">${esc(fmtFull(x.startedAt || x.updatedAt))}</span>
          <div class="row__what">${pill(x.level)} <strong>${esc(s.name)}</strong><p>${esc(x.title)}</p>${x.description ? `<p>${esc(x.description)}</p>` : ''}</div>
          <span class="row__link">${link(x.url, 'Comunicado')}</span></div>`).join('')
      : '<p class="empty">Nenhum incidente ativo publicado pelas fontes oficiais monitoradas.</p>';
  }

  function historyText(e) {
    if (e.type === 'status_change') return `${LABEL[e.from] || e.from} → ${LABEL[e.to] || e.to}`;
    if (e.type === 'monitor_failure') return `A fonte oficial não respondeu em ${e.count} verificações seguidas. ${e.detail || ''}`;
    if (e.type === 'monitor_recovered') return 'A fonte oficial voltou a responder.';
    return e.title || '';
  }

  function renderHistory() {
    const items = state.history.filter((e) => !state.historyService || e.serviceId === state.historyService);
    const shown = items.slice(0, state.historyShown);
    $('history').innerHTML = shown.length
      ? shown.map((e) => `<div class="row">
          <span class="row__when">${esc(fmtFull(e.at))}</span>
          <div class="row__what"><strong>${esc(e.serviceName)}</strong> · <span class="kicker kicker--dim">${esc(EVENT_LABEL[e.type] || e.type)}</span><p>${esc(historyText(e))}</p></div>
          <span class="row__link">${link(e.url, 'Fonte')}</span></div>`).join('')
        + (items.length > shown.length ? '<button type="button" class="chip more" id="history-more">Mostrar mais</button>' : '')
      : '<p class="empty">Nenhuma mudança registrada ainda. O histórico começa a partir da primeira verificação.</p>';
  }

  function renderHistoryFilter(d) {
    const sel = $('history-filter');
    if (sel.options.length > 1) return;
    for (const s of d.services) {
      const o = document.createElement('option');
      o.value = s.id; o.textContent = s.name;
      sel.appendChild(o);
    }
  }

  function renderIntegrations(d) {
    const i = d.integrations || {};
    const last = (i.lastAlertResults || [])[0];
    const block = (title, on, onText, offText) => `<div class="panel integ"><p class="kicker ${on ? '' : 'kicker--dim'}">${on ? '● Ativo' : '○ Não configurado'}</p><h3>${esc(title)}</h3><p>${esc(on ? onText : offText)}</p></div>`;
    $('integrations').innerHTML = [
      block('Alertas no Telegram', i.telegram, 'Mensagens automáticas quando um status muda (com confirmação em 2 verificações e sem duplicadas).', 'Opcional e gratuito. Configure TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID como segredos.'),
      block('Alertas por e-mail', i.email, 'Envio via Resend (plano gratuito) a cada mudança relevante.', 'Opcional. Configure RESEND_API_KEY, ALERT_EMAIL_FROM e ALERT_EMAIL_TO como segredos.'),
      block('Microsoft Graph', i.microsoftGraph, 'Microsoft 365 monitorado pela API oficial de Service Health do seu tenant.', 'Sem credenciais: Microsoft 365 usa o feed público oficial, com cobertura parcial.'),
      `<div class="panel integ"><p class="kicker kicker--dim">Pendente</p><h3>WhatsApp</h3><p>Sem fonte oficial automatizável. Alertas por WhatsApp só com integração oficial (WhatsApp Business Platform) e aprovação posterior.</p></div>`,
    ].join('') + (last ? `<p class="small muted">Último envio de alerta: ${esc(last.channel)} · ${last.ok ? 'entregue' : 'falhou: ' + esc(last.error)} · ${esc(fmtFull(last.at))}</p>` : '');
  }

  function render() {
    const d = state.data;
    if (!d) return;
    renderHeader(d);
    renderFilters(d);
    renderCards(d);
    renderIncidents(d);
    renderHistoryFilter(d);
    renderIntegrations(d);
    renderHistory();
  }

  // ---------- dados ----------
  async function loadStatus() {
    try {
      state.data = await api('/api/status');
      render();
    } catch (e) {
      const b = $('banner');
      b.hidden = false;
      b.innerHTML = `<strong>Não foi possível carregar o painel.</strong> ${esc(e.message)}. Nova tentativa em 1 minuto.`;
    }
  }
  async function loadHistory() {
    try {
      const r = await api('/api/history?limit=300');
      state.history = r.items || [];
      renderHistory();
    } catch { /* mantém o histórico atual */ }
  }

  async function manualRefresh() {
    const btn = $('refresh-btn');
    const msg = $('refresh-msg');
    btn.disabled = true;
    $('refresh-label').textContent = 'Verificando…';
    msg.textContent = '';
    try {
      const r = await api('/api/refresh', { method: 'POST' });
      state.data = r;
      render();
      msg.textContent = r.throttled
        ? `Dados já atualizados ${rel(r.lastCheck)}. Nova consulta às fontes liberada em ${Math.ceil(r.retryInSeconds / 60)} min.`
        : 'Fontes oficiais consultadas agora.';
      await loadHistory();
    } catch (e) {
      msg.textContent = `Falha ao atualizar: ${e.message}`;
    } finally {
      btn.disabled = false;
      $('refresh-label').textContent = 'Atualizar agora';
    }
  }

  // ---------- eventos ----------
  document.addEventListener('click', (ev) => {
    const g = ev.target.closest('[data-group]');
    const s = ev.target.closest('[data-status]');
    if (g) { state.group = g.dataset.group; render(); }
    if (s) { state.status = s.dataset.status; render(); }
    if (ev.target.id === 'history-more') { state.historyShown += 30; renderHistory(); }
  });
  $('refresh-btn').addEventListener('click', manualRefresh);
  $('history-filter').addEventListener('change', (e) => { state.historyService = e.target.value; state.historyShown = 20; renderHistory(); });

  let lastHistory = 0;
  async function tick() {
    if (document.visibilityState !== 'visible') return;
    await loadStatus();
    if (Date.now() - lastHistory > HISTORY_POLL_MS) { lastHistory = Date.now(); await loadHistory(); }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tick(); });
  setInterval(tick, POLL_MS);
  setInterval(() => { if (state.data?.lastCheck) $('last-rel').textContent = `${rel(state.data.lastCheck)} · ${state.data.trigger === 'manual' ? 'atualização manual' : 'verificação automática'}`; }, 30_000);
  tick();
})();
