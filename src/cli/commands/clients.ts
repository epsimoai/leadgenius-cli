import { Command, Option } from 'commander';
import { getClient, formatOutput } from '../index.js';

// Clients: GET/POST /api/automation/clients (lgp 3.2.0; earlier releases used /tables/Client).
// GET needs a read key, POST a read & write key (writes through /tables/Client need an admin key).
// Client names are unique in a company: a taken name answers 409 CLIENT_NAME_TAKEN with
// details.existingClient. Fields: client_id (the id other commands take with -c),
// clientName, companyURL, description. Docs: docs/automation-api/08_Tables.md#clients.
export function registerClientsCommands(program: Command) {
  const clients = program.command('clients').description('Client management');

  clients
    .command('list')
    .description('List the clients of your company, newest first')
    // GET /clients returns every client and reads no query parameters.
    .addOption(new Option('-l, --limit <n>', 'Ignored: every client is returned').hideHelp())
    .addOption(new Option('-t, --next-token <token>', 'Ignored: every client is returned').hideHelp())
    .action(async (options) => {
      if (options.limit !== undefined || options.nextToken !== undefined) {
        console.error('Note: --limit and --next-token are ignored; lgp clients list returns every client.');
      }
      formatOutput(await getClient().get('/clients'));
    });

  clients
    .command('create')
    .description('Create a client (the name must be unique in your company)')
    .requiredOption('-n, --name <name>', 'Client name (at most 200 characters)')
    // Not --url: that is the global base-URL option and commander would take it.
    .option('--company-url <url>', 'Client company URL (companyURL)')
    .option('--description <text>', 'Client description')
    .action(async (options) => {
      const body: Record<string, string> = { clientName: options.name };
      if (options.companyUrl) body.companyURL = options.companyUrl;
      if (options.description) body.description = options.description;
      formatOutput(await getClient().post('/clients', body));
    });
}
