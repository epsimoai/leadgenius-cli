import { Command } from 'commander';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { confirmDestructive } from '../secrets.js';
import { fail } from '../utils.js';
import { PAID_NOTICE, intFlag, interactive, list, query, readJsonObjectFile, seg, sleep } from '../cmd-helpers.js';
import { registerCompanyCrmCommands } from './crm-sync.js';

// Company Workbench (account ABM): /api/automation/company-workbench/*.
// Docs: docs/automation-api/21_Company_Workbench.md in the LeadGenius repo.
// One row per company across all Clients, scored A/B/C from fit and intent.
// Separate from `lgp companies` (/companies, the older per-client territory rows).
// import, run and `settings set` need a creator who is a company owner or admin
// (403 ADMIN_ROLE_REQUIRED); `settings set` also needs an admin (full access) key.

const FLOW_HELP = `
Typical flow:
  lgp company-workbench settings get            criteria and tools (optional: settings set)
  lgp company-workbench import                  repeats until every company is imported (free)
  lgp company-workbench estimate                credits of a run
  lgp company-workbench run                     shows the estimate, asks, then starts (uses credits)
  lgp tasks status <jobId>                      follow the run
  lgp company-workbench companies list --tier A read the scores
Only run uses credits: the Epsimo AI credits of your company owner, charged per
successful tool call, like a run started in the app.`;

const TIERS = ['A', 'B', 'C', 'unscored'];
const MAX_RUN_IDS = 2000;

