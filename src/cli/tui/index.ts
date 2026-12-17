import { select, input, password } from '@inquirer/prompts';
import { getOrCreateClient, menuSelect, EXIT, exitChoice } from './engine.js';
import { authMenu, leadsMenu, tasksMenu } from './menus-core.js';
import { fsdMenu, companiesMenu, webhooksMenu, tablesMenu } from './menus-data.js';
import { usersMenu, orgMenu, cognitoMenu, epsimoMenu } from './menus-users.js';
import { adminMenu, generateMenu, campaignsMenu, clientsMenu, sharesMenu, maintenanceMenu, pipelineMenu, accountAnalysisMenu } from './menus-extra.js';
import { workbenchMenu, companyWorkbenchMenu, promptsMenu, creditsMenu } from './menus-workbench.js';
import { enrichmentServicesMenu, sellMenu } from './menus-v330.js';
import { loadSession, saveSession, clearSession, sessionSummary, sessionPath } from '../session.js';
import { isSecretKey } from '../secrets.js';
import { DEFAULT_BASE_URL, RETIRED_BASE_URL } from '../../core/api.js';

async function setup(): Promise<boolean> {
  const session = loadSession();
  // Precedence: LGP_API_KEY, then the saved session, then a hidden prompt.
  const envApiKey = process.env.LGP_API_KEY;
  const envAdminKey = process.env.LGP_ADMIN_KEY;
  const apiKey = envApiKey || session.apiKey || await password({ message: 'API Key (lgp_...):', mask: '*', validate: v => v.startsWith('lgp_') || 'Must start with lgp_' });
  // A saved api.leadgenius.app (retired host) is moved to app.leadgenius.app.
  const savedUrl = session.baseUrl?.replace(/\/$/, '') === RETIRED_BASE_URL ? DEFAULT_BASE_URL : session.baseUrl;
  const promptUrl = !process.env.LGP_URL && !savedUrl;
  const baseUrl = process.env.LGP_URL || savedUrl || await input({ message: 'Base URL:', default: DEFAULT_BASE_URL });
  const adminKey = envAdminKey || session.adminKey || '';
  try {
    const client = getOrCreateClient(apiKey, baseUrl, adminKey || undefined);
    const res = await client.get('/auth/test');
    if (res.success) {
      // Values that come from the environment (keys, LGP_URL) are not written to disk.
      saveSession({
        ...(envApiKey ? {} : { apiKey }),
        ...(envAdminKey ? {} : { adminKey: adminKey || undefined }),
        ...(promptUrl ? { baseUrl } : {}),
        companyId: res.data?.companyId, owner: res.data?.owner,
      });
      console.log(`\n✓ Connected as ${res.data?.owner} (company: ${res.data?.companyId})\n`);
      return true;
    }
    console.error(`✗ Auth failed: ${res.error}`);
    return false;
  } catch (e: any) { console.error('Connection error:', e.message); return false; }
}

async function configMenu() {
  const { input: inp, confirm } = await import('@inquirer/prompts');
  while (true) {
    const action = await menuSelect('Config', [
      { name: '📋 Show saved session', value: 'show' },
      { name: '✏️  Set a value', value: 'set' },
      { name: '🗑️  Reset (clear all)', value: 'reset' },
      { name: '← Back', value: '__back__' },
    ]);
    if (action === '__back__') return;
    if (action === 'show') {
      const summary = sessionSummary();
      if (Object.keys(summary).length === 0) { console.log('\n  \x1b[90mNo saved session.\x1b[0m\n'); continue; }
      console.log(`\n  \x1b[1mSaved Session\x1b[0m  \x1b[90m${sessionPath()}\x1b[0m\n`);
      const maxK = Math.max(...Object.keys(summary).map(k => k.length));
      for (const [k, v] of Object.entries(summary)) console.log(`  ${k.padEnd(maxK)}  ${v}`);
      console.log();
    } else if (action === 'set') {
      const key = await inp({ message: 'Key (e.g. apiKey, baseUrl, epsimoToken):' });
      const val = isSecretKey(key) ? await password({ message: 'Value:', mask: '*' }) : await inp({ message: 'Value:' });
      saveSession({ [key]: val });
      console.log(`\n  \x1b[32m✓\x1b[0m Saved ${key}\n`);
    } else if (action === 'reset') {
      if (await confirm({ message: 'Clear all saved credentials?', default: false })) {
        clearSession();
        console.log('\n  \x1b[32m✓\x1b[0m Session cleared. Restart TUI to re-authenticate.\n');
      }
    }
  }
}

