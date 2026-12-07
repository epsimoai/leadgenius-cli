import { Command } from 'commander';
import { getClient, formatOutput } from '../index.js';
import { resolveClient } from '../client-picker.js';
import { notAvailable, fail } from '../utils.js';

export function registerAccountAnalysisCommands(program: Command) {
  const aa = program.command('account-analysis').description('Account analysis commands');

  aa
    .command('list')
    .description('List company groups')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .option('--sort <field>', 'Sort field (sort_by), default count')
    .option('--order <dir>', 'asc|desc (default desc)')
    .option('-l, --limit <n>', 'Maximum groups')
    .option('--min-leads <n>', 'Minimum leads filter')
    .action(async (options) => {
      const c = getClient();
      const clientId = await resolveClient(c, options.client);
      if (!clientId) return;
      const params = new URLSearchParams({ client_id: clientId });
      if (options.sort) params.append('sort_by', options.sort);
      if (options.order) params.append('order', options.order);
      if (options.limit) params.append('limit', options.limit);
      if (options.minLeads) params.append('min_leads', options.minLeads);
      formatOutput(await c.get(`/account-analysis/companies?${params}`));
    });

  aa
    .command('analyze')
    .description('Detailed metrics')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .option('--company <name>', 'Company name filter')
    .action(async (options) => {
      const c = getClient();
      const clientId = await resolveClient(c, options.client);
      if (!clientId) return;
      const params = new URLSearchParams({ client_id: clientId });
      if (options.company) params.append('company', options.company);
      formatOutput(await c.get(`/account-analysis/analyze?${params}`));
    });

  aa
    .command('export')
    .description('Export to CSV/JSON (the format comes from the global --format csv|json, default json)')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .option('--output <path>', 'Output file path')
    .action(async (options) => {
      // --format is a global option, so commander hands it to the program, not to this command.
      const format = process.argv.includes('--format') ? String(program.opts().format) : 'json';
      if (format !== 'csv' && format !== 'json') { fail('--format must be csv or json.'); return; }
      const c = getClient();
      const clientId = await resolveClient(c, options.client);
      if (!clientId) return;
      const params = new URLSearchParams({ client_id: clientId, format });
      const response = await c.get(`/account-analysis/export?${params}`);
      if (options.output && response.success && response.data) {
        const { writeFileSync } = await import('fs');
        writeFileSync(options.output, typeof response.data === 'string' ? response.data : JSON.stringify(response.data, null, 2));
        console.log(`Exported to ${options.output}`);
      } else if (response.success && typeof response.data === 'string') {
        process.stdout.write(response.data);
      } else {
        formatOutput(response);
      }
    });

  aa
    .command('cache-clear')
    .description('Not available: the API has no account-analysis cache route')
    .option('-c, --client <id>', 'Client ID')
    .action(() => {
      notAvailable('The LeadGenius API has no account-analysis cache-clear route.');
    });
}
