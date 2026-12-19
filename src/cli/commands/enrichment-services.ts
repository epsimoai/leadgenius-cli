import { Command } from 'commander';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { confirmDestructive } from '../secrets.js';
import { fail, renderTable } from '../utils.js';
import { intFlag, readJsonObjectFile, seg } from '../cmd-helpers.js';

// Enrichment services of your company: the Epsimo AI catalog and own-key provider
// services, plus the metadata of the connections saved in the app.
// Docs: docs/automation-api/17_Enrichment_Services.md in the LeadGenius repo.
// - GET  /enrichment-services/catalog            read
// - POST /enrichment-services/catalog            full access (admin) key
// - GET  /enrichment-credentials                 read, creator owner or admin
// - POST|PUT|DELETE /enrichment-services/provider[/{id}]  full access key, creator owner or admin
// Provider keys are saved and tested in the app only (Settings > Enrichment
// Workbench > Connections), never through lgp.

const PRESETS = ['hunter', 'dropcontact', 'apollo', 'fullenrich', 'lusha', 'custom'];
const OPERATIONS_HELP = `
Providers and operations (--preset, --operation; default: the first one):
  hunter       email-finder, email-verifier, domain-search
  dropcontact  enrich-contact
  apollo       people-match, organization-enrich
  fullenrich   enrich-contact
  lusha        person-enrich
  custom       a custom HTTPS API (--config-file); its host must be the connection's host
--credential is a connection id from lgp enrichment-services credentials; its
provider must match --preset. Provider services cost 0 LeadGenius credits per
call: the provider bills your own plan.`;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,100}$/;

