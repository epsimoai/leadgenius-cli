import { Command } from 'commander';
import { randomUUID } from 'crypto';
import type { ApiClient, ApiResponse } from '../../core/api.js';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { confirmDestructive } from '../secrets.js';
import { BUY_CREDITS_MESSAGE, fail } from '../utils.js';
import { intFlag, list, query, readJsonObjectFile, seg, sleep } from '../cmd-helpers.js';
import { runPaidStart } from '../paid-start.js';

// CRM sync (lgp 3.4.0): send leads and companies to the company's CRM through its
// CRM assistant in Epsimo AI Agents. Routes under /api/automation (server:
// src/lib/automation/crmSyncRoutes.server.ts in the LeadGenius repo, which runs the
// web-app handlers; docs: docs/automation-api/25_CRM_Sync.md):
//   Sell > Sync with CRM   /sell/crm-sync/...                       `lgp sell crm-sync ...`
//   Workbench run          /workbench/runs/{runId}/crm-sync/...     `lgp workbench runs crm-sync ...`
//   Company Workbench      /company-workbench/crm/...               `lgp company-workbench crm ...`
// Every start needs the confirmation of the estimate the server computed
// (409 LEADS_/CREDITS_/COMPANIES_CONFIRMATION_REQUIRED otherwise), so each paid
// command reads the estimate first and sends its numbers back (paid-start.ts).

export const CRM_BILLING_HELP = `
Billing: each synced lead or company runs one Epsimo AI assistant thread, billed to
your company owner at the assistant's thread price (0.5 credit per lead with the
Epsimo LLM AI model in the December 2026 test; the estimate gives your price).
Nothing is charged when a sync starts: each thread is charged after it runs.
Estimates, previews, history and status reads are free.
The CRM assistant is set up in the app (Sell > Sync with CRM, "CRM assistant") by an
owner or admin who owns the Epsimo AI project. That step is not available with an
API key.`;

const SELL_FLOW_HELP = `
Typical flow:
  lgp sell crm-sync context                      target, clients, part limits (free)
  lgp sell crm-sync estimate -c <client>         leads and credits (free)
  lgp sell crm-sync start -c <client> --wait     shows the estimate, asks, starts, follows
  lgp sell crm-sync next <runId>                 next part of a sync of more than 1,000 leads
  lgp sell crm-sync retry-estimate <runId>       leads and credits of a retry (free)
  lgp sell crm-sync retry <runId>                sync the failed leads again
When the CRM assistant reaches your CRM through an MCP server, the first sync is
limited to 1 lead (409 CUSTOM_CRM_FIRST_LEAD_ONLY): start with --leads <one id>.
${CRM_BILLING_HELP}`;

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}(T[0-9:.]+Z?)?$/;
/** Lead ids of one selection, and leads of one part of a Sell sync. */
const MAX_IDS = 1000;
/** Values of --qualification / --status. */
const MAX_VALUES = 20;
const CRM_STATES = ['never', 'synced', 'failed', 'changed', 'any'];
const CONFIRM_CODES = ['LEADS_CONFIRMATION_REQUIRED', 'CREDITS_CONFIRMATION_REQUIRED'];
const ROW_STATES = ['pending', 'queued', 'syncing', 'created', 'updated', 'unchanged', 'skipped', 'check', 'failed'];
const DONE_STATES = new Set(['created', 'updated', 'unchanged', 'skipped', 'check', 'failed']);

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Comma-separated ids, without duplicates. */
const idList = (value: string | undefined) => [...new Set(list(value))];
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {});

// ---------------------------------------------------------------------------
// Shared flags
// ---------------------------------------------------------------------------

function addSelectionOptions(cmd: Command): Command {
  return cmd
    .requiredOption('-c, --client <id>', 'The client whose leads are synced (one client per sync)')
    .option('--leads <ids>', `Only these lead ids, comma-separated (at most ${MAX_IDS})`)
    .option('--exclude <ids>', 'Leave these lead ids out, comma-separated')
    .option('--min-score <n>', 'Minimum lead score, 0 to 100')
    .option('--qualification <list>', `AI qualification values, comma-separated (at most ${MAX_VALUES})`)
    .option('--status <list>', `Lead status values, comma-separated (at most ${MAX_VALUES})`)
    .option('--no-require-email', 'Keep the leads without a usable email (default: left out, like the app)')
    .option('--require-cold-emails', 'Only leads with cold emails 1 to 3 written', false)
    .option('--crm <state>', 'CRM state of the last sync: never, synced, failed, changed or any (default any)')
    .option('--created-from <date>', 'Leads created on or after this date (YYYY-MM-DD)')
    .option('--created-to <date>', 'Leads created on or before this date (YYYY-MM-DD)');
}

/** The `selection` body of the Sell estimate and start, or null (after an error) when a flag is invalid. */
export function buildSelection(o: Record<string, any>): Record<string, any> | null {
  const leadIds = idList(o.leads);
  if (o.leads !== undefined && leadIds.length === 0) { fail('--leads needs at least one lead id.'); return null; }
  if (leadIds.length > MAX_IDS) { fail(`--leads has ${leadIds.length} ids; a selection takes at most ${MAX_IDS}. Use the rules (--min-score, --status, ...) for more leads.`); return null; }
  const minScore = intFlag(o.minScore, '--min-score', 0, 100);
  if (minScore === null) return null;
  const qualification = list(o.qualification);
  const status = list(o.status);
  if (qualification.length > MAX_VALUES || status.length > MAX_VALUES) { fail(`--qualification and --status take at most ${MAX_VALUES} values each.`); return null; }
  if (o.crm !== undefined && !CRM_STATES.includes(o.crm)) { fail(`--crm must be one of ${CRM_STATES.join(', ')}.`); return null; }
  for (const [flag, value] of [['--created-from', o.createdFrom], ['--created-to', o.createdTo]] as const) {
    if (value !== undefined && !DATE.test(value)) { fail(`${flag} must be a date like 2026-12-01.`); return null; }
  }
  const rules: Record<string, any> = {};
  if (minScore !== undefined) rules.minScore = minScore;
  if (qualification.length) rules.qualification = qualification;
  if (status.length) rules.status = status;
  if (o.requireEmail !== false) rules.requireUsableEmail = true;
  if (o.requireColdEmails) rules.requireColdEmails = true;
  if (o.crm && o.crm !== 'any') rules.crm = o.crm;
  if (o.createdFrom) rules.createdFrom = o.createdFrom;
  if (o.createdTo) rules.createdTo = o.createdTo;
  const selection: Record<string, any> = { clientId: o.client, base: leadIds.length ? 'ids' : 'all', rules };
  if (leadIds.length) selection.leadIds = leadIds;
  const exclude = idList(o.exclude);
  if (exclude.length) selection.excludeIds = exclude;
  return selection;
}

/** --request-id, or a new one. Null (after an error) when the value is invalid. */
function requestIdFlag(value: string | undefined): string | null {
  if (value === undefined) return randomUUID();
  if (!REQUEST_ID.test(value)) { fail('--request-id must be 8 to 64 letters, digits or hyphens.'); return null; }
  return value;
}

function intervalMs(value: string): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) { fail('--interval must be a positive number of seconds.'); return null; }
  return n * 1000;
}

function addPaidOptions(cmd: Command, waitable: boolean): Command {
  cmd
    .option('-y, --yes', 'Start without asking (the server still checks the estimate)', false)
    .option('--estimate-only', 'Print the estimate and stop (free)', false);
  if (waitable) {
    cmd
      .option('-w, --wait', 'Follow the sync until it ends (or until the next part can start)', false)
      .option('--interval <seconds>', 'Seconds between status polls with --wait', '5');
  }
  return cmd;
}