export async function startTui() {
  // The menus need a terminal: without one the prompts would wait forever.
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error('lgp interactive mode needs a terminal. Run `lgp --help` to see the commands.');
    process.exit(1);
  }
  console.log('\n🚀 LeadGenius Pro — Interactive Mode\n');
  if (!await setup()) { process.exit(1); }

  while (true) {
    const group = await menuSelect('Main Menu', [
      { name: '🔑 Auth — Test connection', value: 'auth' },
      { name: '👥 Leads — Manage leads', value: 'leads' },
      { name: '⚡ Tasks — Background jobs', value: 'tasks' },
      { name: '🚀 FSD — Pipeline campaigns', value: 'fsd' },
      { name: '🏢 Companies — Territory intel', value: 'companies' },
      { name: '🔗 Webhooks — Inbound events', value: 'webhooks' },
      { name: '📋 Tables — Generic CRUD', value: 'tables' },
      { name: '👤 Users — User management', value: 'users' },
      { name: '🏛️  Org — Company management', value: 'org' },
      { name: '🔐 Cognito — User pool', value: 'cognito' },
      { name: '🤖 Epsimo AI — Credits & threads', value: 'epsimo' },
      { name: '🎯 Generate — Lead generation', value: 'generate' },
      { name: 'Workbench - Workflows and runs', value: 'workbench' },
      { name: 'Company Workbench - Account ABM scoring', value: 'company-workbench' },
      { name: 'Prompts - Scoring and email prompts', value: 'prompts' },
      { name: 'Credits - Company owner balance', value: 'credits' },
      { name: 'Enrichment services - Catalog, connections, client runs', value: 'enrichment-services' },
      { name: 'Sell - Campaign assistant and CRM sync', value: 'sell' },
      { name: '📊 Campaigns — ABM campaigns', value: 'campaigns' },
      { name: '📁 Clients — Client management', value: 'clients' },
      { name: '🔗 Shares — Shared links', value: 'shares' },
      { name: '📈 Pipeline — Analytics', value: 'pipeline' },
      { name: '📉 Account Analysis', value: 'account-analysis' },
      { name: '🛠️  Maintenance — Bugs & requests', value: 'maintenance' },
      { name: '⚙️  Admin — Backups & system', value: 'admin' },
      { name: '🔧 Config — Session & credentials', value: 'config' },
      exitChoice(),
    ]);

    if (group === EXIT) { console.log('Goodbye!'); process.exit(0); }

    try {
      if (group === 'config') {
        await configMenu();
        continue;
      }
      const menus: Record<string, () => Promise<void>> = {
        auth: authMenu, leads: leadsMenu, tasks: tasksMenu, fsd: fsdMenu,
        companies: companiesMenu, webhooks: webhooksMenu, tables: tablesMenu,
        users: usersMenu, org: orgMenu, cognito: cognitoMenu, epsimo: epsimoMenu,
        generate: generateMenu, campaigns: campaignsMenu, clients: clientsMenu,
        shares: sharesMenu, pipeline: pipelineMenu, 'account-analysis': accountAnalysisMenu,
        workbench: workbenchMenu, 'company-workbench': companyWorkbenchMenu, prompts: promptsMenu, credits: creditsMenu,
        'enrichment-services': enrichmentServicesMenu, sell: sellMenu,
        maintenance: maintenanceMenu, admin: adminMenu,
      };
      await menus[group]();
    } catch (e: any) {
      if (e.name === 'ExitPromptError') { console.log('Goodbye!'); process.exit(0); }
      console.error('Error:', e.message);
    }
  }
}
