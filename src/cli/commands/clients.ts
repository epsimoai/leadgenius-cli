import { Command } from 'commander';
import { getClient, formatOutput } from '../index.js';

// Clients are records of the Client table: GET/POST /api/automation/tables/Client.
// Fields: client_id (the id other commands take with -c), clientName, companyURL, description.
export function registerClientsCommands(program: Command) {
  const clients = program.command('clients').description('Client management');

  clients
    .command('list')
    .description('List all clients')
    .option('-l, --limit <n>', 'Maximum records', '100')
    .option('-t, --next-token <token>', 'Pagination token')
    .action(async (options) => {
      const params = new URLSearchParams({ limit: options.limit });
      if (options.nextToken) params.append('nextToken', options.nextToken);
      formatOutput(await getClient().get(`/tables/Client?${params}`));
    });

  clients
    .command('create')
    .description('Create a new client')
    .requiredOption('-n, --name <name>', 'Client name')
    // Not --url: that is the global base-URL option and commander would take it.
    .option('--company-url <url>', 'Client company URL (companyURL)')
    .option('--description <text>', 'Client description')
    .action(async (options) => {
      const body: Record<string, string> = { clientName: options.name };
      if (options.companyUrl) body.companyURL = options.companyUrl;
      if (options.description) body.description = options.description;
      formatOutput(await getClient().post('/tables/Client', body));
    });
}
