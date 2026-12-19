import { Command } from 'commander';
import { randomUUID } from 'crypto';
import { writeFileSync } from 'fs';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { confirmDestructive } from '../secrets.js';
import { fail } from '../utils.js';
import { PAID_NOTICE, list, query, readJsonObjectFile, seg, sleep } from '../cmd-helpers.js';
import { registerRunCrmSyncCommands } from './crm-sync.js';

// Workbench (saved workflows and their runs): /api/automation/workbench/*.
// Server: src/lib/automation/workbenchRoutes.server.ts in the LeadGenius repo, which wraps
// the web-app handlers. Docs: docs/automation-api/19_Workbench.md.
// A key acts as its creator, with that person's current role and client access.

const WORKBENCH_HELP = `
Workflows are the saved Workbench definitions of the app. Starting a run uses
Epsimo AI credits of the company owner, like Start in the app: lead search costs
1 LeadGenius credit per 10 saved leads (at least 1), catalog enrichment each
service's own price for every lead it writes data to (for example 4 credits for
Company qualification, with no extra charge per lead), and AI steps (SDR,
copywriting) are billed per Epsimo AI thread.
Nothing is charged when the start is accepted; each step bills as it runs.
Use a read-only key to explore.`;

const RUN_STATUSES = ['queued', 'running', 'paused', 'awaiting_approval', 'completed', 'failed', 'cancelled'];
/** Statuses after which `runs get --watch` stops: final, or waiting for a person. */
const WATCH_STOP = new Set(['completed', 'failed', 'cancelled', 'paused', 'awaiting_approval']);
const STEPS = ['icp', 'generation', 'enrichment', 'copywriting', 'sdr', 'outbound', 'crm'];

function enabledSteps(definition: any): string {
  const steps = Array.isArray(definition?.steps) ? definition.steps : [];
  const on = steps.filter((s: any) => s?.enabled).map((s: any) => s.step + (s.step === 'generation' && s.targetCount ? ` (${s.targetCount} leads)` : ''));
  return on.length ? on.join(', ') : 'none';
}

