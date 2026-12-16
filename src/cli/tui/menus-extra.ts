import { getTuiClient, getTuiAdminClient, menuSelect, menuInput, menuConfirm, printJson, pause, BACK, backChoice } from './engine.js';
import { pickClient } from '../client-picker.js';
import { NOT_AVAILABLE_MESSAGE } from '../utils.js';
import { getSessionValue } from '../session.js';
import { explainLeadGenResult } from '../lead-gen-notes.js';

// Admin routes live under /api/admin and authenticate with X-Admin-Key (LGP_ADMIN_KEY).
const ADMIN = { apiPrefix: '/api/admin' };

// Lead generation: POST /lead-generation needs X-Epsimo-Token on the Trigger.dev
// runtime only (1 credit per saved lead); the AWS runtime bills the company owner
// (1 credit per 10 saved leads, minimum 1) and needs no token. See commands/generate.ts.
function epsimoHeader() {
  const token = process.env.LGP_EPSIMO_TOKEN || getSessionValue('epsimoToken');
  return token ? { extraHeaders: { 'X-Epsimo-Token': token } } : undefined;
}

export async function adminMenu() {
  while (true) {
    const action = await menuSelect('Admin', [
      { name: 'Backup → List tables', value: 'tables' },
      { name: 'Backup → Create', value: 'backup-create' },
      { name: 'Backup → List backups', value: 'backup-list' },
      { name: 'Backup → Restore', value: 'backup-restore' },
      { name: 'PITR status', value: 'pitr-status' },
      { name: 'PITR enable', value: 'pitr-enable' },
      { name: 'PITR disable', value: 'pitr-disable' },
      { name: 'Org tree', value: 'org-tree' },
      { name: 'List all companies', value: 'companies' },
      { name: 'List all users', value: 'users' },
      { name: 'List views', value: 'views' },
      { name: 'List clients', value: 'clients' },
      backChoice(),
    ]);
    if (action === BACK) return;
    const c = getTuiAdminClient();
    try {
      if (action === 'tables') { printJson(await c.get('/backups/tables', ADMIN)); }
      else if (action === 'backup-create') {
        const all = await menuConfirm('Backup all tables?');
        const body: any = { all };
        if (!all) body.tableName = await menuInput('Table name:');
        printJson(await c.post('/backups/create', body, ADMIN));
      } else if (action === 'backup-list') { printJson(await c.get('/backups', ADMIN)); }
      else if (action === 'backup-restore') {
        const arn = await menuInput('Backup ARN:');
        const target = await menuInput('Target table name:');
        if (await menuConfirm(`Restore ${arn} into ${target}?`)) printJson(await c.post('/backups/restore', { backupArn: arn, targetTableName: target }, ADMIN));
      } else if (action === 'pitr-status') {
        const table = await menuInput('Table name (or blank for all):');
        const params = new URLSearchParams();
        if (table) params.append('tableName', table);
        printJson(await c.get(`/backups/pitr?${params}`, ADMIN));
      } else if (action === 'pitr-enable') { printJson(await c.post('/backups/pitr', { tableName: await menuInput('Table name:'), enabled: true }, ADMIN)); }
      else if (action === 'pitr-disable') {
        const table = await menuInput('Table name:');
        if (await menuConfirm(`Disable PITR on ${table}?`)) printJson(await c.post('/backups/pitr', { tableName: table, enabled: false }, ADMIN));
      }
      else if (action === 'org-tree') {
        const companyId = await menuInput('Company ID:');
        printJson(await c.get(`/companies/${encodeURIComponent(companyId)}/org-tree`, ADMIN));
      } else if (action === 'companies') { printJson(await c.get('/companies', ADMIN)); }
      else if (action === 'users') { printJson(await c.get('/users', ADMIN)); }
      else if (action === 'views') { printJson(await c.get('/views', ADMIN)); }
      else if (action === 'clients') { printJson(await c.get('/clients', ADMIN)); }
    } catch (e: any) { console.error('Error:', e.message); }
    await pause();
  }
}