/** "Company owner's credits left: N" from GET /credits, or null when it cannot be read. */
async function balanceLine(c: ApiClient): Promise<string | null> {
  const res = await c.get('/credits');
  if (!res.success || !num(res.data?.remaining)) return null;
  return `Company owner's credits left: ${res.data.remaining}${res.data?.unavailable ? ' (last known value; Epsimo AI did not answer)' : ''}.`;
}

/** A refused probe start (confirmation 0) read as the server's count, or the response itself. */
function probeAsEstimate(res: ApiResponse, codes: string[], field: string): ApiResponse {
  const d = obj(res.details);
  if (!res.success && codes.includes(res.code ?? '') && num(d[field])) {
    return { success: true, data: { ...d, estimatedBy: `409 ${res.code} (nothing was started)` }, requestId: res.requestId };
  }
  return res;
}

function assistantOf(target: any): string {
  const t = obj(target);
  return t.assistantName ? `"${t.assistantName}"` : 'the CRM assistant';
}

// ---------------------------------------------------------------------------
// The 3.5.0 estimates: credits, balance, first-lead limit and blockers
// ---------------------------------------------------------------------------
// GET /sell/crm-sync/runs/{runId}/retry/estimate, POST /workbench/runs/{runId}/crm-sync/estimate
// and POST /company-workbench/crm/sync/estimate (read keys). They answer the numbers
// the start would confirm, without starting anything, plus `firstLeadOnly` and
// `blockers`: the refusals that the confirmed start would still give.

interface EstimateCost {
  credits: number | null;
  price: number | null;
  remaining: number | null;
  insufficient: boolean;
  checkUnavailable: boolean;
}

/** `cost` of a run or company estimate, or the flat fields of the retry estimate. */
function readCost(c: Record<string, any>, priceField: string): EstimateCost {
  return {
    credits: num(c.credits) ? c.credits : null,
    price: num(c[priceField]) ? c[priceField] : null,
    remaining: num(c.remaining) ? c.remaining : null,
    insufficient: c.insufficient === true,
    checkUnavailable: c.checkUnavailable === true,
  };
}

function costLines(cost: EstimateCost, unit: 'lead' | 'company'): string[] {
  const lines: string[] = [];
  if (cost.credits !== null) {
    lines.push(`Cost: about ${cost.credits} credits${cost.price !== null ? ` (${cost.price} per ${unit})` : ''}, one Epsimo AI assistant thread per ${unit}, billed to the company owner as each runs.`);
  }
  if (cost.remaining !== null) {
    const enough = cost.checkUnavailable ? 'the balance could not be checked' : cost.insufficient ? 'not enough for this sync' : 'enough for this sync';
    lines.push(`Company owner's credits left: ${cost.remaining} (${enough}).`);
  } else if (cost.insufficient) {
    lines.push("The company owner's credits are not enough for this sync.");
  } else if (cost.checkUnavailable) {
    lines.push("The company owner's balance could not be checked.");
  }
  return lines;
}

function firstLeadLine(f: unknown): string[] {
  const x = obj(f);
  if (typeof x.applies !== 'boolean') return [];
  const max = num(x.maxLeads) ? x.maxLeads : 1;
  return [x.applies
    ? `First-lead limit of a custom (MCP) CRM: applies. Until one lead is synced, a sync takes at most ${max} lead${max === 1 ? '' : 's'}.`
    : 'First-lead limit of a custom (MCP) CRM: does not apply.'];
}

interface BlockerContext {
  /** Leads already being synced (retry estimate), for LEADS_IN_FLIGHT. */
  inFlight?: number;
  cost?: EstimateCost;
  maxLeads?: number;
  runId?: string;
}

/** A readable sentence for one `blockers` code of an estimate. */
export function blockerText(code: string, ctx: BlockerContext = {}): string {
  switch (code) {
    case 'LEADS_IN_FLIGHT':
      return `${num(ctx.inFlight) && ctx.inFlight > 0 ? `${ctx.inFlight} of these leads are` : 'Some of these leads are'} already being synced. Re-run with --exclude-in-flight to leave them out.`;
    case 'CUSTOM_CRM_FIRST_LEAD_ONLY':
      return `Your CRM assistant reaches the CRM through an MCP server that LeadGenius cannot check, so the first sync is limited to ${ctx.maxLeads ?? 1} lead. ` +
        'Sync one lead first with `lgp sell crm-sync start -c <client> --leads <leadId>`; once it is created, updated or unchanged in your CRM, larger syncs are allowed.';
    case 'INSUFFICIENT_CREDITS': {
      const c = ctx.cost;
      const numbers = c && (c.credits !== null || c.remaining !== null)
        ? ` (${c.credits !== null ? `about ${c.credits} needed` : ''}${c.credits !== null && c.remaining !== null ? ', ' : ''}${c.remaining !== null ? `${c.remaining} left` : ''})`
        : '';
      return `The company owner's credits do not cover this sync${numbers}. ${BUY_CREDITS_MESSAGE}`;
    }
    case 'CRM_STEP_RUNNING':
      return `The run's own CRM step is syncing. Wait until it ends (lgp workbench runs get ${ctx.runId ?? '<runId>'} --watch).`;
    case 'ADMIN_ROLE_REQUIRED':
      return 'Only a company owner or admin can start the company sync. This key acts as its creator, who is a member: use a key created by an owner or admin.';
    case 'PROJECT_NOT_CONNECTED':
      return 'The Epsimo AI Agents project of the company CRM settings is not connected to your company. Check it with `lgp company-workbench crm settings get` (connectedProjectIds).';
    case 'PROJECTS_UNVERIFIED':
      return 'LeadGenius could not check that the Epsimo AI Agents project is connected to your company, so the sync would be refused. Try again in a moment.';
    default:
      return `The start would be refused with ${code}.`;
  }
}

function blockerList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((b): b is string => typeof b === 'string') : [];
}

/** "Blocked (CODE): ..." per blocker, or a line that nothing blocks the start. */
function blockerLines(blockers: string[], ctx: BlockerContext, startHint: string): string[] {
  if (!blockers.length) return [`Nothing blocks the start: ${startHint}`];
  return blockers.map((b) => `Blocked (${b}): ${blockerText(b, ctx)}`);
}

/** The first blocker as a refusal of a paid command, or null. */
function refuseBlockers(blockers: string[], ctx: BlockerContext): string | null {
  return blockers.length ? `${blockerText(blockers[0], ctx)}${blockers.length > 1 ? ` (also: ${blockers.slice(1).join(', ')})` : ''}` : null;
}

// ---------------------------------------------------------------------------
// Sell sync status and --wait
// ---------------------------------------------------------------------------

function countRows(rows: Iterable<any>, total?: unknown): Record<string, number> {
  const counts: Record<string, number> = Object.fromEntries(ROW_STATES.map((s) => [s, 0]));
  let done = 0;
  let seen = 0;
  for (const r of rows) {
    seen++;
    if (r?.state in counts) counts[r.state]++;
    if (DONE_STATES.has(r?.state)) done++;
  }
  return { total: num(total) ? total : seen, ...counts, done };
}

function countsLine(runId: string, counts: Record<string, any>, d: Record<string, any>): string {
  const c = obj(counts);
  const parts = num(d.partCount) && d.partCount > 1 ? `, part ${d.partsStarted ?? '?'} of ${d.partCount} started` : '';
  return `Sync ${runId}: ${c.done ?? 0} of ${c.total ?? '?'} leads done (created ${c.created ?? 0}, updated ${c.updated ?? 0}, unchanged ${c.unchanged ?? 0}, ` +
    `needs check ${c.check ?? 0}, failed ${c.failed ?? 0}, skipped ${c.skipped ?? 0}; ${(c.pending ?? 0) + (c.queued ?? 0) + (c.syncing ?? 0)} waiting)${parts}${d.done ? ', finished' : ''}.`;
}

