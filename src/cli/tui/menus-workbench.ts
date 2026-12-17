import { getTuiClient, menuSelect, menuInput, menuConfirm, printJson, pause, BACK, backChoice } from './engine.js';
import { sleep } from '../cmd-helpers.js';
import { promptTestAction } from './menus-v330.js';

// TUI menus of the lgp 3.2.0 groups. Same routes as commands/workbench.ts,
// company-workbench.ts, prompts.ts and credits.ts.

const seg = encodeURIComponent;
const PAID = 'This uses the Epsimo AI credits of your company owner. Continue?';

export async function workbenchMenu() {
  while (true) {
    const action = await menuSelect('Workbench', [
      { name: 'List workflows', value: 'defs' },
      { name: 'Options (clients, projects, ICPs, services)', value: 'options' },
      { name: 'List runs', value: 'runs' },
      { name: 'Run details', value: 'run' },
      { name: 'Start a run (uses credits)', value: 'start' },
      { name: 'Pause a run', value: 'pause' },
      { name: 'Resume a run', value: 'resume' },
      { name: 'Cancel a run', value: 'cancel' },
      backChoice(),
    ]);
    if (action === BACK) return;
    const c = getTuiClient();
    try {
      if (action === 'defs') printJson(await c.get('/workbench/definitions'));
      else if (action === 'options') {
        const clientId = await menuInput('Client ID (or blank):');
        printJson(await c.get(`/workbench/options${clientId ? `?clientId=${seg(clientId)}` : ''}`));
      } else if (action === 'runs') printJson(await c.get('/workbench/runs'));
      else if (action === 'run') printJson(await c.get(`/workbench/runs/${seg(await menuInput('Run ID:'))}`));
      else if (action === 'start') {
        const definitionId = await menuInput('Workflow (definition) ID:');
        printJson(await c.get('/credits'));
        if (await menuConfirm(PAID)) printJson(await c.post('/workbench/runs', { definitionId }));
      } else {
        const runId = await menuInput('Run ID:');
        if (action !== 'cancel' || await menuConfirm(`Cancel run ${runId} for good?`)) {
          printJson(await c.post(`/workbench/runs/${seg(runId)}/control`, { action }));
        }
      }
    } catch (e: any) { console.error('Error:', e.message); }
    await pause();
  }
}

export async function companyWorkbenchMenu() {
  while (true) {
    const action = await menuSelect('Company Workbench', [
      { name: 'Settings', value: 'settings' },
      { name: 'Import companies (free)', value: 'import' },
      { name: 'List companies', value: 'list' },
      { name: 'Run estimate', value: 'estimate' },
      { name: 'Run all companies (uses credits)', value: 'run' },
      backChoice(),
    ]);
    if (action === BACK) return;
    const c = getTuiClient();
    try {
      if (action === 'settings') printJson(await c.get('/company-workbench/settings'));
      else if (action === 'list') {
        const tier = await menuInput('Tier (A, B, C, unscored or blank):');
        printJson(await c.get(`/company-workbench/companies${tier ? `?tier=${seg(tier)}` : ''}`));
      } else if (action === 'estimate') printJson(await c.get('/company-workbench/run/estimate'));
      else if (action === 'import') {
        for (let round = 1; round <= 100; round++) {
          const res = await c.post('/company-workbench/import');
          if (!res.success) { printJson(res); break; }
          console.log(`  Round ${round}: ${res.data?.created ?? 0} created, ${res.data?.updated ?? 0} updated, ${res.data?.pending ?? 0} pending`);
          if (res.data?.done !== false) { printJson(res); break; }
          await sleep(1000);
        }
      } else if (action === 'run') {
        const est = await c.get('/company-workbench/run/estimate');
        printJson(est);
        if (est.success && typeof est.data?.estimate === 'number'
          && await menuConfirm(`Score ${est.data.count} companies for about ${est.data.estimate} credits? ${PAID}`)) {
          printJson(await c.post('/company-workbench/run', { confirmCredits: est.data.estimate }));
        }
      }
    } catch (e: any) { console.error('Error:', e.message); }
    await pause();
  }
}

export async function promptsMenu() {
  while (true) {
    const action = await menuSelect('Prompts', [
      { name: 'List prompts and versions', value: 'list' },
      { name: 'Get a version', value: 'get' },
      { name: 'Test a version against the active prompt (uses credits)', value: 'test' },
      { name: 'Test result', value: 'result' },
      backChoice(),
    ]);
    if (action === BACK) return;
    const c = getTuiClient();
    try {
      if (action === 'list') printJson(await c.get('/prompts'));
      else if (action === 'test') await promptTestAction();
      else if (action === 'result') printJson(await c.get(`/prompts/tests/${seg(await menuInput('Test ID:'))}`));
      else printJson(await c.get(`/prompts/${seg(await menuInput('Kind (score, cold_email, cold_email_1..3):'))}/versions/${seg(await menuInput('Version ID:'))}`));
    } catch (e: any) { console.error('Error:', e.message); }
    await pause();
  }
}

export async function creditsMenu() {
  try { printJson(await getTuiClient().get('/credits')); } catch (e: any) { console.error('Error:', e.message); }
  await pause();
}