export function registerCompanyWorkbenchCommands(program: Command) {
  const cw = program
    .command('company-workbench')
    .description('Company Workbench (account ABM): import, score and tier the companies of your whole account (lgp 3.2.0)')
    .addHelpText('after', FLOW_HELP);

  const settings = cw.command('settings').description('Account-wide criteria and tools');

  settings
    .command('get')
    .description('The saved criteria (the defaults when none are saved), credits per company and the creator\'s role')
    .action(async () => {
      formatOutput(await getClient().get('/company-workbench/settings'));
    });

  settings
    .command('set')
    .description('Save the criteria from a JSON file (admin key, owner or admin). Applies to every later run')
    .requiredOption('--file <path>', 'JSON file: the settings object, or { "settings": { ... } }. Send the whole object read with `settings get`, changed')
    .option('-y, --yes', 'Do not ask for confirmation', false)
    .action(async (options) => {
      const body = readJsonObjectFile(options.file);
      if (!body) return;
      if (!(await confirmDestructive('Save the Company Workbench settings: every later run of the account uses them', options.yes))) return;
      formatOutput(await getClient().put('/company-workbench/settings', body));
    });

  cw
    .command('import')
    .description('Import every company named in the leads of all your Clients (free). Repeats the call until done')
    .option('--max-rounds <n>', 'Stop after this many calls (each writes for about 20 seconds)', '100')
    .action(async (options) => {
      const maxRounds = intFlag(options.maxRounds, '--max-rounds', 1, 10000);
      if (maxRounds === null || maxRounds === undefined) return;
      const c = getClient();
      const totals = { created: 0, updated: 0, failed: 0 };
      let res: any;
      let round = 0;
      while (round < maxRounds) {
        round++;
        res = await c.post('/company-workbench/import');
        if (!res.success) { formatOutput(res); return; }
        const d = res.data ?? {};
        totals.created += Number(d.created) || 0;
        totals.updated += Number(d.updated) || 0;
        totals.failed += Number(d.failed) || 0;
        console.error(`Round ${round}: ${d.created ?? 0} created, ${d.updated ?? 0} updated, ${d.failed ?? 0} failed, ${d.pending ?? 0} pending` +
          ` (${d.companies ?? '?'} companies from ${d.leadsRead ?? '?'} leads of ${d.clients ?? '?'} clients)`);
        if (d.done !== false) break;
        await sleep(1000);
      }
      const d = res.data ?? {};
      formatOutput({ ...res, data: { ...d, rounds: round, totals } });
      if (d.done === false) {
        console.error(`Stopped after ${round} rounds with ${d.pending ?? '?'} companies pending. Run \`lgp company-workbench import\` again to continue.`);
      } else if (!jsonOutput()) {
        console.error(`Import done: ${totals.created} created, ${totals.updated} updated, ${totals.failed} failed.`);
      }
      if (d.truncated) console.error('The import hit its bound (50,000 leads or 5,000 companies): some companies were not read.');
    });

  const companies = cw.command('companies').description('The company rows of your account');

  companies
    .command('list')
    .description('Company rows with tier, scores and status, ordered by id (100 per page)')
    .option('--tier <tier>', `${TIERS.join(', ')}`)
    .option('-l, --limit <n>', '1 to 100 (default 100)')
    .option('--cursor <cursor>', 'The cursor of the previous page')
    .action(async (options) => {
      if (options.tier && !TIERS.includes(options.tier)) { fail(`--tier must be one of ${TIERS.join(', ')}.`); return; }
      const limit = intFlag(options.limit, '--limit', 1, 100);
      if (limit === null) return;
      formatOutput(await getClient().get(`/company-workbench/companies${query({ tier: options.tier, limit, cursor: options.cursor })}`));
    });

  companies
    .command('get <id>')
    .description('One company with its signals, scoring reason and registry record')
    .action(async (id) => {
      formatOutput(await getClient().get(`/company-workbench/companies/${seg(id)}`));
    });

  cw
    .command('estimate')
    .description('Credits of a run with the saved settings (free)')
    .option('--count <n>', 'Number of companies (default: every company of the account)')
    .action(async (options) => {
      const count = intFlag(options.count, '--count', 0);
      if (count === null) return;
      formatOutput(await getClient().get(`/company-workbench/run/estimate${query({ count })}`));
    });

  cw
    .command('run')
    .description('Score the account\'s companies. Shows the credit estimate and asks first unless --yes. Uses Epsimo AI credits of the company owner')
    .option('--companies <ids>', `Comma-separated company row ids (tca-...), at most ${MAX_RUN_IDS}. Default: every company`)
    .option('-y, --yes', 'Start without asking (the estimate is still checked by the server)', false)
    .addHelpText('after', FLOW_HELP)
    .action(async (options) => {
      const companyIds = list(options.companies);
      if (options.companies !== undefined && companyIds.length === 0) { fail('--companies needs at least one id.'); return; }
      if (companyIds.length > MAX_RUN_IDS) { fail(`--companies has ${companyIds.length} ids; a run takes at most ${MAX_RUN_IDS}.`); return; }
      const c = getClient();

      const est = await c.get(`/company-workbench/run/estimate${query({ count: companyIds.length || undefined })}`);
      if (!est.success) { formatOutput(est); return; }
      const e = est.data ?? {};
      if (typeof e.estimate !== 'number') { fail('The server returned no credit estimate.'); return; }
      if (e.withinLimit === false) {
        fail(`${e.count} companies is more than the ${e.maxCompaniesPerRun ?? MAX_RUN_IDS} of one run.`, 'Select a subset with --companies id1,id2,...');
        return;
      }
      if (e.count === 0) { fail('There is no company to run.', 'Import them first: lgp company-workbench import'); return; }
      console.error(`Estimate: ${e.count} companies x ${e.creditsPerCompany ?? '?'} credits = ${e.estimate} credits, charged per successful tool call.`);

      if (!(await confirmDestructive(`${PAID_NOTICE}: score ${e.count} companies for about ${e.estimate} credits`, options.yes))) return;

      const send = (confirmCredits: number) =>
        c.post('/company-workbench/run', companyIds.length ? { companyIds, confirmCredits } : { confirmCredits });
      let confirmed = e.estimate;
      let res = await send(confirmed);

      // The settings or the company count changed between the estimate and the start.
      const newEstimate = res.details?.estimate;
      if (!res.success && res.code === 'CREDITS_CONFIRMATION_REQUIRED' && typeof newEstimate === 'number') {
        let again = false;
        if (options.yes) {
          if (newEstimate <= confirmed) {
            console.error(`The estimate is now ${newEstimate} credits (not more than the ${confirmed} accepted): sending it again.`);
            again = true;
          }
        } else if (interactive()) {
          again = await confirmDestructive(`The estimate changed to ${newEstimate} credits${res.details?.companies !== undefined ? ` for ${res.details.companies} companies` : ''}. ${PAID_NOTICE}`, false);
        }
        if (again) {
          confirmed = newEstimate;
          res = await send(confirmed);
        }
      }

      formatOutput(res);
      if (res.success) {
        if (res.data?.billingNotice) console.error(`Note: ${res.data.billingNotice}`);
        if (res.data?.jobId && !jsonOutput()) console.error(`Follow it with: lgp tasks status ${res.data.jobId}`);
      }
    });

  // lgp 3.4.0: `company-workbench crm ...` (CRM sync settings, preview, company sync), in crm-sync.ts.
  registerCompanyCrmCommands(cw);
}
