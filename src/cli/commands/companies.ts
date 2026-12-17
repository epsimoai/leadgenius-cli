import { Command } from 'commander';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { resolveClient } from '../client-picker.js';
import { confirmDestructive } from '../secrets.js';
import { intFlag } from '../cmd-helpers.js';

export function registerCompaniesCommands(program: Command) {
  const companies = program.command('companies').description('Territory company commands');

  companies
    .command('list')
    .description('List territory companies')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .option('--sort <field>', 'Sort field')
    .option('-l, --limit <n>', 'Maximum records (default 50, max 500)')
    .option('-t, --next-token <token>', 'Pagination token')
    .action(async (options) => {
      const c = getClient();
      const clientId = await resolveClient(c, options.client);
      if (!clientId) return;
      const params = new URLSearchParams({ client_id: clientId });
      if (options.sort) params.append('sortBy', options.sort);
      if (options.limit) params.append('limit', options.limit);
      if (options.nextToken) params.append('nextToken', options.nextToken);
      formatOutput(await c.get(`/companies?${params}`));
    });

  companies.command('get <id>').description('Get company detail').action(async (id) => {
    formatOutput(await getClient().get(`/companies/${encodeURIComponent(id)}`));
  });

  companies
    .command('leads <id>')
    .description('List company leads')
    .option('-l, --limit <n>', 'Maximum records (default 50, max 500)')
    .option('-t, --next-token <token>', 'Pagination token')
    .action(async (id, options) => {
      const params = new URLSearchParams();
      if (options.limit) params.append('limit', options.limit);
      if (options.nextToken) params.append('nextToken', options.nextToken);
      const query = params.toString();
      formatOutput(await getClient().get(`/companies/${encodeURIComponent(id)}/leads${query ? `?${query}` : ''}`));
    });

  companies.command('content-analysis <id>').description('Re-run content analysis').action(async (id) => {
    formatOutput(await getClient().post(`/companies/${encodeURIComponent(id)}/content-analysis`));
  });

  companies
    .command('aggregate')
    .description('Aggregate leads into TerritoryCompany records')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .option('--company-name <name>', 'Aggregate only this company')
    .option('--force-refresh', 'Delete the existing TerritoryCompany records (of --company-name only, if given) and rebuild them. Asks for confirmation unless --yes', false)
    .option('--max-leads <n>', 'Stop after reading this many leads')
    .option('-y, --yes', 'Confirm --force-refresh without prompting', false)
    .action(async (options) => {
      const c = getClient();
      const clientId = await resolveClient(c, options.client);
      if (!clientId) return;
      if (options.forceRefresh && !await confirmDestructive(`Delete and rebuild the territory companies of client ${clientId}${options.companyName ? ` (${options.companyName} only)` : ''}`, options.yes)) return;
      const body: Record<string, any> = { client_id: clientId };
      if (options.companyName) body.companyName = options.companyName;
      if (options.forceRefresh) body.forceRefresh = true;
      if (options.maxLeads) body.maxLeads = Number(options.maxLeads);
      formatOutput(await c.post('/companies/aggregate', body));
    });

  // lgp 3.3.0: POST /companies/run-pipeline (docs/automation-api/04_Territory_Companies.md). Free.
  companies
    .command('run-pipeline <clientId>')
    .description("Territory Workbench \"Run pipeline\": group the client's newest leads by company and create or update up to 20 territory companies per call (free)")
    .option('--batch-size <n>', 'Newest leads to read, 1 to 500 (server default 200)')
    .addHelpText('after', `
Pipeline schedules are not available through the API (they cannot run on the
server today). Run this command on your own schedule instead.`)
    .action(async (clientId, options) => {
      const batchSize = intFlag(options.batchSize, '--batch-size', 1, 500);
      if (batchSize === null) return;
      const body: Record<string, any> = { client_id: clientId };
      if (batchSize !== undefined) body.batchSize = batchSize;
      const res = await getClient().post('/companies/run-pipeline', body);
      formatOutput(res);
      const d = res.data ?? {};
      if (res.success && !jsonOutput()) {
        console.error(`${d.companiesCreated ?? 0} companies created, ${d.companiesUpdated ?? 0} updated from ${d.totalLeadsProcessed ?? 0} leads.`);
        if (Array.isArray(d.errors) && d.errors.length) console.error(`${d.errors.length} errors: see the errors field (--format json).`);
      }
    });

  const events = companies.command('events').description('Company events');

  events
    .command('list')
    .description('List company events')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .option('-l, --limit <n>', 'Maximum records (default 50, max 500)')
    .option('-t, --next-token <token>', 'Pagination token')
    .action(async (options) => {
      const c = getClient();
      const clientId = await resolveClient(c, options.client);
      if (!clientId) return;
      const params = new URLSearchParams({ client_id: clientId });
      if (options.limit) params.append('limit', options.limit);
      if (options.nextToken) params.append('nextToken', options.nextToken);
      formatOutput(await c.get(`/companies/events?${params}`));
    });

  events
    .command('create')
    .description('Create manual event')
    .requiredOption('--company-id <id>', 'TerritoryCompany ID')
    .requiredOption('--type <type>', 'Event type')
    .option('--title <text>', 'Event title (default: the event type)')
    .option('--description <text>')
    .action(async (options) => {
      const body: Record<string, string> = {
        territoryCompanyId: options.companyId, eventType: options.type, eventTitle: options.title || options.type,
      };
      if (options.description) body.eventDescription = options.description;
      formatOutput(await getClient().post('/companies/events', body));
    });

  events
    .command('generate')
    .description('Auto-generate events from lead activity')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .action(async (options) => {
      const c = getClient();
      const clientId = await resolveClient(c, options.client);
      if (!clientId) return;
      formatOutput(await c.post('/companies/events/generate', { client_id: clientId }));
    });

  events
    .command('radar')
    .description('Radar dashboard summary')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .action(async (options) => {
      const c = getClient();
      const clientId = await resolveClient(c, options.client);
      if (!clientId) return;
      formatOutput(await c.get(`/companies/events/radar?client_id=${encodeURIComponent(clientId)}`));
    });
}