function statusHints(runId: string, d: Record<string, any>, counts: Record<string, any>) {
  if (!d.done && d.nextPart != null) console.error(`Part ${d.partsStarted} of ${d.partCount} has finished. Start part ${d.nextPart} with: lgp sell crm-sync next ${runId}`);
  if (d.done && (num(counts.failed) && counts.failed > 0 || num(counts.check) && counts.check > 0)) {
    console.error(`Sync the failed and needs-check leads again with: lgp sell crm-sync retry ${runId}`);
  }
}

/**
 * Polls GET /sell/crm-sync/runs/{runId}/status with its cursor until the sync is
 * done or its next part can start. Progress goes to stderr. Answers the last
 * status with every lead row seen and the counts of those rows.
 */
async function waitSellSync(c: ApiClient, runId: string, everyMs: number, first?: ApiResponse): Promise<ApiResponse> {
  const path = `/sell/crm-sync/runs/${seg(runId)}/status`;
  const res = first ?? (await c.get(path));
  if (!res.success) return res;
  const rows = new Map<string, any>();
  const absorb = (data: any) => { for (const r of Array.isArray(data?.rows) ? data.rows : []) if (r?.leadId) rows.set(r.leadId, r); };
  let d: Record<string, any> = obj(res.data);
  absorb(d);
  let cursor: string | undefined = d.cursor ?? undefined;
  let lastLine = '';
  const report = () => {
    const line = countsLine(runId, countRows(rows.values(), d.total), d);
    if (line !== lastLine) console.error(line);
    lastLine = line;
  };
  report();
  while (!d.done && d.nextPart == null) {
    await sleep(everyMs);
    const next = await c.get(`${path}${query({ cursor })}`);
    // A dropped connection is retried by the client; anything else ends the wait.
    if (!next.success) return next;
    const nd = obj(next.data);
    absorb(nd);
    const { rows: _rows, counts: _counts, ...rest } = nd;
    d = { ...d, ...rest };
    if (nd.cursor) cursor = nd.cursor;
    report();
  }
  const counts = countRows(rows.values(), d.total);
  statusHints(runId, d, counts);
  return { success: true, data: { ...d, rows: [...rows.values()], counts, cursor } };
}

/** After a successful Sell start, next part or retry: notes, then --wait or the follow-up command. */
async function afterSellStart(c: ApiClient, res: ApiResponse, options: Record<string, any>) {
  const d = obj(res.data);
  const runId: string | undefined = d.runId ?? d.jobId;
  if (d.duplicate) console.error(`This requestId already started sync ${runId}: nothing new was started.`);
  if (d.billingNotice) console.error(`Note: ${d.billingNotice}`);
  if (Array.isArray(d.warnings) && d.warnings.length) console.error(`Warnings: ${d.warnings.join(', ')}`);
  if (!options.wait || !runId) {
    formatOutput(res);
    if (runId && !jsonOutput()) console.error(`Follow it with: lgp sell crm-sync status ${runId} --wait`);
    return;
  }
  const every = intervalMs(options.interval);
  if (every === null) { formatOutput(res); return; }
  if (!jsonOutput()) formatOutput(res);
  const status = await waitSellSync(c, runId, every);
  if (!status.success) { formatOutput(status); return; }
  if (jsonOutput()) formatOutput({ success: true, data: { start: d, status: status.data } });
  else formatOutput({ success: true, data: obj(status.data).counts });
}

// ---------------------------------------------------------------------------
// lgp sell crm-sync
// ---------------------------------------------------------------------------

interface SellEstimate {
  leads: number;
  credits: number | null;
  remaining?: number;
  inFlight: number;
  matched?: number;
  total?: number;
  excluded?: Record<string, any>;
  parts?: number;
  maxLeads?: number;
  pricePerLead?: number;
  insufficient?: boolean;
  checkUnavailable?: boolean;
  target?: any;
  firstLeadId?: string | null;
}

function readSellEstimate(d: any): SellEstimate | null {
  const counts = obj(d?.counts);
  if (!num(counts.eligible)) return null;
  const cost = obj(d?.cost);
  const excluded = obj(counts.excluded);
  return {
    leads: counts.eligible,
    credits: num(cost.credits) ? cost.credits : null,
    remaining: num(cost.remaining) ? cost.remaining : undefined,
    inFlight: num(excluded.inFlight) ? excluded.inFlight : 0,
    matched: counts.matched,
    total: counts.total,
    excluded,
    parts: num(d.parts) ? d.parts : undefined,
    maxLeads: num(d.maxLeads) ? d.maxLeads : undefined,
    pricePerLead: num(cost.pricePerLead) ? cost.pricePerLead : undefined,
    insufficient: cost.insufficient === true,
    checkUnavailable: cost.checkUnavailable === true,
    target: d.target ?? null,
    firstLeadId: d.firstLeadId ?? null,
  };
}

/** The new numbers of a refused start or retry (`details`: leads, credits, remaining, inFlight). */
function readSellChanged(res: ApiResponse): SellEstimate | null {
  const d = obj(res.details);
  if (!num(d.leads) || !num(d.credits)) return null;
  return { leads: d.leads, credits: d.credits, remaining: num(d.remaining) ? d.remaining : undefined, inFlight: num(d.inFlight) ? d.inFlight : 0 };
}

/** The answer of GET /sell/crm-sync/runs/{runId}/retry/estimate (lgp 3.5.0). */
interface RetryEstimate extends SellEstimate {
  cost: EstimateCost;
  firstLeadOnly: Record<string, any>;
  blockers: string[];
  excludeInFlight: boolean;
}

function readRetryEstimate(d: any): RetryEstimate | null {
  const x = obj(d);
  if (!num(x.leads) || !num(x.credits)) return null;
  return {
    leads: x.leads,
    credits: x.credits,
    remaining: num(x.remaining) ? x.remaining : undefined,
    inFlight: num(x.inFlight) ? x.inFlight : 0,
    parts: num(x.parts) ? x.parts : undefined,
    pricePerLead: num(x.pricePerLead) ? x.pricePerLead : undefined,
    insufficient: x.insufficient === true,
    checkUnavailable: x.checkUnavailable === true,
    target: x.target ?? null,
    cost: readCost(x, 'pricePerLead'),
    firstLeadOnly: obj(x.firstLeadOnly),
    blockers: blockerList(x.blockers),
    excludeInFlight: x.excludeInFlight === true,
  };
}

function retryContext(e: RetryEstimate): BlockerContext {
  return { inFlight: e.inFlight, cost: e.cost, maxLeads: num(e.firstLeadOnly.maxLeads) ? e.firstLeadOnly.maxLeads : undefined };
}

function describeRetry(runId: string, e: RetryEstimate, withStartHint: boolean): string[] {
  const inFlight = e.inFlight
    ? `; ${e.inFlight} more already being synced${e.excludeInFlight ? ' (left out with --exclude-in-flight)' : ''}`
    : '';
  const lines = [
    `Retry of sync ${runId}: ${e.leads} failed or needs-check leads to sync again${inFlight}${num(e.parts) && e.parts > 1 ? `, in ${e.parts} parts` : ''}.`,
    ...costLines(e.cost, 'lead'),
    ...(e.target ? [`CRM assistant: ${assistantOf(e.target)}${obj(e.target).inherited ? ' (from the Company Workbench CRM settings)' : ''}.`] : []),
    ...firstLeadLine(e.firstLeadOnly),
  ];
  if (withStartHint || e.blockers.length) {
    lines.push(...blockerLines(e.blockers, retryContext(e), `lgp sell crm-sync retry ${runId}${e.excludeInFlight ? ' --exclude-in-flight' : ''}`));
  }
  return lines;
}

