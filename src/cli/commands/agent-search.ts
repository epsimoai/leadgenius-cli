import { Command } from 'commander';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { confirmDestructive } from '../secrets.js';
import { fail, renderTable } from '../utils.js';
import { PAID_NOTICE, intFlag, seg, sleep } from '../cmd-helpers.js';

// lgp 3.14.0: Find leads with Epsimo AI (agent lead search) from an ICP.
//   POST /lead-generation/agent                 { icpId, clientId?, target? }
//   GET  /lead-generation/agent/{searchId}
// Docs: docs/automation-api/13_Lead_Generation.md of the LeadGenius repo, "Find leads with
// Epsimo AI (agent search)". The chat tab, "Find 25 more", Stop and the sourcing assistant
// setup are web only (contract notExposed: lead_generation.agent.chat, .setup).

/** Leads a search may look for (INVALID_TARGET otherwise). */
export const AGENT_TARGETS = [10, 25, 50, 100];

/** Statuses that need a person in the app (the chat tab) before the search goes on. */
const WAITING = new Set(['awaiting_criteria', 'waiting_user']);

const POLL_SECONDS = 10;

const START_HELP = `
Cost: the search opens one Epsimo AI thread billed to the company owner's Epsimo AI
credits at the sourcing assistant's model price (runs 1-20 of the thread are
included). Calls of Apollo, Hunter or API Bridge use your own provider plans. lgp
asks first; --yes starts without asking, and without a terminal it refuses.

Without --client the newest "Lead Search" client is used (created when there is
none), as on Lead Finder. The ICP must be ready (a country and a job title or
seniority level): 409 ICP_NOT_READY otherwise. The sourcing assistant is set up
once by the Epsimo AI project owner on the Find leads with Epsimo AI page
(409 AGENT_TARGET_REQUIRED until then).

Read the search with: lgp leads agent-search status <searchId> [--wait]
The chat tab, "Find 25 more", Stop and the assistant setup are web only.`;

const STATUS_HELP = `
Statuses: queued, running, awaiting_criteria, waiting_user, completed, stopped,
failed. awaiting_criteria and waiting_user need an answer in the app (the chat tab
of the search); --wait stops there and prints the link. Free.`;

const HINTS: Record<string, string> = {
  AGENT_TARGET_REQUIRED: 'No sourcing assistant is set up yet. The Epsimo AI project owner sets it up once on the Find leads with Epsimo AI page of the app.',
  ICP_NOT_READY: 'The ICP needs a country and a job title or seniority level before a search. Complete it in the app (or lgp tables update ICP <id>) and try again.',
  ICP_NOT_FOUND: 'No ICP with this id in your company. List them with: lgp tables list ICP',
  INVALID_TARGET: `--target must be one of ${AGENT_TARGETS.join(', ')}.`,
  CLIENT_NOT_ACCESSIBLE: "The key's creator cannot use this client. Pick a client they have access to (lgp clients list), or leave out --client.",
  SEARCH_NOT_FOUND: 'No search with this id in your company, or one of a client the key\'s creator cannot use. Searches are started with: lgp leads agent-search start --icp <id>',
  AGENT_SEARCH_UNAVAILABLE: 'Find leads with Epsimo AI is not available right now. Nothing was started; try again later.',
  ENQUEUE_FAILED: 'The search could not be queued. Nothing was started; try again in a minute.',
};

function leadName(l: any): string {
  return l?.fullName || [l?.firstName, l?.lastName].filter(Boolean).join(' ') || '';
}

/** The search in words and its leads as a table (stdout); the waiting-for-the-app link on stderr. */
function printSearch(d: any): void {
  const c = d?.counters ?? {};
  console.log(`Search ${d?.searchId ?? '?'}: ${d?.status ?? '?'}${d?.busy ? ' (working)' : ''}`);
  if (d?.icpId) console.log(`ICP: ${d.icpId}`);
  if (d?.clientId) console.log(`Client: ${d.clientId}`);
  if (d?.target !== undefined && d?.target !== null) console.log(`Target: ${d.target} leads`);
  console.log(`Saved: ${c.saved ?? 0}, merged: ${c.merged ?? 0}, rejected: ${c.rejected ?? 0}, failed: ${c.failed ?? 0}, outside the countries: ${c.outsideCountries ?? 0}`);
  if (d?.stopText || d?.stopReason) console.log(`Stopped: ${d.stopText ?? d.stopReason}`);
  if (d?.errorMessage || d?.errorCode) console.log(`Error: ${d.errorMessage ?? ''}${d.errorCode ? ` (${d.errorCode})` : ''}`.trim());
  if (d?.resultsLink) console.log(`Results: ${d.resultsLink}`);
  const leads: any[] = Array.isArray(d?.leads) ? d.leads : [];
  if (leads.length > 0) {
    renderTable(['Name', 'Title', 'Company', 'Country', 'Email', 'Email status', 'LinkedIn', 'Source'], leads.map((l) => [
      leadName(l), l?.title ?? '', l?.companyName ?? '', `${l?.country ?? ''}${l?.outsideCountries ? ' (outside)' : ''}`,
      l?.email ?? '', l?.emailStatus ?? '', l?.linkedinUrl ?? '', l?.sourceTool ?? '',
    ]));
  } else {
    console.log('No leads yet.');
  }
  if (d?.leadsError) console.error(d.leadsError);
  if (WAITING.has(d?.status)) console.error(`The search waits for an answer in the app: ${d?.resultsLink ?? 'Find leads with Epsimo AI'}`);
}