export function registerEnrichmentServicesCommands(program: Command) {
  const services = program
    .command('enrichment-services')
    .description('Enrichment services: Epsimo AI catalog, own-key provider services, saved connections (metadata)');

  services
    .command('credentials')
    .description('The connections (provider API keys) saved in the app: id, provider, label, last test status. Never a key (owner or admin)')
    .action(async () => {
      const res = await getClient().get('/enrichment-credentials');
      if (!res.success || jsonOutput()) { formatOutput(res); return; }
      const rows: any[] = Array.isArray(res.data?.credentials) ? res.data.credentials : [];
      if (rows.length === 0) {
        console.error('No connection is saved. Save provider keys in the app: Settings > Enrichment Workbench > Connections.');
        return;
      }
      renderTable(['Id', 'Provider', 'Label', 'Status', 'Created'], rows.map((r) => [r.id, r.providerLabel ?? r.provider, r.label ?? '', r.status ?? '', r.createdAt ?? '']));
    });

  const catalog = services.command('catalog').description('Preconfigured Epsimo AI services (no key of yours needed)');

  catalog
    .command('list')
    .description('Catalog entries with their credits and required inputs, and your company\'s enrichment runtime (free)')
    .action(async () => {
      const res = await getClient().get('/enrichment-services/catalog');
      if (!res.success || jsonOutput()) { formatOutput(res); return; }
      const entries: any[] = Array.isArray(res.data?.entries) ? res.data.entries : [];
      renderTable(['Entry id', 'Name', 'Category', 'Credits', 'Cached', 'Inputs', 'Needs'], entries.map((e) => [
        e.entryId, e.name ?? '', e.category ?? '', e.credits ?? '', e.cachedCredits ?? '',
        Array.isArray(e.requiredInputs) ? e.requiredInputs.join(', ') : '',
        [e.needsQuestion ? '--question' : '', e.needsQueryTemplate ? '--query-template' : ''].filter(Boolean).join(' '),
      ]));
      const runtime = res.data?.runtime;
      console.error(`Enrichment runtime: ${runtime ?? '?'}${runtime && runtime !== 'aws' ? ' (catalog services install and run on the aws runtime only)' : ''}.`);
      console.error('Each call costs the entry\'s credits (cachedCredits for a cached answer) when it writes data to a lead, charged once to the company owner\'s Epsimo AI credits. There is no extra charge per lead, and a call with no data costs nothing.');
    });

  catalog
    .command('install <entryId>')
    .description('Add the company-wide service of one catalog entry (free to add; each enrichment call is billed). Full access key')
    .option('--name <name>', 'Service name (default: the entry name)')
    .option('--question <text>', 'The question, for entries that need one')
    .option('--query-template <text>', 'The query template, for entries that need one (at most 200 characters)')
    .option('--idempotency-key <key>', '8 to 100 letters, digits or . _ : -  A repeat with the same key returns the service already created')
    .action(async (entryId, options) => {
      if (options.queryTemplate !== undefined && options.queryTemplate.trim().length > 200) { fail('--query-template is longer than 200 characters.'); return; }
      if (options.idempotencyKey !== undefined && !IDEMPOTENCY_KEY.test(options.idempotencyKey)) {
        fail('--idempotency-key must be 8 to 100 letters, digits or . _ : -');
        return;
      }
      const body: Record<string, any> = { entryId };
      if (options.name !== undefined) body.name = options.name;
      if (options.question !== undefined) body.question = options.question;
      if (options.queryTemplate !== undefined) body.queryTemplate = options.queryTemplate;
      const res = await getClient().post('/enrichment-services/catalog', body,
        options.idempotencyKey ? { extraHeaders: { 'Idempotency-Key': options.idempotencyKey } } : undefined);
      formatOutput(res);
      const id = res.data?.service?.id;
      if (res.success && id && !jsonOutput()) {
        console.error(`${res.data?.existing ? 'Already installed with this idempotency key' : 'Installed'}: ${id}. Use it with lgp tasks enrich-client --services ${id} or lgp tasks enrich --service-id ${id}`);
      }
    });

  const provider = services
    .command('provider')
    .description('Own-key provider services (Hunter, Dropcontact, Apollo, FullEnrich, Lusha, custom API). Full access key, owner or admin')
    .addHelpText('after', OPERATIONS_HELP);

  provider
    .command('create')
    .description('Add a company-wide provider service that uses a connection saved in the app')
    .requiredOption('--preset <provider>', PRESETS.join(', '))
    .requiredOption('--credential <id>', 'Connection id (lgp enrichment-services credentials)')
    .option('--operation <id>', 'Provider operation (default: the first one)')
    .option('--name <name>', 'Service name, 1 to 120 characters (default: provider and operation)')
    .option('--description <text>', 'Description, at most 500 characters')
    .option('--mapping-file <path>', 'JSON file: { "<JSON path of the answer>": "<lead field>" } (default: the operation\'s mapping)')
    .option('--config-file <path>', 'JSON file: the custom API definition (custom only)')
    .option('--timeout <seconds>', 'Request timeout, 1 to 30 seconds (default 30)')
    .option('--rate-limit <n>', 'Calls per minute, 1 to 300 (custom only)')
    .addHelpText('after', OPERATIONS_HELP)
    .action(async (options) => {
      if (!PRESETS.includes(options.preset)) { fail(`--preset must be one of ${PRESETS.join(', ')}.`); return; }
      const body = providerBody(options);
      if (!body) return;
      const res = await getClient().post('/enrichment-services/provider', { providerPreset: options.preset, credentialId: options.credential, ...body });
      formatOutput(res);
      const id = res.data?.service?.id;
      if (res.success && id && !jsonOutput()) console.error(`Added ${id} (0 LeadGenius credits per call). Run it with lgp tasks enrich-client --services ${id}`);
    });

  provider
    .command('update <id>')
    .description('Change a provider service (the provider itself never changes)')
    .option('--credential <id>', 'Another connection of the same provider')
    .option('--operation <id>', 'Provider operation')
    .option('--name <name>', 'Service name, 1 to 120 characters')
    .option('--description <text>', 'Description, at most 500 characters')
    .option('--mapping-file <path>', 'JSON file: { "<JSON path of the answer>": "<lead field>" }')
    .option('--config-file <path>', 'JSON file: the custom API definition (custom only)')
    .option('--timeout <seconds>', 'Request timeout, 1 to 30 seconds')
    .option('--rate-limit <n>', 'Calls per minute, 1 to 300 (custom only)')
    .option('--active <true|false>', 'Turn the service on or off')
    .addHelpText('after', OPERATIONS_HELP)
    .action(async (id, options) => {
      const body = providerBody(options);
      if (!body) return;
      if (options.credential !== undefined) body.credentialId = options.credential;
      if (options.active !== undefined) {
        if (options.active !== 'true' && options.active !== 'false') { fail('--active must be true or false.'); return; }
        body.isActive = options.active === 'true';
      }
      if (Object.keys(body).length === 0) { fail('Nothing to change: give at least one option.', 'See lgp enrichment-services provider update --help'); return; }
      formatOutput(await getClient().put(`/enrichment-services/provider/${seg(id)}`, body));
    });

  provider
    .command('delete <id>')
    .description('Delete a provider service. The connection (saved key) stays. Asks for confirmation unless --yes')
    .option('-y, --yes', 'Do not ask for confirmation', false)
    .action(async (id, options) => {
      if (!(await confirmDestructive(`Delete provider service ${id} for the whole company (the saved key stays)`, options.yes))) return;
      formatOutput(await getClient().delete(`/enrichment-services/provider/${seg(id)}`));
    });
}

/** Body fields shared by provider create and update. Null (after an error) when an option is invalid. */
function providerBody(options: Record<string, any>): Record<string, any> | null {
  const body: Record<string, any> = {};
  if (options.operation !== undefined) body.providerOperation = options.operation;
  if (options.name !== undefined) body.name = options.name;
  if (options.description !== undefined) body.description = options.description;
  if (options.mappingFile !== undefined) {
    const mapping = readJsonObjectFile(options.mappingFile, '--mapping-file');
    if (!mapping) return null;
    body.outputFieldMapping = mapping;
  }
  if (options.configFile !== undefined) {
    const config = readJsonObjectFile(options.configFile, '--config-file');
    if (!config) return null;
    body.providerConfig = config;
  }
  const timeout = intFlag(options.timeout, '--timeout', 1, 30);
  if (timeout === null) return null;
  if (timeout !== undefined) body.timeout = timeout;
  const rate = intFlag(options.rateLimit, '--rate-limit', 1, 300);
  if (rate === null) return null;
  if (rate !== undefined) body.rateLimitPerMinute = rate;
  return body;
}