function describeSell(e: SellEstimate, clientId?: string): string[] {
  const lines: string[] = [];
  const x = obj(e.excluded);
  const left = [
    num(x.noUsableEmail) && x.noUsableEmail ? `${x.noUsableEmail} without a usable email` : '',
    e.inFlight ? `${e.inFlight} already being synced` : '',
    num(x.unticked) && x.unticked ? `${x.unticked} excluded` : '',
    num(x.notFound) && x.notFound ? `${x.notFound} not found` : '',
  ].filter(Boolean);
  lines.push(`Estimate${clientId ? ` for client ${clientId}` : ''}: ${e.leads} leads to sync` +
    `${num(e.matched) ? ` (${e.matched} match${num(e.total) ? ` of ${e.total}` : ''})` : ''}${left.length ? `; left out: ${left.join(', ')}` : ''}.`);
  if (e.credits !== null) {
    lines.push(`Cost: about ${e.credits} credits${num(e.pricePerLead) ? ` (${e.pricePerLead} per lead)` : ''}, one Epsimo AI assistant thread per lead, billed to the company owner as each runs.`);
  }
  if (num(e.remaining)) lines.push(`Company owner's credits left: ${e.remaining}${e.checkUnavailable ? ' (the balance could not be checked)' : ''}.`);
  if (num(e.parts) && e.parts > 1) lines.push(`The sync is split into ${e.parts} parts of up to ${MAX_IDS} leads; start each next part with lgp sell crm-sync next <runId>.`);
  if (e.target) lines.push(`CRM assistant: ${assistantOf(e.target)}${obj(e.target).inherited ? ' (from the Company Workbench CRM settings)' : ''}.`);
  return lines;
}

function refuseSell(e: SellEstimate, options: Record<string, any>): string | null {
  if (!e.target) return 'No CRM assistant is set up for leads. Set it up in the app: Sell > Sync with CRM, "CRM assistant" (an owner or admin who owns the Epsimo AI project).';
  if (e.leads === 0) {
    return e.inFlight > 0
      ? 'Every selected lead is already being synced. Wait until that sync ends (lgp sell crm-sync history).'
      : 'No lead matches this selection. Change the rules (for example --no-require-email, --min-score) or the client.';
  }
  if (e.inFlight > 0 && !options.excludeInFlight) {
    return `${e.inFlight} of the selected leads are already being synced. Re-run with --exclude-in-flight to leave them out.`;
  }
  if (num(e.maxLeads) && e.leads > e.maxLeads) return `${e.leads} leads is more than the ${e.maxLeads} of one sync. Narrow the selection.`;
  if (e.credits === null) return 'The server returned no credit estimate.';
  if (e.insufficient) {
    return `The company owner's credits do not cover this sync (about ${e.credits} needed${num(e.remaining) ? `, ${e.remaining} left` : ''}). ${BUY_CREDITS_MESSAGE}`;
  }
  return null;
}

