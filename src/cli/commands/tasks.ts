import { Command } from 'commander';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { BUY_CREDITS_MESSAGE, fail } from '../utils.js';
import { explainError } from '../error-hints.js';
import { intFlag, list } from '../cmd-helpers.js';
import { detailsEstimate, runPaidStart } from '../paid-start.js';

const CLIENT_ENRICH_MAX_SERVICES = 5;
const CLIENT_ENRICH_MAX_LEADS = 500;

export function registerTasksCommands(program: Command) {
  const tasks = program.command('tasks').description('Background task commands');

  tasks
    .command('list')
    .description('List background jobs')
    .option('-s, --status <status>', 'Filter by status')
    .option('-t, --type <type>', 'Filter by type')
    .option('-l, --limit <n>', 'Maximum records (default 50, max 500)')
    .option('--next-token <token>', 'Pagination token') // no -t: that is --type here
    .action(async (options) => {
      const params = new URLSearchParams();
      if (options.status) params.append('status', options.status);
      if (options.type) params.append('type', options.type);
      if (options.limit) params.append('limit', options.limit);
      if (options.nextToken) params.append('nextToken', options.nextToken);
      formatOutput(await getClient().get(`/tasks?${params}`));
    });

  tasks.command('status <jobId>').description('Get job status').action(async (id) => {
    formatOutput(await getClient().get(`/tasks/${encodeURIComponent(id)}`));
  });

  tasks
    .command('enrich')
    .description('Trigger lead enrichment')
    .requiredOption('--lead <id>', 'Lead ID')
    .option('--services <list>', 'Comma-separated services (UrlSettings keys)')
    .option('--service-id <id>', 'EnrichmentService ID (takes precedence over --service-name and --services)')
    .option('--service-name <name>', 'EnrichmentService name')
    .action(async (options) => {
      const body: Record<string, any> = { leadId: options.lead };
      if (options.services) body.services = options.services.split(',');
      if (options.serviceId) body.serviceId = options.serviceId;
      if (options.serviceName) body.serviceName = options.serviceName;
      formatOutput(await getClient().post('/tasks/enrich', body));
    });

  tasks
    .command('copyright')
    .description('Trigger AI content generation')
    .requiredOption('--lead <id>', 'Lead ID')
    .option('--processes <list>', 'Comma-separated processes')
    .option('--overwrite', 'Replace fields that already have content (honoured on the AWS runtime; the Trigger.dev runtime never overwrites)', false)
    .action(async (options) => {
      const body: Record<string, any> = { leadId: options.lead };
      if (options.processes) body.processes = options.processes.split(',');
      if (options.overwrite) body.overwrite = true;
      formatOutput(await getClient().post('/tasks/copyright', body));
    });

  tasks
    .command('score')
    .description('Trigger SDR AI scoring')
    .requiredOption('--lead <id>', 'Lead ID (or comma-separated for batch)')
    .option('--fields <list>', 'Comma-separated scoring fields')
    .option('--overwrite', 'Re-score fields that already have a value', false)
    .action(async (options) => {
      const leadIds = options.lead.split(',');
      const body: any = leadIds.length === 1 ? { leadId: leadIds[0] } : { leadIds };
      if (options.fields) body.fields = options.fields.split(',');
      if (options.overwrite) body.overwrite = true;
      formatOutput(await getClient().post('/tasks/score', body));
    });

  // --- lgp 3.2.0: enrichment estimate and job results (docs/automation-api/03_Tasks.md) ---

  tasks
    .command('estimate')
    .description('Credits, balance and duration of an enrichment job before you start it (free)')
    .requiredOption('--services <ids>', 'Comma-separated EnrichmentService ids of your company (1 to 20)')
    .requiredOption('--leads <n>', 'Number of leads (1 to 100,000)')
    .action(async (options) => {
      const serviceIds = list(options.services);
      if (serviceIds.length < 1 || serviceIds.length > 20) { fail('--services needs 1 to 20 service ids.'); return; }
      const leadCount = intFlag(options.leads, '--leads', 1, 100000);
      if (leadCount === null || leadCount === undefined) return;
      const res = await getClient().post('/tasks/enrich/estimate', { serviceIds, leadCount });
      formatOutput(res);
      // A start that would stop at once answers 200 with a stop code instead of the estimate.
      const stop = res.success ? res.data?.code : undefined;
      if (stop) {
        console.error(`A start would stop at once: ${stop}.`);
        explainError({ success: false, code: stop });
      }
    });

  // --- lgp 3.3.0: client-wide enrichment (POST /tasks/enrich/client, docs/automation-api/03_Tasks.md) ---

  tasks
    .command('enrich-client')
    .description('Enrich the newest leads of one client with 1 to 5 services. Shows the estimate and asks first unless --yes. Uses Epsimo AI credits of the company owner')
    .requiredOption('-c, --client <id>', 'Client id (lgp clients list)')
    .requiredOption('--services <ids>', `Comma-separated enrichment service ids of your company, 1 to ${CLIENT_ENRICH_MAX_SERVICES} (catalog or own-key provider services)`)
    .option('-l, --limit <n>', `Most leads to enrich, 1 to ${CLIENT_ENRICH_MAX_LEADS} (server default 100)`)
    .option('--overwrite', 'Call every lead in scope and replace filled values (default: only leads whose output field is empty)', false)
    .option('--only-empty <field>', 'Only leads where this lead field is empty')
    .option('--search-job <jobId>', 'Only the leads saved by this lead search job')
    .option('--estimate-only', 'Print the estimate and stop (free)', false)
    .option('-y, --yes', 'Start without asking (the server still checks the estimate)', false)
    .addHelpText('after', `
Cost, like the Enrichment page: each lead and catalog service pair that writes
data costs that service's price (creditsPerItem, or cachedCreditsPerItem for an
answer from the tools.epsimo.org cache), charged once to the company owner's
Epsimo AI credits after the fields are written.
There is no extra charge per lead.
A call that fails, returns no data or finds the field already filled costs
nothing. Own-key provider services cost 0 LeadGenius credits (the provider bills
your own plan). The estimate is an upper bound (every call at its full price).
AWS batch runtime only. Follow the run with lgp tasks status <jobId>.`)
    .action(async (options) => {
      const serviceIds = list(options.services);
      if (serviceIds.length < 1 || serviceIds.length > CLIENT_ENRICH_MAX_SERVICES) { fail(`--services needs 1 to ${CLIENT_ENRICH_MAX_SERVICES} service ids.`); return; }
      if (new Set(serviceIds).size !== serviceIds.length) { fail('--services has the same id twice.'); return; }
      const limit = intFlag(options.limit, '--limit', 1, CLIENT_ENRICH_MAX_LEADS);
      if (limit === null) return;
      const scope: Record<string, any> = { clientId: options.client, serviceIds };
      if (limit !== undefined) scope.limit = limit;
      if (options.overwrite) scope.overwrite = true;
      if (options.onlyEmpty) scope.onlyEmptyField = options.onlyEmpty;
      if (options.searchJob) scope.searchJobId = options.searchJob;
      const c = getClient();

      const res = await runPaidStart<Record<string, any>>({
        yes: options.yes,
        estimateOnly: options.estimateOnly,
        estimate: () => c.post('/tasks/enrich/client', scope),
        read: (r) => (r.data?.estimate && typeof r.data.estimate.credits === 'number' && typeof r.data.estimate.items === 'number' ? r.data.estimate : null),
        readChanged: (r) => {
          const e = detailsEstimate(r);
          return e && typeof e.credits === 'number' && typeof e.items === 'number' ? e : null;
        },
        changedCode: 'ENRICHMENT_RUN_COST_CHANGED',
        credits: (e) => e.credits,
        describe: (e, r) => {
          const d = r.success ? r.data ?? {} : r.details ?? {};
          const lines = [`Estimate for ${d.clientName ?? options.client}: ${e.leads ?? '?'} leads, ${e.items} calls, at most ${e.credits} credits` +
            `${e.ownKeyItems ? ` (${e.ownKeyItems} own-key calls at 0 credits)` : ''}.`];
          for (const s of Array.isArray(e.perService) ? e.perService : []) {
            lines.push(`  ${s.name ?? s.serviceId}: ${s.items ?? '?'} calls${s.ownKey ? ', own key (0 credits)' : ` x ${s.creditsPerItem ?? '?'} credits`}`);
          }
          if (d.capped || d.moreLeads) lines.push(`Read ${d.leadsRead ?? '?'} leads${d.moreLeads ? ' (the client has more)' : ''}; the run is capped by --limit or the 500-call bound.`);
          if (d.owner?.message) lines.push(`Note: ${d.owner.message}`);
          else if (typeof d.owner?.available === 'number') lines.push(`Company owner's credits: ${d.owner.available}.`);
          return lines;
        },
        refuse: (_e, r) => (r.data?.owner?.sufficient === false
          ? `The company owner's credits do not cover this run${typeof r.data.owner.available === 'number' ? ` (${r.data.owner.available} left)` : ''}. ${BUY_CREDITS_MESSAGE}`
          : null),
        question: (e) => `enrich ${e.leads ?? '?'} leads of ${options.client} (${e.items} calls, at most ${e.credits} credits)`,
        start: (e) => c.post('/tasks/enrich/client', { ...scope, confirm: true, expectedItems: e.items, expectedCredits: e.credits }),
      });
      if (res?.success && !jsonOutput()) {
        if (res.data?.billingNotice) console.error(`Note: ${res.data.billingNotice}`);
        if (res.data?.jobId) console.error(`Follow it with: lgp tasks status ${res.data.jobId}  (then lgp tasks updated-fields / failures ${res.data.jobId})`);
      }
    });

  tasks.command('items <jobId>').description('Status of each lead x field item of an AWS batch job').action(async (id) => {
    formatOutput(await getClient().get(`/tasks/${encodeURIComponent(id)}/items`));
  });

  tasks.command('updated-fields <jobId>').description('The lead fields an enrichment job wrote, per lead').action(async (id) => {
    formatOutput(await getClient().get(`/tasks/${encodeURIComponent(id)}/updated-fields`));
  });

  tasks.command('failures <jobId>').description('Why the failed items of a job failed: codes, counts, hints and affected leads').action(async (id) => {
    formatOutput(await getClient().get(`/tasks/${encodeURIComponent(id)}/failures`));
  });
}