export async function generateMenu() {
  while (true) {
    const action = await menuSelect('Lead Generation', [
      { name: 'Generate from ICP', value: 'from-icp' },
      { name: 'Direct provider', value: 'direct' },
      { name: 'Run status', value: 'status' },
      { name: 'History', value: 'history' },
      { name: 'Schedule → Create', value: 'sched-create' },
      { name: 'Schedule → List', value: 'sched-list' },
      { name: 'Schedule → Pause', value: 'sched-pause' },
      { name: 'Schedule → Resume', value: 'sched-resume' },
      { name: 'Schedule → Delete', value: 'sched-delete' },
      backChoice(),
    ]);
    if (action === BACK) return;
    const c = getTuiClient();
    try {
      if (action === 'from-icp') {
        const icp = await menuInput('ICP ID:');
        const clientId = await pickClient(c); if (!clientId) continue;
        const max = await menuInput('Max leads (blank = ICP default):');
        const body: any = { icpId: icp, clientId };
        if (max) body.maxLeads = parseInt(max);
        const res = await c.post('/lead-generation', body, epsimoHeader());
        printJson(res);
        explainLeadGenResult(res, 'from-icp');
      } else if (action === 'direct') {
        const provider = await menuInput('Provider name:');
        const config = await menuInput('Config JSON:');
        const clientId = await pickClient(c); if (!clientId) continue;
        let providerConfig: any;
        try { providerConfig = JSON.parse(config); } catch { console.log('Invalid JSON.'); await pause(); continue; }
        const res = await c.post('/lead-generation', { provider, providerConfig, clientId }, epsimoHeader());
        printJson(res);
        explainLeadGenResult(res, 'direct');
      } else if (action === 'status') { printJson(await c.get(`/lead-generation/${encodeURIComponent(await menuInput('Run ID:'))}`)); }
      else if (action === 'history') { printJson(await c.get('/lead-generation/history')); }
      else if (action === 'sched-create') {
        const icp = await menuInput('ICP ID:');
        const clientId = await pickClient(c); if (!clientId) continue;
        const freq = await menuInput('Frequency (daily/weekly/biweekly/monthly or cron):');
        printJson(await c.post('/lead-generation/schedules', { icpId: icp, clientId, frequency: freq }));
      } else if (action === 'sched-list') { printJson(await c.get('/lead-generation/schedules')); }
      else if (action === 'sched-pause') { printJson(await c.patch(`/lead-generation/schedules/${encodeURIComponent(await menuInput('Schedule ID:'))}`, { enabled: false })); }
      else if (action === 'sched-resume') { printJson(await c.patch(`/lead-generation/schedules/${encodeURIComponent(await menuInput('Schedule ID:'))}`, { enabled: true })); }
      else if (action === 'sched-delete') {
        const id = await menuInput('Schedule ID:');
        if (await menuConfirm(`Delete schedule ${id}?`)) printJson(await c.delete(`/lead-generation/schedules/${encodeURIComponent(id)}`));
      }
    } catch (e: any) { console.error('Error:', e.message); }
    await pause();
  }
}

export async function campaignsMenu() {
  // The API has no /campaigns route (same as `lgp campaigns`).
  console.log('\n  The LeadGenius API has no /campaigns route. Use the FSD menu for pipeline campaigns, or Tables with the ABMCampaign table for ABM campaign records.\n');
  await pause();
}

export async function clientsMenu() {
  while (true) {
    const action = await menuSelect('Clients', [
      { name: 'List clients', value: 'list' },
      { name: 'Create client', value: 'create' },
      backChoice(),
    ]);
    if (action === BACK) return;
    const c = getTuiClient();
    try {
      if (action === 'list') { printJson(await c.get('/tables/Client?limit=100')); }
      else if (action === 'create') {
        const name = await menuInput('Client name:');
        const url = await menuInput('Client URL (or blank):');
        const body: any = { clientName: name };
        if (url) body.companyURL = url;
        printJson(await c.post('/tables/Client', body));
      }
    } catch (e: any) { console.error('Error:', e.message); }
    await pause();
  }
}