export function registerSellCrmSyncCommands(sell: Command) {
  const crm = sell
    .command('crm-sync')
    .description('Sell > Sync with CRM: send a client\'s leads to your CRM through the CRM assistant (lgp 3.4.0)')
    .addHelpText('after', SELL_FLOW_HELP);

  crm
    .command('context')
    .description('The clients you can sync, the CRM assistant (target), your role, the record link template and the part limits (free)')
    .action(async () => {
      const res = await getClient().get('/sell/crm-sync/context');
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      const d = obj(res.data);
      if (!d.target) console.error('No CRM assistant is set up. Set it up in the app: Sell > Sync with CRM, "CRM assistant".');
      else console.error(`CRM assistant: ${assistantOf(d.target)}${obj(d.target).inherited ? ' (from the Company Workbench CRM settings)' : ''}. Up to ${d.maxLeadsPerPart ?? MAX_IDS} leads per part, ${d.maxParts ?? '?'} parts per sync.`);
    });

  addSelectionOptions(
    crm
      .command('estimate')
      .description('Count the leads a sync would send and its credits, with one page of the lead table (free; starts nothing)'),
  )
    .option('--page <n>', 'Page of the lead table (from 1)')
    .option('--page-size <n>', 'Rows per page, 1 to 100 (default 50)')
    .option('--search <text>', 'Filter the lead table rows (does not change the counts)')
    .option('--no-cost', 'Counts only: skip the credit estimate and the balance')
    .addHelpText('after', CRM_BILLING_HELP)
    .action(async (options) => {
      const selection = buildSelection(options);
      if (!selection) return;
      const page = intFlag(options.page, '--page', 1);
      const pageSize = intFlag(options.pageSize, '--page-size', 1, 100);
      if (page === null || pageSize === null) return;
      const body: Record<string, any> = { selection, cost: options.cost !== false };
      if (page !== undefined) body.page = page;
      if (pageSize !== undefined) body.pageSize = pageSize;
      if (options.search) body.search = options.search;
      const res = await getClient().post('/sell/crm-sync/estimate', body);
      formatOutput(res);
      const e = res.success ? readSellEstimate(res.data) : null;
      if (e) for (const line of describeSell(e, options.client)) console.error(line);
    });

  crm
    .command('preview')
    .description('The message the CRM assistant would get for one lead, with the saved template (free)')
    .requiredOption('-c, --client <id>', 'The lead\'s client')
    .requiredOption('--lead <id>', 'The lead id')
    .action(async (options) => {
      formatOutput(await getClient().get(`/sell/crm-sync/preview${query({ clientId: options.client, leadId: options.lead })}`));
    });

  addPaidOptions(
    addSelectionOptions(
      crm
        .command('start')
        .description('Start a sync: shows the estimate and asks first unless --yes. Uses Epsimo AI credits of the company owner'),
    )
      .option('--exclude-in-flight', 'Leave out the leads already being synced (otherwise 409 LEADS_IN_FLIGHT)', false)
      .option('--request-id <id>', 'Idempotency id, 8 to 64 letters, digits or hyphens (default: a new one). A repeat with the same id returns the same sync'),
    true,
  )
    .addHelpText('after', SELL_FLOW_HELP)
    .action(async (options) => {
      const selection = buildSelection(options);
      if (!selection) return;
      const requestId = requestIdFlag(options.requestId);
      if (!requestId) return;
      const c = getClient();
      let firstLeadId: string | null = null;
      let announced = false;
      const res = await runPaidStart<SellEstimate>({
        yes: options.yes,
        estimateOnly: options.estimateOnly,
        estimate: () => c.post('/sell/crm-sync/estimate', { selection, cost: true, pageSize: 1 }),
        read: (r) => {
          const e = readSellEstimate(r.data);
          if (e) firstLeadId = e.firstLeadId ?? null;
          return e;
        },
        readChanged: readSellChanged,
        changedCode: CONFIRM_CODES,
        credits: (e) => e.credits ?? 0,
        amount: (e) => `${e.leads} leads for about ${e.credits} credits`,
        describe: (e) => describeSell(e, options.client),
        refuse: (e) => refuseSell(e, options),
        question: (e) => `sync ${e.leads} leads of client ${options.client} to ${assistantOf(e.target)} for about ${e.credits} credits`,
        start: (e) => {
          if (!announced) {
            console.error(`requestId ${requestId}: if this start is interrupted, run it again with --request-id ${requestId} to get the same sync.`);
            announced = true;
          }
          return c.post('/sell/crm-sync', {
            selection, confirmLeads: e.leads, confirmCredits: e.credits, requestId,
            ...(options.excludeInFlight ? { excludeInFlight: true } : {}),
          });
        },
        printSuccess: false,
      });
      if (res?.success) await afterSellStart(c, res, options);
      else if (res?.code === 'CUSTOM_CRM_FIRST_LEAD_ONLY' && firstLeadId) {
        console.error(`Sync 1 lead first: lgp sell crm-sync start -c ${options.client} --leads ${firstLeadId}`);
      }
    });

  crm
    .command('history')
    .description('The CRM syncs you may see, newest first (free)')
    .option('-l, --limit <n>', '1 to 50 (default 20)')
    .option('--cursor <cursor>', 'The cursor of the previous page')
    .action(async (options) => {
      const limit = intFlag(options.limit, '--limit', 1, 50);
      if (limit === null) return;
      formatOutput(await getClient().get(`/sell/crm-sync/runs${query({ limit, cursor: options.cursor })}`));
    });

  crm
    .command('status <runId>')
    .description('Per-lead states of a sync (pending, queued, syncing, created, updated, unchanged, check, failed, skipped), its counts and parts (free)')
    .option('--cursor <cursor>', 'Only the changes since this cursor (from the previous status)')
    .option('-w, --wait', 'Poll until the sync ends or its next part can start', false)
    .option('--interval <seconds>', 'Seconds between polls with --wait', '5')
    .action(async (runId, options) => {
      const c = getClient();
      if (options.wait) {
        const every = intervalMs(options.interval);
        if (every === null) return;
        formatOutput(await waitSellSync(c, runId, every));
        return;
      }
      const res = await c.get(`/sell/crm-sync/runs/${seg(runId)}/status${query({ cursor: options.cursor })}`);
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      const d = obj(res.data);
      const counts = d.counts ? obj(d.counts) : countRows(Array.isArray(d.rows) ? d.rows : [], d.total);
      if (d.counts) console.error(countsLine(runId, counts, d));
      statusHints(runId, d, counts);
    });

  addPaidOptions(
    crm
      .command('next <runId>')
      .description('Start the next part of a sync of more than 1,000 leads, under the confirmation of its start. Asks first unless --yes. Uses credits'),
    true,
  )
    .addHelpText('after', CRM_BILLING_HELP)
    .action(async (runId, options) => {
      const c = getClient();
      type NextEstimate = { nextPart: number | null; partCount: number; partsStarted: number; done: boolean; leads: number | null; credits: number | null; perLead: number | null };
      const res = await runPaidStart<NextEstimate>({
        yes: options.yes,
        estimateOnly: options.estimateOnly,
        estimate: () => c.get(`/sell/crm-sync/runs/${seg(runId)}/status`),
        read: (r) => {
          const d = obj(r.data);
          if (!num(d.partCount)) return null;
          const run = obj(d.run);
          const perLead = num(run.creditsEstimate) && num(run.leads) && run.leads > 0 ? Math.round((run.creditsEstimate / run.leads) * 1e6) / 1e6 : null;
          const rows = Array.isArray(d.rows) ? d.rows : [];
          const inPart = d.nextPart != null ? rows.filter((row: any) => row?.part === d.nextPart).length : 0;
          const leads = inPart > 0 ? inPart : null;
          return {
            nextPart: num(d.nextPart) ? d.nextPart : null, partCount: d.partCount, partsStarted: num(d.partsStarted) ? d.partsStarted : 0, done: d.done === true,
            leads, perLead, credits: perLead !== null ? Math.round(perLead * (leads ?? MAX_IDS) * 1e6) / 1e6 : null,
          };
        },
        readChanged: () => null,
        changedCode: [],
        credits: (e) => e.credits ?? 0,
        describe: (e) => [
          `Sync ${runId}: ${e.partsStarted} of ${e.partCount} parts started${e.done ? ', all finished' : ''}.`,
          ...(e.nextPart !== null
            ? [`Part ${e.nextPart}: ${e.leads ?? `up to ${MAX_IDS}`} leads${e.credits !== null ? `, about ${e.credits} credits (${e.perLead} per lead, the price confirmed at the start)` : ''}.`]
            : []),
        ],
        refuse: (e) => {
          if (e.nextPart !== null) return null;
          if (e.done || e.partsStarted >= e.partCount) return 'Every part of this sync has started: there is no next part.';
          return `The current part is still running. Wait for it: lgp sell crm-sync status ${runId} --wait`;
        },
        question: (e) => `start part ${e.nextPart} of ${e.partCount} of sync ${runId} (${e.leads ?? `up to ${MAX_IDS}`} leads${e.credits !== null ? `, about ${e.credits} credits` : ''})`,
        start: () => c.post(`/sell/crm-sync/runs/${seg(runId)}/next`),
        printSuccess: false,
      });
      if (res?.success) await afterSellStart(c, { ...res, data: { ...obj(res.data), runId } }, options);
    });

  crm
    .command('retry-estimate <runId>')
    .description('The leads and credits a retry of this sync would confirm, the balance, the first-lead limit and what would still block it (free; read key; starts nothing) (lgp 3.5.0)')
    .option('--exclude-in-flight', 'Count as the retry with --exclude-in-flight would (the leads already being synced are left out)', false)
    .addHelpText('after', `
Same numbers as the retry's own confirmation: pass them on with
  lgp sell crm-sync retry <runId> [--exclude-in-flight]
which shows this estimate again and asks before it starts.
${CRM_BILLING_HELP}`)
    .action(async (runId, options) => {
      const res = await getClient().get(`/sell/crm-sync/runs/${seg(runId)}/retry/estimate${query({ excludeInFlight: options.excludeInFlight ? 'true' : undefined })}`);
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      const e = readRetryEstimate(res.data);
      if (e) for (const line of describeRetry(runId, e, true)) console.error(line);
    });

  addPaidOptions(
    crm
      .command('retry <runId>')
      .description('Sync the failed and needs-check leads of a finished sync again, with its own estimate and confirmation. Uses credits')
      .option('--exclude-in-flight', 'Leave out the leads already being synced (otherwise 409 LEADS_IN_FLIGHT)', false)
      .option('--request-id <id>', 'Idempotency id, 8 to 64 letters, digits or hyphens (default: a new one)'),
    true,
  )
    .addHelpText('after', `
The estimate is the server's answer to a retry confirmed with 0 leads and 0 credits
(409 with the real numbers): nothing is started by it. It needs a read & write key.
${CRM_BILLING_HELP}`)
    .action(async (runId, options) => {
      const requestId = requestIdFlag(options.requestId);
      if (!requestId) return;
      const c = getClient();
      const path = `/sell/crm-sync/runs/${seg(runId)}/retry`;
      const extra = options.excludeInFlight ? { excludeInFlight: true } : {};
      const res = await runPaidStart<SellEstimate>({
        yes: options.yes,
        estimateOnly: options.estimateOnly,
        estimate: async () => probeAsEstimate(await c.post(path, { confirmLeads: 0, confirmCredits: 0, requestId, ...extra }), CONFIRM_CODES, 'leads'),
        read: (r) => {
          const d = obj(r.data);
          return num(d.leads) && num(d.credits)
            ? { leads: d.leads, credits: d.credits, remaining: num(d.remaining) ? d.remaining : undefined, inFlight: num(d.inFlight) ? d.inFlight : 0 }
            : null;
        },
        readChanged: readSellChanged,
        changedCode: CONFIRM_CODES,
        credits: (e) => e.credits ?? 0,
        amount: (e) => `${e.leads} leads for about ${e.credits} credits`,
        describe: (e) => [
          `Retry of sync ${runId}: ${e.leads} failed or needs-check leads, about ${e.credits} credits (one Epsimo AI assistant thread per lead).`,
          ...(num(e.remaining) ? [`Company owner's credits left: ${e.remaining}.`] : []),
        ],
        question: (e) => `sync ${e.leads} leads of sync ${runId} again for about ${e.credits} credits`,
        start: (e) => c.post(path, { confirmLeads: e.leads, confirmCredits: e.credits, requestId, ...extra }),
        printSuccess: false,
      });
      if (res?.success) await afterSellStart(c, res, options);
    });
}

