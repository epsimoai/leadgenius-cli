import { Command } from 'commander';
import { getClient, formatOutput } from '../index.js';
import { fail } from '../utils.js';
import { explainError } from '../error-hints.js';
import { intFlag, list } from '../cmd-helpers.js';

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