export async function sharesMenu() {
  while (true) {
    const action = await menuSelect('Shared Links', [
      { name: 'List shares', value: 'list' },
      { name: 'Get share', value: 'get' },
      { name: 'Create share', value: 'create' },
      { name: 'Extend', value: 'extend' },
      { name: 'Revoke', value: 'revoke' },
      { name: 'Reactivate', value: 'reactivate' },
      backChoice(),
    ]);
    if (action === BACK) return;
    const c = getTuiClient();
    try {
      if (action === 'list') { printJson(await c.get('/shares')); }
      else if (action === 'get') { printJson(await c.get(`/shares/${await menuInput('Share ID:')}`)); }
      else if (action === 'create') {
        const days = await menuInput('Expiration days:', '30');
        const edit = await menuConfirm('Allow editing?');
        printJson(await c.post('/shares', { expirationDays: parseInt(days), allowEdit: edit }));
      } else if (action === 'extend') {
        const id = await menuInput('Share ID:');
        const days = await menuInput('Additional days:');
        printJson(await c.patch(`/shares/${encodeURIComponent(id)}`, { additionalDays: parseInt(days) }));
      } else if (action === 'revoke') { printJson(await c.delete(`/shares/${encodeURIComponent(await menuInput('Share ID:'))}`)); }
      else if (action === 'reactivate') {
        const id = await menuInput('Share ID:');
        const days = await menuInput('New expiration days:', '30');
        printJson(await c.patch(`/shares/${encodeURIComponent(id)}`, { reactivate: true, additionalDays: parseInt(days) }));
      }
    } catch (e: any) { console.error('Error:', e.message); }
    await pause();
  }
}

export async function maintenanceMenu() {
  while (true) {
    const action = await menuSelect('Maintenance', [
      { name: 'List bugs', value: 'bugs-list' },
      { name: 'Report bug', value: 'bugs-report' },
      { name: 'List enhancements', value: 'enh-list' },
      { name: 'Request enhancement', value: 'enh-request' },
      backChoice(),
    ]);
    if (action === BACK) return;
    const c = getTuiClient();
    try {
      if (action === 'bugs-list') {
        const res = await c.get('/tables/Maintenance?limit=100');
        if (res.success && Array.isArray(res.data)) res.data = res.data.filter((r: any) => r.type === 'bug');
        printJson(res);
      } else if (action === 'bugs-report') {
        const desc = await menuInput('Description:');
        const email = await menuInput('Contact email (or blank):');
        printJson(await c.post('/tables/Maintenance', { type: 'bug', description: desc, userEmail: email || undefined, status: 'open' }));
      } else if (action === 'enh-list') {
        const res = await c.get('/tables/Maintenance?limit=100');
        if (res.success && Array.isArray(res.data)) res.data = res.data.filter((r: any) => r.type === 'enhancement');
        printJson(res);
      } else if (action === 'enh-request') {
        const desc = await menuInput('Description:');
        const email = await menuInput('Contact email (or blank):');
        printJson(await c.post('/tables/Maintenance', { type: 'enhancement', description: desc, userEmail: email || undefined, status: 'open' }));
      }
    } catch (e: any) { console.error('Error:', e.message); }
    await pause();
  }
}

export async function pipelineMenu() {
  // The automation API has no pipeline analytics route.
  console.log(`\n  ${NOT_AVAILABLE_MESSAGE}\n`);
  await pause();
}

export async function accountAnalysisMenu() {
  while (true) {
    const action = await menuSelect('Account Analysis', [
      { name: 'List company groups', value: 'list' },
      { name: 'Analyze', value: 'analyze' },
      { name: 'Export', value: 'export' },
      { name: 'Clear cache', value: 'cache-clear' },
      backChoice(),
    ]);
    if (action === BACK) return;
    const c = getTuiClient();
    try {
      if (action === 'list') {
        const clientId = await pickClient(c); if (!clientId) continue;
        printJson(await c.get(`/account-analysis/companies?client_id=${encodeURIComponent(clientId)}`));
      } else if (action === 'analyze') {
        const clientId = await pickClient(c); if (!clientId) continue;
        const company = await menuInput('Company filter (or blank):');
        const params = new URLSearchParams({ client_id: clientId });
        if (company) params.append('company', company);
        printJson(await c.get(`/account-analysis/analyze?${params}`));
      } else if (action === 'export') {
        const clientId = await pickClient(c); if (!clientId) continue;
        const fmt = await menuInput('Format (csv/json):', 'json');
        printJson(await c.get(`/account-analysis/export?client_id=${clientId}&format=${fmt}`));
      } else if (action === 'cache-clear') {
        // No account-analysis cache route exists on the server.
        console.log(`\n  ${NOT_AVAILABLE_MESSAGE}\n`);
      }
    } catch (e: any) { console.error('Error:', e.message); }
    await pause();
  }
}