// ---------------------------------------------------------------------------
// lgp workbench runs crm-sync
// ---------------------------------------------------------------------------

function boolFlag(value: string | undefined, flag: string): string | undefined | null {
  if (value === undefined) return undefined;
  const v = value.trim().toLowerCase();
  if (['true', 'yes', '1'].includes(v)) return 'true';
  if (['false', 'no', '0'].includes(v)) return 'false';
  fail(`${flag} must be true or false.`);
  return null;
}

/** --min-score: 0 to 100, or "none" (no minimum). Undefined when absent, null after an error. */
function minScoreFlag(value: string | undefined): string | undefined | null {
  if (value === undefined) return undefined;
  if (value.trim().toLowerCase() === 'none') return 'none';
  const n = intFlag(value, '--min-score', 0, 100);
  return n === null ? null : String(n);
}

function runFilterQuery(options: Record<string, any>): string | null {
  const requireValidEmail = boolFlag(options.requireEmail, '--require-email');
  const minLeadScore = minScoreFlag(options.minScore);
  if (requireValidEmail === null || minLeadScore === null) return null;
  return query({ requireValidEmail, minLeadScore });
}

function addRunFilterOptions(cmd: Command): Command {
  return cmd
    .option('--require-email <bool>', 'true: only leads with a valid email; false: all (default: the saved lead CRM filters)')
    .option('--min-score <n>', 'Minimum lead score 0 to 100, or "none" (default: the saved lead CRM filters)');
}

function filtersLine(filters: unknown): string[] {
  if (!filters) return [];
  const f = obj(filters);
  return [`Filters: ${f.requireValidEmail ? 'valid email required' : 'any email'}, minimum score ${f.minLeadScore ?? 'none'}.`];
}

/**
 * POST /workbench/runs/{runId}/crm-sync/estimate (lgp 3.5.0): the count the run sync
 * would confirm for these lead ids (all run leads without ids), with the credits,
 * the first-lead limit and the blockers. A `filters` body replaces the saved lead
 * CRM filters as a whole, so with `resolve` the GET estimate first turns the filter
 * flags (or the saved filters) into the full filters, and its fields (total,
 * crmStepRunning, ...) are kept under the POST answer.
 */
async function runSelectionEstimate(c: ApiClient, runId: string, leadIds: string[], q: string, resolve: boolean): Promise<ApiResponse> {
  const path = `/workbench/runs/${seg(runId)}/crm-sync/estimate`;
  let base: Record<string, any> = {};
  if (resolve) {
    const est = await c.get(`${path}${q}`);
    if (!est.success) return est;
    base = obj(est.data);
  }
  const res = await c.post(path, { ...(leadIds.length ? { leadIds } : {}), ...(base.filters ? { filters: base.filters } : {}) });
  if (!res.success || !resolve) return res;
  return { ...res, data: { ...base, ...obj(res.data) } };
}

function describeRunSelection(runId: string, d: Record<string, any>): string[] {
  const requested = num(d.requested) ? d.requested : null;
  const excluded = num(d.excluded) && d.excluded > 0 ? d.excluded : 0;
  const cost = readCost(obj(d.cost), 'pricePerLead');
  const firstLeadOnly = obj(d.firstLeadOnly);
  const blockers = blockerList(d.blockers);
  return [
    `Run ${runId}: ${d.leads} leads to sync${requested !== null ? `, of the ${requested} ids of --leads` : num(d.total) ? `, of the ${d.total} run leads you can see` : ''}` +
      `${excluded ? ` (${excluded} left out by the filters or your access)` : ''}${num(d.maxLeadsPerSync) ? `; at most ${d.maxLeadsPerSync} per sync` : ''}.`,
    ...filtersLine(d.filters),
    ...(d.target ? [`CRM assistant: ${assistantOf(d.target)}.`] : []),
    ...costLines(cost, 'lead'),
    ...firstLeadLine(firstLeadOnly),
    ...blockerLines(blockers, { cost, runId, maxLeads: num(firstLeadOnly.maxLeads) ? firstLeadOnly.maxLeads : undefined },
      `lgp workbench runs crm-sync start ${runId}${requested !== null ? ' --leads <the same ids>' : ''}`),
  ];
}

/** --leads of the run commands: ids without duplicates, or null (after an error). */
function runLeadIds(value: string | undefined): string[] | null {
  const leadIds = idList(value);
  if (value !== undefined && leadIds.length === 0) { fail('--leads needs at least one lead id.'); return null; }
  if (leadIds.length > MAX_IDS) { fail(`--leads has ${leadIds.length} ids; a sync takes at most ${MAX_IDS}.`); return null; }
  return leadIds;
}