export function registerWorkbenchCommands(program: Command) {
  const workbench = program
    .command('workbench')
    .description('Workbench: saved workflows and their runs (lgp 3.2.0)')
    .addHelpText('after', WORKBENCH_HELP);

  // ---- Definitions -------------------------------------------------------

  const definitions = workbench.command('definitions').description('Saved workflows (Workbench definitions)');

  definitions
    .command('list')
    .description('List workflows, 50 per page, most recently updated first')
    .option('-c, --client <id>', 'Only this client\'s workflows')
    .option('--cursor <cursor>', 'The cursor of the previous page')
    .action(async (options) => {
      formatOutput(await getClient().get(`/workbench/definitions${query({ clientId: options.client, cursor: options.cursor })}`));
    });

  definitions
    .command('get <id>')
    .description('Get one workflow')
    .action(async (id) => {
      formatOutput(await getClient().get(`/workbench/definitions/${seg(id)}`));
    });

  definitions
    .command('create')
    .description('Create a workflow from a JSON file (see docs/automation-api/19_Workbench.md for the body)')
    .requiredOption('--file <path>', 'JSON file with the workflow body (name, clientId or clientMode/clientName, billingProjectId, steps, ...)')
    .addHelpText('after', `
The body needs a formSessionId (16 to 64 letters, digits or hyphens): a retried
create with the same value returns the same workflow. When the file has none, lgp
generates one and prints it; add it to the file before retrying.
Get the ids to use (clients, connected projects, ICPs, services) with \`lgp workbench options\`.`)
    .action(async (options) => {
      const body = readJsonObjectFile(options.file);
      if (!body) return;
      if (typeof body.formSessionId !== 'string' || !body.formSessionId.trim()) {
        body.formSessionId = randomUUID();
        console.error(`Using formSessionId ${body.formSessionId}. Add it to ${options.file} so a retry returns the same workflow.`);
      }
      formatOutput(await getClient().post('/workbench/definitions', body));
    });

  definitions
    .command('update <id>')
    .description('Replace a workflow with the body of a JSON file (send the whole workflow)')
    .requiredOption('--file <path>', 'JSON file with the whole workflow body')
    .addHelpText('after', `
The update is conditional on updatedAt. When the file has no updatedAt, lgp reads
the workflow first and sends its current updatedAt. 409 DEFINITION_CHANGED means
someone saved it after that read: read it again and retry.`)
    .action(async (id, options) => {
      const body = readJsonObjectFile(options.file);
      if (!body) return;
      const c = getClient();
      if (!body.updatedAt) {
        const current = await c.get(`/workbench/definitions/${seg(id)}`);
        if (!current.success) { formatOutput(current); return; }
        const updatedAt = current.data?.definition?.updatedAt;
        if (!updatedAt) { fail(`The workflow ${id} has no updatedAt; add one to ${options.file}.`); return; }
        body.updatedAt = updatedAt;
      }
      formatOutput(await c.put(`/workbench/definitions/${seg(id)}`, body));
    });

  definitions
    .command('delete <id>')
    .description('Delete a workflow (its client, leads and past runs are kept)')
    .option('-y, --yes', 'Do not ask for confirmation', false)
    .action(async (id, options) => {
      if (!(await confirmDestructive(`Delete workflow ${id}`, options.yes))) return;
      formatOutput(await getClient().delete(`/workbench/definitions/${seg(id)}`));
    });

  workbench
    .command('options')
    .description('What a workflow can use: clients, connected projects and, for a client, ICPs, enrichment services, copywriting settings and Woodpecker campaigns (ids and names only)')
    .option('-c, --client <id>', 'Also list this client\'s ICPs, services, copywriting settings and campaigns')
    .option('--client-mode <mode>', '"create": company-wide options for a workflow with a new client')
    .action(async (options) => {
      formatOutput(await getClient().get(`/workbench/options${query({ clientId: options.client, clientMode: options.clientMode })}`));
    });

  // ---- Runs ---------------------------------------------------------------

  const runs = workbench.command('runs').description('Workflow runs').addHelpText('after', WORKBENCH_HELP);

  runs
    .command('list')
    .description('Run history, 20 per page, most recently started first')
    .option('-c, --client <id>', 'Only this client\'s runs')
    .option('-s, --status <status>', `One status: ${RUN_STATUSES.join(', ')}`)
    .option('-d, --definition <id>', 'Only this workflow\'s runs')
    .option('--cursor <cursor>', 'The cursor of the previous page')
    .action(async (options) => {
      formatOutput(await getClient().get(`/workbench/runs${query({
        clientId: options.client, status: options.status, definitionId: options.definition, cursor: options.cursor,
      })}`));
    });

  runs
    .command('start <definitionId>')
    .description('Start a run of a saved workflow. Uses Epsimo AI credits of the company owner; asks first unless --yes')
    .option('-y, --yes', 'Do not ask for confirmation', false)
    .addHelpText('after', WORKBENCH_HELP)
    .action(async (definitionId, options) => {
      const c = getClient();
      if (!options.yes) {
        // No estimate route exists for a Workbench run: show the workflow and the balance.
        const def = await c.get(`/workbench/definitions/${seg(definitionId)}`);
        if (!def.success) { formatOutput(def); return; }
        const credits = await c.get('/credits');
        const d = def.data?.definition ?? {};
        console.error(`Workflow: ${d.name ?? definitionId} (client ${d.client_id ?? '?'})`);
        console.error(`Steps on: ${enabledSteps(d)}`);
        if (credits.success) {
          const left = credits.data?.remaining;
          console.error(`Company owner's credits left: ${left ?? 'unknown'}${credits.data?.unavailable ? ' (last known value; Epsimo AI did not answer)' : ''}`);
        }
        console.error('Cost: each step bills as it runs (lead search 1 credit per 10 saved leads, catalog enrichment each service\'s own price for every lead it writes data to, with no extra charge per lead, AI steps per Epsimo AI thread).');
      }
      if (!(await confirmDestructive(`${PAID_NOTICE}: start a run of workflow ${definitionId}`, options.yes))) return;
      const res = await c.post('/workbench/runs', { definitionId });
      formatOutput(res);
      const runId = res.data?.run?.id;
      if (res.success && runId && !jsonOutput()) console.error(`Follow it with: lgp workbench runs get ${runId} --watch`);
    });

  runs
    .command('get <runId>')
    .description('Everything the run page shows: run, step states, feed, leads and a changes cursor')
    .option('-w, --watch', 'Poll for changes until the run completes, fails, is cancelled, pauses or waits for approval', false)
    .option('--interval <seconds>', 'Seconds between polls with --watch', '5')
    .action(async (runId, options) => {
      const c = getClient();
      const snapshot = await c.get(`/workbench/runs/${seg(runId)}`);
      if (!options.watch || !snapshot.success) { formatOutput(snapshot); return; }
      const interval = Number(options.interval);
      if (!Number.isFinite(interval) || interval <= 0) { fail('--interval must be a positive number of seconds.'); return; }
      await watchRun(c, runId, snapshot, interval * 1000);
    });

  runs
    .command('leads <runId>')
    .description('The run\'s leads as grid rows')
    .action(async (runId) => {
      formatOutput(await getClient().get(`/workbench/runs/${seg(runId)}/leads`));
    });

  runs
    .command('changes <runId>')
    .description('What changed since a cursor: new events, step states, updated leads and the run header')
    .option('--cursor <cursor>', 'Cursor from `runs get` or the previous `changes` (default: from the start)')
    .action(async (runId, options) => {
      formatOutput(await getClient().get(`/workbench/runs/${seg(runId)}/changes${query({ cursor: options.cursor })}`));
    });

  // Run control: the server's six actions (POST /workbench/runs/{runId}/control).
  const control = async (runId: string, action: string, step?: string) => {
    formatOutput(await getClient().post(`/workbench/runs/${seg(runId)}/control`, step ? { action, step } : { action }));
  };

  runs
    .command('pause <runId>')
    .description('Pause a run: no new work starts, and it pauses once the calls in progress end (resume continues it)')
    .action(async (runId) => control(runId, 'pause'));

  runs
    .command('resume <runId>')
    .description('Resume a paused run. Checks credits like a start and continues billed steps')
    .action(async (runId) => control(runId, 'resume'));

  runs
    .command('cancel <runId>')
    .description('Stop a run for good (use pause to stop it for a while)')
    .option('-y, --yes', 'Do not ask for confirmation', false)
    .action(async (runId, options) => {
      if (!(await confirmDestructive(`Cancel run ${runId} for good`, options.yes))) return;
      await control(runId, 'cancel');
    });

  runs
    .command('retry <runId>')
    .description('Run a failed step again. Checks credits like a start and continues billed steps')
    .requiredOption('--step <step>', `The step to run again: ${STEPS.join(', ')}`)
    .action(async (runId, options) => {
      if (!STEPS.includes(options.step)) { fail(`--step must be one of ${STEPS.join(', ')}.`); return; }
      await control(runId, 'retry', options.step);
    });

  runs
    .command('approve <runId>')
    .description('Approve a run waiting for approval: its qualified leads are pushed to the Woodpecker campaign')
    .option('-y, --yes', 'Do not ask for confirmation', false)
    .action(async (runId, options) => {
      if (!(await confirmDestructive(`Approve run ${runId}: its qualified leads are sent to the Woodpecker campaign`, options.yes))) return;
      await control(runId, 'approve');
    });

  runs
    .command('reject <runId>')
    .description('Reject a run waiting for approval: it ends without sending')
    .option('-y, --yes', 'Do not ask for confirmation', false)
    .action(async (runId, options) => {
      if (!(await confirmDestructive(`Reject run ${runId}: it ends without sending`, options.yes))) return;
      await control(runId, 'reject');
    });

  runs
    .command('export <runId>')
    .description('Write the run\'s leads to a CSV file')
    .requiredOption('--fields <list>', 'Comma-separated lead fields, for example firstName,lastName,email,companyName (1 to 500)')
    .requiredOption('-o, --out <path>', 'CSV file to write')
    .option('--header-format <format>', 'original, capitalize or snake_case', 'original')
    .option('--date-format <format>', 'original, local or iso', 'original')
    .option('--expand-json', 'Expand JSON fields into columns', false)
    .option('--flatten-json', 'Flatten nested JSON', false)
    .option('--clean-json', 'Clean JSON values', false)
    .option('--merge-names', 'Merge first and last name', false)
    .action(async (runId, options) => {
      const selectedFields = list(options.fields);
      if (selectedFields.length === 0 || selectedFields.length > 500) { fail('--fields needs 1 to 500 field names.'); return; }
      const body = {
        selectedFields,
        headerFormatting: options.headerFormat,
        dateFormatting: options.dateFormat,
        expandJSONFields: !!options.expandJson,
        flattenJSON: !!options.flattenJson,
        cleanJSON: !!options.cleanJson,
        mergeNames: !!options.mergeNames,
      };
      const res = await getClient().post(`/workbench/runs/${seg(runId)}/export`, body);
      if (!res.success) { formatOutput(res); return; }
      if (typeof res.data !== 'string') { fail('The server did not answer with a CSV file.'); return; }
      try {
        writeFileSync(options.out, res.data, 'utf-8');
      } catch (e: any) {
        fail(`Cannot write ${options.out}: ${e?.code || e?.message}.`);
        return;
      }
      const lines = res.data.split(/\r?\n/).filter((l: string) => l.length > 0).length;
      const summary = { success: true, data: { file: options.out, rows: Math.max(lines - 1, 0), bytes: Buffer.byteLength(res.data) } };
      if (jsonOutput()) console.log(JSON.stringify(summary, null, 2));
      else console.error(`Wrote ${summary.data.rows} lead rows to ${options.out}.`);
    });

  // lgp 3.4.0: `workbench runs crm-sync estimate|preview|start` (crm-sync.ts).
  registerRunCrmSyncCommands(runs);
}

