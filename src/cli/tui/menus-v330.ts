import { getTuiClient, menuSelect, menuInput, menuConfirm, printJson, pause, BACK, backChoice } from './engine.js';

// TUI menus of the lgp 3.3.0 groups. Same routes as commands/enrichment-services.ts,
// tasks.ts (enrich-client), source-leads.ts and sell.ts (3.4.0: Sell > Sync with CRM,
// crm-sync.ts). Paid starts show the free estimate first and ask before sending it back.

const PAID = 'This uses the Epsimo AI credits of your company owner. Continue?';
const ids = (text: string) => text.split(',').map((s) => s.trim()).filter(Boolean);

export async function enrichmentServicesMenu() {
  while (true) {
    const action = await menuSelect('Enrichment services', [
      { name: 'Epsimo AI catalog', value: 'catalog' },
      { name: 'Saved connections (metadata)', value: 'credentials' },
      { name: "Enrich a client's leads (uses credits)", value: 'enrich' },
      { name: 'Copy source leads (free)', value: 'copy' },
      backChoice(),
    ]);
    if (action === BACK) return;
    const c = getTuiClient();
    try {
      if (action === 'catalog') printJson(await c.get('/enrichment-services/catalog'));
      else if (action === 'credentials') printJson(await c.get('/enrichment-credentials'));
      else if (action === 'copy') {
        const leadIds = ids(await menuInput('Source lead ids (comma-separated, at most 200):'));
        const target = await menuSelect('Copy into', [
          { name: 'B2B leads', value: 'b2b' },
          { name: 'B2B leads and enriched leads', value: 'enrich' },
        ]);
        printJson(await c.post('/source-leads/copy', { leadIds, target }));
      } else if (action === 'enrich') {
        const scope = {
          clientId: await menuInput('Client ID:'),
          serviceIds: ids(await menuInput('Service ids (comma-separated, 1 to 5):')),
        };
        const est = await c.post('/tasks/enrich/client', scope);
        printJson(est);
        const e = est.data?.estimate;
        if (est.success && typeof e?.credits === 'number'
          && await menuConfirm(`Enrich ${e.leads} leads (${e.items} calls, at most ${e.credits} credits)? ${PAID}`)) {
          printJson(await c.post('/tasks/enrich/client', { ...scope, confirm: true, expectedItems: e.items, expectedCredits: e.credits }));
        }
      }
    } catch (e: any) { console.error('Error:', e.message); }
    await pause();
  }
}

export async function sellMenu() {
  while (true) {
    const action = await menuSelect('Sell', [
      { name: 'Campaign assistant status', value: 'assistant' },
      { name: 'CRM sync: context (target, clients)', value: 'context' },
      { name: 'CRM sync: estimate for a client (free)', value: 'estimate' },
      { name: 'CRM sync: start for a client (uses credits)', value: 'start' },
      { name: 'CRM sync: history', value: 'history' },
      { name: 'CRM sync: status of a sync', value: 'status' },
      { name: 'Lead CRM settings', value: 'lead-settings' },
      { name: 'Company CRM settings', value: 'settings' },
      backChoice(),
    ]);
    if (action === BACK) return;
    const c = getTuiClient();
    try {
      if (action === 'assistant') printJson(await c.get('/sell/campaigns/assistant'));
      else if (action === 'context') printJson(await c.get('/sell/crm-sync/context'));
      else if (action === 'history') printJson(await c.get('/sell/crm-sync/runs'));
      else if (action === 'lead-settings') printJson(await c.get('/company-workbench/crm/lead-settings'));
      else if (action === 'settings') printJson(await c.get('/company-workbench/crm/settings'));
      else if (action === 'status') {
        const runId = await menuInput('Sync id (runId):');
        printJson(await c.get(`/sell/crm-sync/runs/${encodeURIComponent(runId)}/status`));
      } else {
        // Same body as `lgp sell crm-sync estimate|start`: all leads of the client, usable email required.
        const min = (await menuInput('Minimum lead score (0-100, empty for none):')).trim();
        const rules: Record<string, any> = { requireUsableEmail: true };
        if (min) rules.minScore = Number(min);
        const selection = { clientId: await menuInput('Client ID:'), base: 'all', rules };
        const est = await c.post('/sell/crm-sync/estimate', { selection, cost: true, pageSize: 5 });
        printJson(est);
        const leads = est.data?.counts?.eligible;
        const credits = est.data?.cost?.credits;
        if (action === 'start' && est.success && typeof leads === 'number' && leads > 0 && typeof credits === 'number'
          && await menuConfirm(`Sync ${leads} leads to the CRM for about ${credits} credits? ${PAID}`)) {
          const requestId = `tui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
          printJson(await c.post('/sell/crm-sync', { selection, confirmLeads: leads, confirmCredits: credits, requestId }));
        }
      }
    } catch (e: any) { console.error('Error:', e.message); }
    await pause();
  }
}

/** Prompts menu entry: side-by-side test of a saved version (estimate, then confirm). */
export async function promptTestAction() {
  const c = getTuiClient();
  const kind = await menuInput('Kind (score, cold_email, cold_email_1..3):');
  const body = { versionId: await menuInput('Version ID:'), clientId: await menuInput('Client ID (its leads are the sample):') };
  const path = `/prompts/${encodeURIComponent(kind)}/tests`;
  const est = await c.post(path, body);
  printJson(est);
  const e = est.data?.estimate;
  if (est.success && typeof e?.maxCredits === 'number'
    && await menuConfirm(`Run ${e.calls} AI calls (at most ${e.maxCredits} credits)? ${PAID}`)) {
    printJson(await c.post(path, { ...body, confirm: true, expectedCalls: e.calls, expectedCredits: e.maxCredits }));
  }
}