export function registerRunCrmSyncCommands(runs: Command) {
  const crm = runs
    .command('crm-sync')
    .description('Send the leads of a Workbench run to your CRM through the CRM assistant (lgp 3.4.0)')
    .addHelpText('after', CRM_BILLING_HELP);

  addRunFilterOptions(
    crm
      .command('estimate <runId>')
      .description('How many of the run\'s leads the filters select, the CRM assistant, and whether the run\'s own CRM step is running (free)'),
  ).action(async (runId, options) => {
    const q = runFilterQuery(options);
    if (q === null) return;
    const res = await getClient().get(`/workbench/runs/${seg(runId)}/crm-sync/estimate${q}`);
    formatOutput(res);
    if (!res.success || jsonOutput()) return;
    const d = obj(res.data);
    console.error(`${d.leads ?? '?'} of the run's ${d.total ?? '?'} leads pass the filters (at most ${d.maxLeadsPerSync ?? MAX_IDS} per sync). CRM assistant: ${d.target ? assistantOf(d.target) : 'none set up'}.`);
    if (d.crmStepRunning) console.error('The run\'s own CRM step is syncing: wait until it ends before a sync.');
  });

  addRunFilterOptions(
    crm
      .command('estimate-leads <runId>')
      .description('The leads a sync of these run leads (all of them without --leads) would confirm, its credits, the balance, the first-lead limit and what would still block it (free; read key) (lgp 3.5.0)')
      .option('--leads <ids>', `These leads of the run, comma-separated (at most ${MAX_IDS}). Default: all run leads that pass the filters`),
  )
    .addHelpText('after', `
Same count as the sync's own confirmation: start it with
  lgp workbench runs crm-sync start <runId> [--leads <ids>] [filters]
which shows this estimate again and asks first.
${CRM_BILLING_HELP}`)
    .action(async (runId, options) => {
      const q = runFilterQuery(options);
      if (q === null) return;
      const leadIds = runLeadIds(options.leads);
      if (!leadIds) return;
      // Without filter flags the server applies the saved lead CRM filters itself.
      const res = await runSelectionEstimate(getClient(), runId, leadIds, q, q !== '');
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      if (num(res.data?.leads)) for (const line of describeRunSelection(runId, obj(res.data))) console.error(line);
    });

  crm
    .command('preview <runId>')
    .description('The message the CRM assistant would get for one lead of the run, and its values (free)')
    .requiredOption('--lead <id>', 'A lead of the run (lgp workbench runs leads <runId>)')
    .action(async (runId, options) => {
      formatOutput(await getClient().get(`/workbench/runs/${seg(runId)}/crm-sync/preview${query({ leadId: options.lead })}`));
    });

  addPaidOptions(
    addRunFilterOptions(
      crm
        .command('start <runId>')
        .description('Sync the run\'s leads that pass the filters (or the given ones). Shows the count and asks first unless --yes. Uses credits'),
    ).option('--leads <ids>', `Only these leads of the run, comma-separated (at most ${MAX_IDS})`),
    false,
  )
    .addHelpText('after', `
With --leads the count comes from the server's answer to a start confirmed with 0
leads (409 with the real count): nothing is started by it.
${CRM_BILLING_HELP}`)
    .action(async (runId, options) => {
      const q = runFilterQuery(options);
      if (q === null) return;
      const leadIds = idList(options.leads);
      if (options.leads !== undefined && leadIds.length === 0) { fail('--leads needs at least one lead id.'); return; }
      if (leadIds.length > MAX_IDS) { fail(`--leads has ${leadIds.length} ids; a sync takes at most ${MAX_IDS}.`); return; }
      const c = getClient();
      const path = `/workbench/runs/${seg(runId)}/crm-sync`;
      let balance: string | null = null;
      type RunEstimate = Record<string, any> & { leads: number };
      const res = await runPaidStart<RunEstimate>({
        yes: options.yes,
        estimateOnly: options.estimateOnly,
        estimate: async () => {
          const est = await c.get(`${path}/estimate${q}`);
          if (!est.success) return est;
          balance = await balanceLine(c);
          if (!leadIds.length) return est;
          // The estimate counts every lead that passes the filters: ask the server for the count of these ids.
          const filters = obj(est.data).filters;
          const probe = probeAsEstimate(await c.post(path, { leadIds, ...(filters ? { filters } : {}), confirmLeads: 0 }), ['LEADS_CONFIRMATION_REQUIRED'], 'leads');
          return probe.success ? { ...est, data: { ...obj(est.data), leads: probe.data.leads, leadIds: leadIds.length } } : probe;
        },
        read: (r) => (num(r.data?.leads) ? (r.data as RunEstimate) : null),
        readChanged: (r) => (num(r.details?.leads) ? { leads: r.details.leads } : null),
        changedCode: 'LEADS_CONFIRMATION_REQUIRED',
        credits: (e) => e.leads,
        amount: (e) => `${e.leads} leads`,
        describe: (e) => [
          `Run ${runId}: ${e.leads} leads to sync${num(e.total) ? ` (of the ${e.total} run leads you can see)` : ''}${e.leadIds ? `, from the ${e.leadIds} ids of --leads` : ''}.`,
          ...(e.filters ? [`Filters: ${obj(e.filters).requireValidEmail ? 'valid email required' : 'any email'}, minimum score ${obj(e.filters).minLeadScore ?? 'none'}.`] : []),
          ...(e.target ? [`CRM assistant: ${assistantOf(e.target)}.`] : []),
          'Cost: one Epsimo AI assistant thread per lead, billed to the company owner as each runs (0.5 credit per lead with Epsimo LLM AI in the December 2026 test).',
          ...(balance ? [balance] : []),
        ],
        refuse: (e) => {
          if (e.target === null) return 'No CRM assistant is set up for leads. Set it up in the app: Sell > Sync with CRM, "CRM assistant".';
          if (e.crmStepRunning) return 'The run\'s own CRM step is syncing. Wait until it ends (lgp workbench runs get <runId> --watch).';
          if (e.leads === 0) return 'No lead of this run passes the filters. Change --require-email or --min-score.';
          const max = num(e.maxLeadsPerSync) ? e.maxLeadsPerSync : MAX_IDS;
          if (e.leads > max) return `${e.leads} leads is more than the ${max} of one sync. Pick them with --leads, or raise --min-score.`;
          return null;
        },
        question: (e) => `sync ${e.leads} leads of run ${runId} to ${assistantOf(e.target)}`,
        start: (e) => c.post(path, {
          ...(leadIds.length ? { leadIds } : {}),
          ...(e.filters ? { filters: e.filters } : {}),
          confirmLeads: e.leads,
        }),
      });
      if (res?.success && !jsonOutput()) {
        if (res.data?.billingNotice) console.error(`Note: ${res.data.billingNotice}`);
        if (res.data?.jobId) console.error(`Follow it with: lgp tasks status ${res.data.jobId}`);
      }
    });
}

// ---------------------------------------------------------------------------
// lgp company-workbench crm
// ---------------------------------------------------------------------------

const MAX_COMPANIES = 500;

/** --companies: ids without duplicates, or null (after an error). */
function companyIdsFlag(value: string | undefined): string[] | null {
  const companyIds = idList(value);
  if (value !== undefined && companyIds.length === 0) { fail('--companies needs at least one id.'); return null; }
  if (companyIds.length > MAX_COMPANIES) { fail(`--companies has ${companyIds.length} ids; a sync takes at most ${MAX_COMPANIES}.`); return null; }
  return companyIds;
}

/** POST /company-workbench/crm/sync/estimate (lgp 3.5.0; read key, any member). */
function companyEstimate(c: ApiClient, companyIds: string[]): Promise<ApiResponse> {
  return c.post('/company-workbench/crm/sync/estimate', companyIds.length ? { companyIds } : {});
}

function companyCost(d: Record<string, any>): EstimateCost {
  return readCost(obj(d.cost), 'pricePerCompany');
}

function companyContext(d: Record<string, any>): BlockerContext {
  const f = obj(d.firstLeadOnly);
  return { cost: companyCost(d), maxLeads: num(f.maxLeads) ? f.maxLeads : undefined };
}

function describeCompanyEstimate(d: Record<string, any>, startHint: string | null): string[] {
  const requested = num(d.requested) ? d.requested : null;
  const excluded = num(d.excluded) && d.excluded > 0 ? d.excluded : 0;
  const scope = requested !== null
    ? ` of the ${requested} ids of --companies${excluded ? ` (${excluded} not scored yet)` : ''}`
    : Array.isArray(d.tiers) && d.tiers.length ? ` of tiers ${d.tiers.join(', ')}` : '';
  const blockers = blockerList(d.blockers);
  const lines = [
    `Company sync: ${d.companies} companies${scope}${num(d.maxCompaniesPerSync) ? `; at most ${d.maxCompaniesPerSync} per sync` : ''}.`,
    ...(obj(d.target).assistantId ? [`CRM assistant: ${assistantOf(d.target)}.`] : []),
    ...costLines(companyCost(d), 'company'),
    ...firstLeadLine(d.firstLeadOnly),
  ];
  if (startHint !== null || blockers.length) lines.push(...blockerLines(blockers, companyContext(d), startHint ?? ''));
  return lines;
}

