// Catálogo de serviços monitorados.
// Para adicionar um serviço novo, inclua um objeto aqui usando um dos coletores
// existentes (google, statuspage, microsoftPublic, microsoftGraph, manual).
// Veja a seção "Adicionar serviços" do README.

export const GOOGLE_DASHBOARD = 'https://www.google.com/appsstatus/dashboard/';

export const SERVICES = [
  {
    id: 'gmail', name: 'Gmail', group: 'google',
    collector: 'google', params: { productId: 'prPt2Yra2CbGsbEm9cpC', productTitle: 'Gmail' },
    links: [{ label: 'Google Workspace Status', url: GOOGLE_DASHBOARD + 'products/prPt2Yra2CbGsbEm9cpC/history' }],
  },
  {
    id: 'drive', name: 'Google Drive', group: 'google',
    collector: 'google', params: { productId: 'VHNA7p3Z5p3iakj5sA8V', productTitle: 'Google Drive' },
    links: [{ label: 'Google Workspace Status', url: GOOGLE_DASHBOARD + 'products/VHNA7p3Z5p3iakj5sA8V/history' }],
  },
  {
    id: 'calendar', name: 'Google Agenda', group: 'google',
    collector: 'google', params: { productId: 'n5hVexuq1PM9onY9qrmo', productTitle: 'Google Calendar' },
    links: [{ label: 'Google Workspace Status', url: GOOGLE_DASHBOARD + 'products/n5hVexuq1PM9onY9qrmo/history' }],
  },
  {
    id: 'meet', name: 'Google Meet', group: 'google',
    collector: 'google', params: { productId: 'sUH4BQXzYXma7NiS94Hi', productTitle: 'Google Meet' },
    links: [{ label: 'Google Workspace Status', url: GOOGLE_DASHBOARD + 'products/sUH4BQXzYXma7NiS94Hi/history' }],
  },
  {
    id: 'outlook', name: 'Outlook / Hotmail', group: 'microsoft',
    collector: 'microsoftPublic', params: { feed: 'm365Consumer', workload: 'Outlook.com' },
    links: [
      { label: 'Microsoft Service Status', url: 'https://status.cloud.microsoft/' },
    ],
  },
  {
    id: 'm365', name: 'Microsoft 365', group: 'microsoft',
    // Se as credenciais da Microsoft Graph estiverem configuradas, usa a API oficial
    // (cobertura completa do tenant). Caso contrário, usa o feed público da página oficial.
    collector: 'microsoftGraph', fallback: 'microsoftPublic',
    params: {
      feed: 'mac',
      graphServices: ['Microsoft 365 suite', 'Exchange Online', 'Microsoft Teams', 'SharePoint Online', 'OneDrive for Business'],
    },
    links: [
      { label: 'Microsoft Service Status', url: 'https://status.cloud.microsoft/' },
      { label: 'Integridade no Admin Center', url: 'https://admin.microsoft.com/Adminportal/Home#/servicehealth' },
    ],
  },
  {
    id: 'whatsapp', name: 'WhatsApp', group: 'mensageria',
    collector: 'manual',
    params: {
      reason: 'A Meta não publica status oficial automatizável para o WhatsApp de uso comum. O Meta Status cobre apenas a plataforma WhatsApp Business e não oferece API documentada.',
    },
    links: [
      { label: 'Meta Status (WhatsApp Business)', url: 'https://metastatus.com/' },
      { label: 'WhatsApp no X (comunicados)', url: 'https://x.com/WhatsApp' },
    ],
  },
  {
    id: 'monday', name: 'Monday', group: 'gestao',
    collector: 'statuspage', params: { base: 'https://status.monday.com' },
    links: [{ label: 'monday.com Status', url: 'https://status.monday.com/' }],
  },
  {
    id: 'clickup', name: 'ClickUp', group: 'gestao',
    collector: 'statuspage', params: { base: 'https://status.clickup.com' },
    links: [{ label: 'ClickUp Status', url: 'https://status.clickup.com/' }],
  },
];

export const GROUPS = {
  google: 'Google Workspace',
  microsoft: 'Microsoft',
  mensageria: 'Mensageria',
  gestao: 'Gestão de projetos',
};
