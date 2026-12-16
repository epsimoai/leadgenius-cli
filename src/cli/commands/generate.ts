import { Command } from 'commander';
import { getClient, formatOutput } from '../index.js';
import { confirmDestructive, resolveCredential } from '../secrets.js';
import { resolveClient } from '../client-picker.js';
import { loadSession } from '../session.js';
import { fail } from '../utils.js';

// Lead generation routes: /api/automation/lead-generation, /lead-generation/history,
// /lead-generation/[runId], /lead-generation/schedules and /lead-generation/schedules/[scheduleId].

/** EpsimoAI token for billing (1 credit per saved lead): LGP_EPSIMO_TOKEN, then the saved session. */
function epsimoTokenIfAny(): string | undefined {
  return resolveCredential(undefined, process.env.LGP_EPSIMO_TOKEN, loadSession().epsimoToken).value;
}

function parseIntOption(value: string | undefined, flag: string): number | undefined | null {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) { fail(`${flag} must be a positive integer.`); return null; }
  return n;
}

export function registerGenerateCommands(program: Command) {
  const generate = program.command('generate').description('Lead generation commands');

  generate
    .command('from-icp')
    .description('Generate leads from an ICP (POST /lead-generation). Needs an EpsimoAI token: 1 credit per saved lead')
    .requiredOption('--icp <id>', 'ICP ID')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .option('--max-leads <n>', 'Maximum leads (default: the ICP\'s maxLeads, 100 if unset)')
    .option('--provider <name>', 'Not supported with --icp: the ICP sets the provider. Use `generate direct`')
    .action(async (options) => {
      if (options.provider) {
        fail('--provider cannot be combined with --icp: the ICP sets the provider.', 'Use `lgp generate direct --provider <name> --config <json>` for a direct provider run.');
        return;
      }
      const maxLeads = parseIntOption(options.maxLeads, '--max-leads');
      if (maxLeads === null) return;
      const c = getClient({ epsimoToken: epsimoTokenIfAny() });
      const clientId = await resolveClient(c, options.client);
      if (!clientId) return;
      const body: Record<string, any> = { icpId: options.icp, clientId };
      if (maxLeads !== undefined) body.maxLeads = maxLeads;
      formatOutput(await c.post('/lead-generation', body));
    });

  generate
    .command('direct')
    .description('Direct provider generation (POST /lead-generation with provider + providerConfig)')
    .requiredOption('--provider <name>', 'Provider name')
    .requiredOption('--config <json>', 'Provider config JSON (sent as providerConfig)')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .action(async (options) => {
      let providerConfig: any;
      try { providerConfig = JSON.parse(options.config); } catch { fail('Invalid JSON for --config.'); return; }
      const c = getClient({ epsimoToken: epsimoTokenIfAny() });
      const clientId = await resolveClient(c, options.client);
      if (!clientId) return;
      formatOutput(await c.post('/lead-generation', { provider: options.provider, providerConfig, clientId }));
    });

  generate.command('status <runId>').description('Check generation run status').action(async (runId) => {
    formatOutput(await getClient().get(`/lead-generation/${encodeURIComponent(runId)}`));
  });

  generate
    .command('history')
    .description('List past runs')
    .option('-c, --client <id>', 'Client ID')
    .option('--icp <id>', 'ICP ID')
    .option('-s, --status <status>')
    .option('-l, --limit <n>', 'Maximum records (default 20, max 100)')
    .option('-t, --next-token <token>', 'Pagination token')
    .action(async (options) => {
      const params = new URLSearchParams();
      if (options.client) params.append('clientId', options.client);
      if (options.icp) params.append('icpId', options.icp);
      if (options.status) params.append('status', options.status);
      if (options.limit) params.append('limit', options.limit);
      if (options.nextToken) params.append('nextToken', options.nextToken);
      formatOutput(await getClient().get(`/lead-generation/history?${params}`));
    });

  const schedule = generate.command('schedule').description('Generation schedules');

  schedule
    .command('create')
    .description('Create schedule')
    .requiredOption('--icp <id>', 'ICP ID')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .requiredOption('--frequency <f>', 'Frequency: daily|weekly|biweekly|monthly (08:00 UTC) or a 5-field UTC cron expression, at most hourly')
    .option('--max-leads <n>', 'Maximum leads per run (default 100)')
    .action(async (options) => {
      const maxLeads = parseIntOption(options.maxLeads, '--max-leads');
      if (maxLeads === null) return;
      const c = getClient();
      const clientId = await resolveClient(c, options.client);
      if (!clientId) return;
      const body: Record<string, any> = { icpId: options.icp, clientId, frequency: options.frequency };
      if (maxLeads !== undefined) body.maxLeadsPerRun = maxLeads;
      formatOutput(await c.post('/lead-generation/schedules', body));
    });

  schedule.command('list').description('List all schedules').action(async () => {
    formatOutput(await getClient().get('/lead-generation/schedules'));
  });

  schedule.command('pause <scheduleId>').description('Pause a schedule').action(async (id) => {
    formatOutput(await getClient().patch(`/lead-generation/schedules/${encodeURIComponent(id)}`, { enabled: false }));
  });

  schedule.command('resume <scheduleId>').description('Resume a schedule').action(async (id) => {
    formatOutput(await getClient().patch(`/lead-generation/schedules/${encodeURIComponent(id)}`, { enabled: true }));
  });

  schedule.command('delete <scheduleId>').description('Delete a schedule (asks for confirmation unless --yes)').option('-y, --yes', 'Confirm the delete without prompting', false).action(async (id, options) => {
    if (!await confirmDestructive(`Delete generation schedule ${id}`, options.yes)) return;
    formatOutput(await getClient().delete(`/lead-generation/schedules/${encodeURIComponent(id)}`));
  });
}