function printAnswer(res: any): void {
  if (!res.success || jsonOutput()) { formatOutput(res, HINTS); return; }
  printSearch(res.data);
}

/** Read the search until it is no longer queued or running (or the timeout), then print it. */
async function waitForSearch(searchId: string, intervalSeconds: number, timeoutSeconds: number): Promise<void> {
  const c = getClient();
  const path = `/lead-generation/agent/${seg(searchId)}`;
  const deadline = Date.now() + timeoutSeconds * 1000;
  let res = await c.get(path);
  while (res.success && res.data?.busy === true && Date.now() < deadline) {
    console.error(`Search ${searchId}: ${res.data?.status ?? 'running'}, ${res.data?.counters?.saved ?? 0} saved...`);
    await sleep(intervalSeconds * 1000);
    res = await c.get(path);
  }
  printAnswer(res);
  if (res.success && res.data?.busy === true) {
    console.error(`Still ${res.data?.status ?? 'running'} after ${timeoutSeconds} seconds. Read it later with: lgp leads agent-search status ${searchId}`);
    process.exitCode = 1;
  }
}

/** --interval in seconds, or null (after an error) when it is not a positive number. */
function pollInterval(value: string): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) { fail('--interval must be a positive number of seconds.'); return null; }
  return n;
}

export function registerAgentSearchCommands(leads: Command) {
  const agent = leads
    .command('agent-search')
    .description('Find leads with Epsimo AI: start a search from an ICP and read its status and leads');

  agent
    .command('start')
    .description('Start a Find leads with Epsimo AI search from an ICP (POST /lead-generation/agent). Paid: asks first unless --yes')
    .requiredOption('--icp <id>', 'ICP ID (the ICP must have a country and a job title or seniority level)')
    .option('-c, --client <id>', 'Client ID (default: the newest "Lead Search" client, created when there is none)')
    .option('--target <n>', `Leads to find: ${AGENT_TARGETS.join(', ')} (server default 25)`)
    .option('-w, --wait', 'After the start, read the search until it is no longer queued or running', false)
    .option('--interval <seconds>', 'Seconds between reads with --wait', String(POLL_SECONDS))
    .option('--timeout <seconds>', 'Stop waiting after this many seconds', '1800')
    .option('-y, --yes', 'Start without asking', false)
    .addHelpText('after', START_HELP)
    .action(async (options) => {
      const icpId = String(options.icp).trim();
      if (!icpId) { fail('--icp needs an ICP id.'); return; }
      let target: number | undefined;
      if (options.target !== undefined) {
        const n = Number(options.target);
        if (!AGENT_TARGETS.includes(n)) { fail(`--target must be one of ${AGENT_TARGETS.join(', ')}.`); return; }
        target = n;
      }
      const interval = pollInterval(options.interval);
      if (interval === null) return;
      const timeout = intFlag(options.timeout, '--timeout', 1, 86400);
      if (timeout === null || timeout === undefined) return;
      const body: Record<string, any> = { icpId };
      if (options.client) body.clientId = options.client;
      if (target !== undefined) body.target = target;
      const what = `search ${target ?? 25} leads for ICP ${icpId}${options.client ? ` in client ${options.client}` : ''} with Epsimo AI`;
      if (!(await confirmDestructive(`${PAID_NOTICE}: ${what}`, options.yes))) return;
      const res = await getClient().post('/lead-generation/agent', body);
      const searchId = res.success ? res.data?.searchId : undefined;
      if (!searchId || !options.wait) {
        formatOutput(res, HINTS);
        if (searchId && !jsonOutput()) console.error(`Search queued. Read it with: lgp leads agent-search status ${searchId} --wait`);
        return;
      }
      // --wait: only the final read is printed (one JSON document with --format json).
      if (!jsonOutput()) console.error(`Search ${searchId} queued${res.data?.resultsLink ? `: ${res.data.resultsLink}` : ''}.`);
      await waitForSearch(searchId, interval, timeout);
    });

  agent
    .command('status <searchId>')
    .description('A search: status, counters, stop reason, results link and its leads (at most 200, newest first)')
    .option('-w, --wait', 'Read again until the search is no longer queued or running', false)
    .option('--interval <seconds>', 'Seconds between reads with --wait', String(POLL_SECONDS))
    .option('--timeout <seconds>', 'Stop waiting after this many seconds', '1800')
    .addHelpText('after', STATUS_HELP)
    .action(async (searchId, options) => {
      if (!options.wait) { printAnswer(await getClient().get(`/lead-generation/agent/${seg(searchId)}`)); return; }
      const interval = pollInterval(options.interval);
      if (interval === null) return;
      const timeout = intFlag(options.timeout, '--timeout', 1, 86400);
      if (timeout === null || timeout === undefined) return;
      await waitForSearch(searchId, interval, timeout);
    });
}
