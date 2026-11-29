// Modelo de status normalizado usado em todo o projeto.
export const STATUS = Object.freeze({
  OPERATIONAL: 'operational',
  DEGRADED: 'degraded',
  OUTAGE: 'outage',
  MAINTENANCE: 'maintenance',
  UNKNOWN: 'unknown', // sem dados (falha ao consultar a fonte ou resposta não reconhecida)
  UNCONFIRMED: 'unconfirmed', // não existe fonte automatizável confiável: consulta manual
});

export const STATUS_LABEL = Object.freeze({
  operational: 'Operacional',
  degraded: 'Instabilidade',
  outage: 'Interrupção',
  maintenance: 'Manutenção',
  unknown: 'Sem dados',
  unconfirmed: 'Sem confirmação',
});

// Gravidade para escolher o "pior" status entre componentes.
const SEVERITY = { operational: 0, unconfirmed: 1, unknown: 1, maintenance: 2, degraded: 3, outage: 4 };

export function worst(statuses) {
  let out = STATUS.OPERATIONAL;
  for (const s of statuses) if ((SEVERITY[s] ?? 0) > (SEVERITY[out] ?? 0)) out = s;
  return out;
}

export function isProblem(status) {
  return status === STATUS.DEGRADED || status === STATUS.OUTAGE || status === STATUS.MAINTENANCE;
}

// Statuspage / incident.io (formato compatível /api/v2)
export function fromStatuspageComponent(s) {
  switch (s) {
    case 'operational': return STATUS.OPERATIONAL;
    case 'degraded_performance': return STATUS.DEGRADED;
    case 'partial_outage': return STATUS.DEGRADED;
    case 'major_outage': return STATUS.OUTAGE;
    case 'under_maintenance': return STATUS.MAINTENANCE;
    default: return null;
  }
}

export function fromStatuspageIndicator(i) {
  switch (i) {
    case 'none': return STATUS.OPERATIONAL;
    case 'minor': return STATUS.DEGRADED;
    case 'major': return STATUS.OUTAGE;
    case 'critical': return STATUS.OUTAGE;
    case 'maintenance': return STATUS.MAINTENANCE;
    default: return null;
  }
}

export function fromStatuspageImpact(i) {
  switch (i) {
    case 'none': return STATUS.DEGRADED;
    case 'minor': return STATUS.DEGRADED;
    case 'major': return STATUS.OUTAGE;
    case 'critical': return STATUS.OUTAGE;
    case 'maintenance': return STATUS.MAINTENANCE;
    default: return STATUS.DEGRADED;
  }
}

// Texto livre (Microsoft). Retorna null quando não reconhece: nunca chuta.
export function fromFreeText(text) {
  const t = String(text || '').toLowerCase().replace(/\s+/g, '');
  if (!t) return null;
  if (/^(operational|available|serviceoperational|servicerestored|resolved|restored|falsepositive|postincidentreviewpublished|mitigated|mitigatedexternal|resolvedexternal|investigationsuspended)$/.test(t)) return STATUS.OPERATIONAL;
  if (/(interrupt|outage|down|unavailable)/.test(t)) return STATUS.OUTAGE;
  if (/(maint)/.test(t)) return STATUS.MAINTENANCE;
  if (/(degrad|investigat|restoring|extendedrecovery|verifying|advisory|incident|issue|confirmed|reported|limited)/.test(t)) return STATUS.DEGRADED;
  return null;
}