/** Poll /changes until the run reaches a status in WATCH_STOP. Progress goes to stderr. */
async function watchRun(c: ReturnType<typeof getClient>, runId: string, snapshot: any, intervalMs: number) {
  let run = snapshot.data?.run ?? {};
  let cursor: string | undefined = snapshot.data?.cursor;
  let status: string | undefined = run.status;
  console.error(`Run ${runId}: ${status ?? 'unknown status'}${run.definitionName ? ` (${run.definitionName})` : ''}`);
  while (status && !WATCH_STOP.has(status)) {
    await sleep(intervalMs);
    const changes = await c.get(`/workbench/runs/${seg(runId)}/changes${query({ cursor })}`);
    if (!changes.success) {
      // A dropped connection is retried by the client; anything else ends the watch.
      formatOutput(changes);
      return;
    }
    const data = changes.data ?? {};
    for (const e of Array.isArray(data.events) ? data.events : []) {
      const text = e?.summary || e?.errorMessage || e?.toolName || e?.kind;
      if (text) console.error(`  ${e.step ? `[${e.step}] ` : ''}${text}`);
    }
    if (data.cursor) cursor = data.cursor;
    if (data.run) run = data.run;
    if (run.status !== status) {
      status = run.status;
      console.error(`Run ${runId}: ${status}${run.statusReason ? ` (${run.statusReason})` : ''}`);
    }
  }
  if (status === 'awaiting_approval') console.error(`Waiting for approval: lgp workbench runs approve ${runId}, or reject.`);
  if (status === 'paused') console.error(`Paused: lgp workbench runs resume ${runId}`);
  const result = { success: true, data: { run, cursor } };
  formatOutput(result);
  if (status === 'failed') process.exitCode = 1;
}
