import { Command } from 'commander';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { resolveClient } from '../client-picker.js';
import { confirmDestructive } from '../secrets.js';
import { intFlag } from '../cmd-helpers.js';
import { fail } from '../utils.js';
import { TERRITORY_HINTS } from './territories.js';

/** Most calls in one followed pipeline run (guard against a server that never ends). */
export const PIPELINE_MAX_CALLS = 500;
/** Calls in a row that save no new company before the run stops. */
export const PIPELINE_MAX_STALLS = 3;

export function registerCompaniesCommands(program: Command) {
  const companies = program.command('companies').description('Territory company commands');

  companies
    .command('list')
    .description('List territory companies')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .option('--sort <field>', 'Sort field')
    .option('-l, --limit <n>', 'Maximum records (default 50, max 500)')
    .option('-t, --next-token <token>', 'Pagination token')
    .option('--territory <id>', 'Only the companies of this market territory of the client (lgp territories list): its country and areas')
    .action(async (options) => {
      const c = getClient();
      const clientId = await resolveClient(c, options.client);
      if (!clientId) return;
      const params = new URLSearchParams({ client_id: clientId });
      if (options.sort) params.append('sortBy', options.sort);
      if (options.limit) params.append('limit', options.limit);
      if (options.nextToken) params.append('nextToken', options.nextToken);
      if (options.territory) params.append('territoryId', options.territory);
      formatOutput(await c.get(`/companies?${params}`), TERRITORY_HINTS);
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
  // lgp 3.11.1: the server answers one time-limited chunk per call (`done: false` + `cursor`);
  // the command calls again with the cursor until `done` (LeadGenius src/lib/territory/runPipeline.server.ts).
  companies
    .command('run-pipeline <clientId>')
    .description("Territory Workbench \"Run pipeline\": group all of the client's leads by company and create or update one territory company per company (free). Calls again until the run is done")
    .option('--batch-size <n>', 'Leads read per page, 1 to 500 (server default 200)')
    .option('--cursor <cursor>', 'Continue an earlier run from the cursor of its last answer')
    .option('--no-follow', 'Make one call only and print its cursor when the run is not done')
    .addHelpText('after', `
A call stops after about 20 seconds. When companies are left the server
answers done: false and a cursor; the command sends the cursor back until the
run is done, prints "Saving companies: N of M" after each call and adds up the
counts. It stops with an error after ${PIPELINE_MAX_STALLS} calls in a row that save no new
company, or on a failed call, and prints how many companies were done and the
cursor to continue with (--cursor). A run reads at most the 20,000 most recent
leads of the client.

Pipeline schedules are not available through the API (they cannot run on the
server today). Run this command on your own schedule instead.`)
    .action(async (clientId, options) => {
      const batchSize = intFlag(options.batchSize, '--batch-size', 1, 500);
      if (batchSize === null) return;
      if (options.cursor !== undefined && !String(options.cursor).trim()) {
        fail('--cursor must be the cursor of an earlier answer.');
        return;
      }
      const base: Record<string, any> = { client_id: clientId };
      if (batchSize !== undefined) base.batchSize = batchSize;
      await runPipeline(clientId, base, options.cursor, options.follow !== false);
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

/** Counts of a pipeline run, added up over its calls. */
interface PipelineRun {
  companiesCreated: number;
  companiesUpdated: number;
  totalLeadsProcessed: number;
  totalEventsGenerated: number;
  processingDurationMs: number;
  errors: any[];
  done: boolean;
  cursor: string | null;
  companiesTotal: number | null;
  companiesProcessed: number;
  leadLimitReached: boolean;
  calls: number;
}

const num = (n: number) => n.toLocaleString('en-US');

/** "Saving companies: 40 of 120" (or "Reading leads..." before the server knows the total). */
function progressLine(run: PipelineRun): string {
  if (run.companiesTotal == null) return 'Reading leads...';
  return `Saving companies: ${num(run.companiesProcessed)} of ${num(run.companiesTotal)}`;
}

/** "40 of 120 companies done (12 created, 28 updated) in 3 calls". */
function doneLine(run: PipelineRun): string {
  const total = run.companiesTotal == null ? '' : ` of ${num(run.companiesTotal)}`;
  return `${num(run.companiesProcessed)}${total} companies done (${num(run.companiesCreated)} created, ` +
    `${num(run.companiesUpdated)} updated) in ${num(run.calls)} call${run.calls === 1 ? '' : 's'}`;
}

function continueHint(clientId: string, cursor: string | null): string | undefined {
  return cursor ? `To continue this run: lgp companies run-pipeline ${clientId} --cursor ${cursor}` : undefined;
}

/** Summary lines after a successful answer (text output only). */
function printSummary(d: Record<string, any>, calls: number) {
  const inCalls = calls > 1 ? ` in ${num(calls)} calls` : '';
  console.error(`${num(d.companiesCreated ?? 0)} companies created, ${num(d.companiesUpdated ?? 0)} updated from ${num(d.totalLeadsProcessed ?? 0)} leads${inCalls}.`);
  if (Array.isArray(d.errors) && d.errors.length) console.error(`${num(d.errors.length)} errors: see the errors field (--format json).`);
  if (d.leadLimitReached === true) {
    console.error(`Safety limit reached: only the ${num(d.totalLeadsProcessed ?? 0)} most recent leads of this client were analyzed.`);
  }
}

/**
 * POST /companies/run-pipeline until the answer is done. An answer without `done`
 * (servers before the chunked pipeline) is a complete run. With follow off, one call.
 */
async function runPipeline(clientId: string, base: Record<string, any>, startCursor: string | undefined, follow: boolean) {
  const c = getClient();
  const json = jsonOutput();

  if (!follow) {
    const res = await c.post('/companies/run-pipeline', startCursor ? { ...base, cursor: startCursor } : base);
    formatOutput(res);
    if (!res.success) {
      if (res.code === 'INVALID_CURSOR') console.error('The cursor was refused: start a new run without --cursor.');
      return;
    }
    const d = res.data ?? {};
    if (json) return;
    printSummary(d, 1);
    if (d.done === false) {
      const run = { companiesProcessed: typeof d.companiesProcessed === 'number' ? d.companiesProcessed : 0, companiesTotal: typeof d.companiesTotal === 'number' ? d.companiesTotal : null } as PipelineRun;
      console.error(`Not done: ${progressLine(run)}.`);
      const hint = continueHint(clientId, typeof d.cursor === 'string' && d.cursor ? d.cursor : null);
      if (hint) console.error(hint);
    }
    return;
  }

  const run: PipelineRun = {
    companiesCreated: 0, companiesUpdated: 0, totalLeadsProcessed: 0, totalEventsGenerated: 0,
    processingDurationMs: 0, errors: [], done: false, cursor: startCursor ?? null,
    companiesTotal: null, companiesProcessed: 0, leadLimitReached: false, calls: 0,
  };
  let stalls = 0;
  let lastRes: Record<string, any> | null = null;

  /** Stop the run with an error: the counts so far and the cursor to continue with. */
  const stop = (message: string, code: string, extra?: string) => {
    const text = `${message} ${doneLine(run)}.${extra ? ` ${extra}` : ''}`;
    if (json) {
      process.exitCode = 1;
      console.log(JSON.stringify({ success: false, error: text, code, data: run }, null, 2));
    } else {
      fail(text, continueHint(clientId, run.cursor));
    }
  };

  while (!run.done) {
    if (run.calls >= PIPELINE_MAX_CALLS) {
      stop(`The run stopped after ${num(PIPELINE_MAX_CALLS)} calls without finishing.`, 'PIPELINE_TOO_MANY_CALLS');
      return;
    }
    run.calls++;
    const res = await c.post('/companies/run-pipeline', run.cursor ? { ...base, cursor: run.cursor } : base);
    if (!res.success) {
      if (json) {
        formatOutput({ ...res, run });
      } else {
        formatOutput(res);
        if (res.code === 'INVALID_CURSOR') console.error('The cursor was refused: start a new run without --cursor.');
        console.error(`Stopped: ${doneLine(run)}.`);
        const hint = res.code === 'INVALID_CURSOR' ? undefined : continueHint(clientId, run.cursor);
        if (hint) console.error(hint);
      }
      return;
    }
    lastRes = res;
    const d = res.data ?? {};
    const before = run.companiesProcessed;
    run.companiesCreated += Number(d.companiesCreated) || 0;
    run.companiesUpdated += Number(d.companiesUpdated) || 0;
    run.totalEventsGenerated += Number(d.totalEventsGenerated) || 0;
    run.processingDurationMs += Number(d.processingDurationMs) || 0;
    if (Array.isArray(d.errors)) run.errors.push(...d.errors);
    if (typeof d.totalLeadsProcessed === 'number') run.totalLeadsProcessed = d.totalLeadsProcessed;
    if (typeof d.companiesTotal === 'number') run.companiesTotal = d.companiesTotal;
    if (typeof d.companiesProcessed === 'number') run.companiesProcessed = d.companiesProcessed;
    run.leadLimitReached = run.leadLimitReached || d.leadLimitReached === true;
    // A missing `done` (older servers) is a complete run.
    run.done = d.done !== false;
    if (run.done) break;

    if (!json) console.error(progressLine(run));
    if (typeof d.cursor !== 'string' || !d.cursor) {
      stop('The server answered done: false without a cursor.', 'PIPELINE_NO_CURSOR', 'Run the pipeline again.');
      return;
    }
    run.cursor = d.cursor;
    stalls = run.companiesProcessed > before ? 0 : stalls + 1;
    if (stalls >= PIPELINE_MAX_STALLS) {
      stop(`The run is not making progress: ${PIPELINE_MAX_STALLS} calls in a row saved no new company.`, 'PIPELINE_STALLED', 'Try again in a few minutes.');
      return;
    }
  }

  if (run.calls === 1 && lastRes) {
    // One call: the server's answer as is.
    formatOutput(lastRes);
    if (!json) printSummary(lastRes.data ?? {}, 1);
    return;
  }
  run.cursor = null;
  const out = { success: true, data: run, ...(lastRes?.requestId ? { requestId: lastRes.requestId } : {}) };
  formatOutput(out);
  if (!json) printSummary(run, run.calls);
}
