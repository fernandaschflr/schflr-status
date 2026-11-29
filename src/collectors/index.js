import { collectGoogle } from './google.js';
import { collectStatuspage } from './statuspage.js';
import { collectMicrosoftPublic, collectMicrosoftGraph, graphConfigured } from './microsoft.js';
import { STATUS } from '../lib/status.js';

function collectManual(service) {
  return {
    status: STATUS.UNCONFIRMED,
    summary: 'Sem fonte oficial automatizável. Consulte manualmente pelos links oficiais.',
    incidents: [],
    source: { name: 'Consulta manual', type: 'Sem fonte automatizável confiável', url: service.links?.[0]?.url || null, confidence: '—' },
    note: service.params?.reason || null,
  };
}

export const COLLECTORS = {
  google: collectGoogle,
  statuspage: collectStatuspage,
  microsoftPublic: collectMicrosoftPublic,
  microsoftGraph: collectMicrosoftGraph,
  manual: collectManual,
};

export function resolveCollector(service, env) {
  if (service.collector === 'microsoftGraph' && !graphConfigured(env)) return service.fallback || 'manual';
  return service.collector;
}