export function registerCompanyCrmCommands(cw: Command) {
  const crm = cw
    .command('crm')
    .description('CRM sync of the Company Workbench: settings, lead CRM settings, preview and the company sync (lgp 3.4.0)')
    .addHelpText('after', `
settings       the company target: project, assistant, tiers, message template
lead-settings  the lead target of Workbench runs and Sell (own or inherited), filters, template
set needs a full-access (admin) key and an owner or admin creator.
${CRM_BILLING_HELP}`);

  const settings = crm.command('settings').description('Company CRM sync settings: project, assistant, tiers, message template');

  settings
    .command('get')
    .description('The saved settings (defaults when none are saved), the issue to fix, the connected projects and your role (free)')
    .action(async () => {
      const res = await getClient().get('/company-workbench/crm/settings');
      formatOutput(res);
      if (res.success && !jsonOutput() && res.data?.issue) {
        console.error(`To fix before a sync: ${res.data.issue === 'PROJECT_REQUIRED' ? 'choose an Epsimo AI Agents project' : res.data.issue === 'ASSISTANT_REQUIRED' ? 'choose an assistant' : res.data.issue}.`);
      }
    });

  settings
    .command('set')
    .description('Save the company CRM sync settings from a JSON file (admin key, owner or admin). Every later company sync uses them')
    .requiredOption('--file <path>', 'JSON file: the settings object, or { "settings": { ... } }. Send the whole object read with `settings get`, changed')
    .option('-y, --yes', 'Do not ask for confirmation', false)
    .addHelpText('after', `
The project must be connected to your company (403 PROJECT_NOT_CONNECTED). The
assistant is one chosen in the app; the CRM assistant itself is set up in the app.`)
    .action(async (options) => {
      const body = readJsonObjectFile(options.file);
      if (!body) return;
      if (!(await confirmDestructive('Save the Company Workbench CRM sync settings: every later company sync of the account uses them', options.yes))) return;
      formatOutput(await getClient().put('/company-workbench/crm/settings', body));
    });

  const leadSettings = crm.command('lead-settings').description('Lead CRM sync settings of Workbench runs and Sell: target, filters, message template');

  leadSettings
    .command('get')
    .description('The saved settings, the resolved target (inherited from the company settings when it has none), the default template and your role (free)')
    .action(async () => {
      const res = await getClient().get('/company-workbench/crm/lead-settings');
      formatOutput(res);
      if (res.success && !jsonOutput()) {
        const t = res.data?.target;
        console.error(t ? `Lead CRM target: ${assistantOf(t)}${t.inherited ? ' (inherited from the company CRM settings)' : ''}.` : 'No lead CRM target: set one, or set the company CRM settings it inherits.');
      }
    });

  leadSettings
    .command('set')
    .description('Save the lead CRM sync settings from a JSON file (admin key, owner or admin). Every later run and Sell sync uses them')
    .requiredOption('--file <path>', 'JSON file: the settings object, or { "settings": { ... } } (projectId/assistantId or null to inherit, filters, instruction, updateChangedFields, recordUrlTemplate)')
    .option('-y, --yes', 'Do not ask for confirmation', false)
    .addHelpText('after', `
The CRM assistant setup summary and the custom (MCP) CRM target stay as saved by the
app: this command cannot change them, nor lift the first-lead limit of a custom CRM.`)
    .action(async (options) => {
      const body = readJsonObjectFile(options.file);
      if (!body) return;
      const s = obj(body.settings && typeof body.settings === 'object' ? body.settings : body);
      if ('customCrm' in s || 'assistantSetup' in s) console.error('Note: customCrm and assistantSetup in the file are ignored; the saved ones are kept.');
      if (!(await confirmDestructive('Save the lead CRM sync settings: every later Workbench run and Sell sync uses them', options.yes))) return;
      formatOutput(await getClient().put('/company-workbench/crm/lead-settings', body));
    });

  crm
    .command('preview')
    .description('The message the CRM assistant would get for one Company Workbench company, and its values (free)')
    .requiredOption('--company <id>', 'A Company Workbench company id (lgp company-workbench companies list)')
    .action(async (options) => {
      formatOutput(await getClient().get(`/company-workbench/crm/sync/preview${query({ companyId: options.company })}`));
    });

  crm
    .command('estimate')
    .description('The companies a sync would confirm, its credits, the balance, the first-lead limit and what would still block it (free; read key, any member) (lgp 3.5.0)')
    .option('--companies <ids>', `Comma-separated company ids, at most ${MAX_COMPANIES}. Default: the scored companies of the saved tiers`)
    .addHelpText('after', `
Same count as the sync's own confirmation: start it with
  lgp company-workbench crm sync [--companies <ids>]
which shows this estimate again and asks first (owner or admin).
${CRM_BILLING_HELP}`)
    .action(async (options) => {
      const companyIds = companyIdsFlag(options.companies);
      if (!companyIds) return;
      const res = await companyEstimate(getClient(), companyIds);
      formatOutput(res);
      if (!res.success || jsonOutput() || !num(res.data?.companies)) return;
      for (const line of describeCompanyEstimate(obj(res.data), `lgp company-workbench crm sync${companyIds.length ? ' --companies <the same ids>' : ''}`)) console.error(line);
    });

  addPaidOptions(
    crm
      .command('sync')
      .description('Send the scored companies (the given ones, else those of the saved tiers) to your CRM. Shows the count and asks first unless --yes. Owner or admin; uses credits')
      .option('--companies <ids>', `Comma-separated company ids, at most ${MAX_COMPANIES}. Default: the scored companies of the saved tiers`),
    false,
  )
    .addHelpText('after', `
The count comes from the server's answer to a sync confirmed with 0 companies (409
COMPANIES_CONFIRMATION_REQUIRED with the real count): nothing is started by it.
${CRM_BILLING_HELP}`)
    .action(async (options) => {
      const companyIds = idList(options.companies);
      if (options.companies !== undefined && companyIds.length === 0) { fail('--companies needs at least one id.'); return; }
      if (companyIds.length > MAX_COMPANIES) { fail(`--companies has ${companyIds.length} ids; a sync takes at most ${MAX_COMPANIES}.`); return; }
      const c = getClient();
      const scope = companyIds.length ? { companyIds } : {};
      let saved: Record<string, any> = {};
      let balance: string | null = null;
      type CompanyEstimate = Record<string, any> & { companies: number };
      const res = await runPaidStart<CompanyEstimate>({
        yes: options.yes,
        estimateOnly: options.estimateOnly,
        estimate: async () => {
          const s = await c.get('/company-workbench/crm/settings');
          if (s.success) saved = obj(s.data);
          balance = await balanceLine(c);
          return probeAsEstimate(await c.post('/company-workbench/crm/sync', { ...scope, confirmCompanies: 0 }), ['COMPANIES_CONFIRMATION_REQUIRED'], 'companies');
        },
        read: (r) => (num(r.data?.companies) ? (r.data as CompanyEstimate) : null),
        readChanged: (r) => (num(r.details?.companies) ? { companies: r.details.companies } : null),
        changedCode: 'COMPANIES_CONFIRMATION_REQUIRED',
        credits: (e) => e.companies,
        amount: (e) => `${e.companies} companies`,
        describe: (e) => {
          const st = obj(saved.settings);
          return [
            `Company sync: ${e.companies} companies${companyIds.length ? ` of the ${companyIds.length} ids of --companies` : Array.isArray(st.tiers) ? ` of tiers ${st.tiers.join(', ')}` : ''}.`,
            ...(st.assistantId ? [`CRM assistant: ${assistantOf(st)}.`] : []),
            'Cost: one Epsimo AI assistant thread per company, billed to the company owner as each runs.',
            ...(balance ? [balance] : []),
          ];
        },
        refuse: (e) => (e.companies === 0 ? 'There is no company to sync. Score them first: lgp company-workbench run' : null),
        question: (e) => `sync ${e.companies} companies to ${assistantOf(obj(saved.settings))}`,
        start: (e) => c.post('/company-workbench/crm/sync', { ...scope, confirmCompanies: e.companies }),
      });
      if (res?.success && !jsonOutput()) {
        if (res.data?.billingNotice) console.error(`Note: ${res.data.billingNotice}`);
        if (res.data?.jobId) console.error(`Follow it with: lgp tasks status ${res.data.jobId}`);
      }
    });
}
