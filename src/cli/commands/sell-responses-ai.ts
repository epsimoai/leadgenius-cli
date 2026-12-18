import { randomUUID } from 'crypto';
import { Command } from 'commander';
import type { ApiClient, ApiResponse } from '../../core/api.js';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { BUY_CREDITS_MESSAGE, fail } from '../utils.js';
import { PAID_NOTICE, list, query, seg, sleep } from '../cmd-helpers.js';
import { confirmDestructive } from '../secrets.js';
import { runPaidStart } from '../paid-start.js';

// Sell > Responses: Epsimo AI classify and suggested replies (lgp 3.9.0). Routes under
// /api/automation (server: src/lib/automation/sellRoutes.server.ts in the LeadGenius repo,
// which runs the web-app handlers; docs: docs/automation-api/26_Sell_Responses.md):
//   POST /sell/responses/price                 lgp sell responses price          (read, free)
//   POST /sell/responses/classify              lgp sell responses classify       (write, paid)
//   GET  /sell/responses/classify?batch=       lgp sell responses classify-status (read; applies the labels)
//   POST /sell/responses/{id}/draft            lgp sell responses draft          (write, paid)
//   GET  /sell/responses/{id}/draft            lgp sell responses draft-get      (read)
// Paid with the company owner's Epsimo AI credits: 0.5 credit per "Epsimo AI Responses" thread,
// one thread per 25 replies for a classification, one thread per conversation for suggested
// replies (requests 2 to 20 included). The price comes first; the start sends it back as
// confirmCredits, and a changed price answers 409 CREDITS_CONFIRMATION_REQUIRED with the new
// quote in details.quote (the same flow as the CRM syncs, paid-start.ts). Nothing is sent to a
// prospect: a suggested reply is printed as text to copy into the platform.

const CHANGED = 'CREDITS_CONFIRMATION_REQUIRED';
const REQUEST_ID = /^[A-Za-z0-9-]{8,48}$/;
const MODES = ['batch', 'single'];
const MAX_IDS = 100;
const PAGE = 50;
/** Batch ids per status read (server limit). */
const BATCHES_PER_READ = 4;
const INSTRUCTIONS_MAX = 1000;
const UNAVAILABLE = 'Epsimo AI could not answer right now. Try again in a moment.';

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {});
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A quote of POST /sell/responses/price (or details.quote of a 409). */
interface Quote {
  credits: number;
  threads: number;
  replies: number | null;
  remaining: number | null;
  insufficient: boolean;
  checkUnavailable: boolean;
  model: string | null;
  billingNotice: string | null;
}

function readQuote(raw: unknown): Quote | null {
  const q = obj(raw);
  if (!num(q.credits)) return null;
  return {
    credits: q.credits,
    threads: num(q.threads) ? q.threads : 1,
    replies: num(q.replies) ? q.replies : null,
    remaining: num(q.remaining) ? q.remaining : null,
    insufficient: q.insufficient === true,
    checkUnavailable: q.checkUnavailable === true,
    model: typeof q.model === 'string' ? q.model : null,
    billingNotice: typeof q.billingNotice === 'string' ? q.billingNotice : null,
  };
}

const changedQuote = (res: ApiResponse): Quote | null => readQuote(obj(res.details).quote);

function requestIdFlag(value: string | undefined): string | null {
  if (value === undefined) return randomUUID();
  if (!REQUEST_ID.test(value)) { fail('--request-id must be 8 to 48 letters, digits or hyphens.'); return null; }
  return value;
}

function intervalMs(value: string): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) { fail('--interval must be a positive number of seconds.'); return null; }
  return n * 1000;
}

function costLines(q: Quote): string[] {
  const lines = [`Cost: ${q.credits} credits (${plural(q.threads, 'Epsimo AI Responses thread')}${q.model ? `, ${q.model}` : ''}), billed to the company owner.`];
  if (q.remaining !== null) lines.push(`Company owner's credits left: ${q.remaining}${q.checkUnavailable ? ' (the balance could not be checked)' : ''}.`);
  if (q.billingNotice) lines.push(`Note: ${q.billingNotice}`);
  return lines;
}

function skippedText(skipped: unknown): string {
  const s = obj(skipped);
  const parts = [
    num(s.labelled) && s.labelled ? `${s.labelled} already labelled` : '',
    num(s.teamLabel) && s.teamLabel ? `${s.teamLabel} labelled by your team` : '',
    num(s.optedOut) && s.optedOut ? `${s.optedOut} opted out` : '',
    num(s.noText) && s.noText ? `${s.noText} without reply text` : '',
    num(s.notFound) && s.notFound ? `${s.notFound} not found` : '',
  ].filter(Boolean);
  return parts.length ? `Left out: ${parts.join(', ')}.` : '';
}

/**
 * The conversations to classify: --ids, or the unlabelled conversations of the client's inbox
 * (newest first, up to 100), as the Classify button of the inbox does. Null after an error.
 */
async function conversationIds(c: ApiClient, o: Record<string, any>): Promise<string[] | null> {
  if (o.ids !== undefined) {
    const ids = [...new Set(list(o.ids))];
    if (ids.length === 0) { fail('--ids needs at least one conversation id.'); return null; }
    if (ids.length > MAX_IDS) { fail(`Classify at most ${MAX_IDS} conversations at a time.`); return null; }
    if (o.mode === 'single' && ids.length !== 1) { fail('--mode single takes one conversation (--ids <id>).'); return null; }
    return ids;
  }
  if (o.mode === 'single') { fail('--mode single needs --ids <conversationId>.'); return null; }
  const ids: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_IDS / PAGE; page += 1) {
    const res = await c.get(`/sell/responses${query({ clientId: o.client, intent: 'none', cursor })}`);
    if (!res.success) { formatOutput(res); return null; }
    const rows = Array.isArray(res.data?.conversations) ? res.data.conversations : [];
    for (const r of rows) if (r && typeof r.id === 'string' && !r.intent && ids.length < MAX_IDS) ids.push(r.id);
    cursor = typeof res.data?.nextCursor === 'string' && res.data.nextCursor ? res.data.nextCursor : undefined;
    if (!cursor || ids.length >= MAX_IDS) break;
  }
  return ids;
}

function oneOf(value: string | undefined, allowed: string[], flag: string): boolean {
  if (value === undefined || allowed.includes(value)) return true;
  fail(`${flag} must be one of ${allowed.join(', ')}.`);
  return false;
}

// ---------------------------------------------------------------------------
// Classification status
// ---------------------------------------------------------------------------

interface BatchState {
  id: string;
  state: string;
  count?: number;
  applied?: { updated?: number; optedOut?: number; skipped?: number; dropped?: number };
  code?: string;
  message?: string;
}

async function readBatches(c: ApiClient, ids: string[]): Promise<ApiResponse> {
  const out: BatchState[] = [];
  for (let i = 0; i < ids.length; i += BATCHES_PER_READ) {
    const res = await c.get(`/sell/responses/classify${query({ batch: ids.slice(i, i + BATCHES_PER_READ).join(',') })}`);
    if (!res.success) return res;
    out.push(...(Array.isArray(res.data?.batches) ? res.data.batches : []));
  }
  return { success: true, data: { done: out.every((b) => b.state !== 'pending'), batches: out } };
}

async function waitBatches(c: ApiClient, ids: string[], everyMs: number, maxMs = 7 * 60_000): Promise<ApiResponse> {
  const started = Date.now();
  for (;;) {
    const res = await readBatches(c, ids);
    if (!res.success || res.data?.done || Date.now() - started >= maxMs) return res;
    await sleep(everyMs);
  }
}

function summarize(batches: BatchState[]): string[] {
  const sum = (k: 'updated' | 'optedOut') => batches.reduce((n, b) => n + (num(b.applied?.[k]) ? (b.applied![k] as number) : 0), 0);
  const updated = sum('updated');
  const optedOut = sum('optedOut');
  const failed = batches.filter((b) => b.state === 'failed');
  const pending = batches.filter((b) => b.state === 'pending');
  const lines: string[] = [];
  if (updated + optedOut > 0 || (failed.length === 0 && pending.length === 0)) lines.push(`Epsimo AI labelled ${plural(updated + optedOut, 'conversation')}.`);
  if (optedOut > 0) lines.push(`${plural(optedOut, 'contact')} asked not to be contacted again and ${optedOut === 1 ? 'was' : 'were'} opted out (an owner or admin can undo it in the app).`);
  if (failed.length > 0) {
    lines.push(`${failed[0].message || UNAVAILABLE} (${plural(failed.length, 'batch', 'batches')}: ${failed.map((b) => b.code ?? 'FAILED').join(', ')})`);
    lines.push('Try again from the app (Sell > Responses): it resends the batch on the thread already charged, with no new charge.');
  }
  if (pending.length > 0) lines.push(`${plural(pending.length, 'batch', 'batches')} still running. Check again: lgp sell responses classify-status ${pending.map((b) => b.id).join(',')}`);
  return lines;
}

function printBatches(res: ApiResponse): void {
  if (!res.success || jsonOutput()) { formatOutput(res); return; }
  const batches: BatchState[] = Array.isArray(res.data?.batches) ? res.data.batches : [];
  for (const line of summarize(batches)) console.error(line);
  if (batches.some((b) => b.state === 'failed')) process.exitCode = 1;
  formatOutput({ success: true, data: batches.map((b) => ({ id: b.id, state: b.state, count: b.count, updated: b.applied?.updated, optedOut: b.applied?.optedOut, code: b.code })) });
}

// ---------------------------------------------------------------------------
// Suggested replies
// ---------------------------------------------------------------------------

async function waitDraft(c: ApiClient, id: string, everyMs: number, maxMs = 6 * 60_000): Promise<ApiResponse> {
  const started = Date.now();
  for (;;) {
    const res = await c.get(`/sell/responses/${seg(id)}/draft`);
    if (!res.success || !res.data?.pending || Date.now() - started >= maxMs) return res;
    await sleep(everyMs);
  }
}

/** After a failed draft request: when Epsimo AI did not answer, asking again reuses the thread. */
function askAgainHint(res: ApiResponse, id: string): void {
  if (res.code === 'EPSIMO_UNAVAILABLE' || res.code === 'NO_ANSWER' || res.code === 'ANSWER_UNREADABLE' || res.code === 'AI_UNAVAILABLE') {
    console.error(`Ask again: lgp sell responses draft ${id} (the same thread, no new charge).`);
  }
}

/** Prints a draft answer (POST or GET): the text on stdout, the state on stderr. */
function printDraft(res: ApiResponse, id: string): void {
  if (!res.success) {
    formatOutput(res);
    askAgainHint(res, id);
    return;
  }
  if (jsonOutput()) { formatOutput(res); return; }
  const d = obj(res.data);
  if (d.failed) {
    console.error(`${obj(d.failed).message || UNAVAILABLE} Ask again: lgp sell responses draft ${id} (the same thread, no new charge).`);
    process.exitCode = 1;
    return;
  }
  if (d.pending) {
    console.error(`Epsimo AI is still writing the suggested reply. Read it later: lgp sell responses draft-get ${id}`);
    return;
  }
  const draft = obj(d.draft);
  if (typeof draft.body !== 'string' || !draft.body) {
    console.error(d.stalled ? `Epsimo AI did not answer in time. Ask again: lgp sell responses draft ${id}` : 'No suggested reply yet for this conversation.');
    return;
  }
  if (typeof draft.subject === 'string' && draft.subject) console.log(`Subject: ${draft.subject}\n`);
  console.log(draft.body);
  const t = obj(d.thread);
  const charged = num(d.charged) ? d.charged : null;
  const left = num(t.runsIncluded) && num(t.userMessages) ? t.runsIncluded - (t.userMessages % t.runsIncluded) : null;
  console.error(
    `\nSuggested reply by Epsimo AI${charged !== null ? ` (${charged ? `${charged} credits` : 'included'})` : ''}. Nothing was sent: edit it, then copy it into the platform.` +
      (left !== null ? ` ${plural(left, 'request')} left in this conversation's thread before the next charge.` : ''),
  );
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

const PAID_HELP = `
Paid with the company owner's Epsimo AI credits (one "Epsimo AI Responses" thread per 25 replies,
0.5 credit each at the current price). The price comes first and is asked for confirmation
(--yes skips the question). When the price changed before the start, the server answers 409
CREDITS_CONFIRMATION_REQUIRED with the new price: lgp shows it and asks again (--yes resends it
only when it is not higher). Platform labels stay free. Nothing is sent to a prospect.`;

/** `lgp sell responses price|classify|classify-status|draft|draft-get` (lgp 3.9.0). */
export function registerSellResponsesAiCommands(responses: Command) {
  responses
    .command('price')
    .description('The price of Epsimo AI: a classification (--client) or the next suggested reply (--conversation). Free')
    .option('-c, --client <id>', "Client id, or __none__ (classification)")
    .option('--ids <ids>', 'Comma-separated conversation ids (default: the unlabelled conversations of the inbox, up to 100)')
    .option('--mode <mode>', 'batch (default: unlabelled only) or single (one conversation; may replace a platform label)')
    .option('--conversation <id>', 'A conversation: the price of its next suggested reply')
    .action(async (o) => {
      if (!oneOf(o.mode, MODES, '--mode')) return;
      if (!!o.client === !!o.conversation) return fail('Give --client (a classification) or --conversation (a suggested reply).');
      const c = getClient();
      if (o.conversation) {
        const res = await c.post('/sell/responses/price', { conversationId: o.conversation });
        formatOutput(res);
        if (!res.success || jsonOutput()) return;
        const q = readQuote(res.data?.quote);
        if (res.data?.pending) console.error('Epsimo AI is still writing the last suggested reply of this conversation.');
        else if (!q) console.error('The next suggested reply is included in this conversation\'s Epsimo AI thread: no charge.');
        else for (const line of costLines(q)) console.error(line);
        return;
      }
      const ids = await conversationIds(c, o);
      if (ids === null) return;
      if (ids.length === 0) { console.error('No unlabelled conversation to classify for this client.'); return; }
      const res = await c.post('/sell/responses/price', { clientId: o.client, conversationIds: ids, ...(o.mode ? { mode: o.mode } : {}) });
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      const q = readQuote(res.data?.quote);
      const eligible = num(res.data?.eligible) ? res.data.eligible : 0;
      console.error(`${plural(eligible, 'reply', 'replies')} to classify with Epsimo AI.${skippedText(res.data?.skipped) ? ` ${skippedText(res.data?.skipped)}` : ''}`);
      if (q) for (const line of costLines(q)) console.error(line);
    });

  responses
    .command('classify')
    .description("Label a client's replies with Epsimo AI: shows the price and asks first unless --yes. Uses Epsimo AI credits of the company owner")
    .requiredOption('-c, --client <id>', "Client id, or __none__")
    .option('--ids <ids>', 'Comma-separated conversation ids (default: the unlabelled conversations of the inbox, up to 100)')
    .option('--mode <mode>', 'batch (default: unlabelled only) or single (one conversation; may replace a platform label)')
    .option('-y, --yes', 'Start without asking (the server still checks the price)', false)
    .option('--estimate-only', 'Print the price and stop (free)', false)
    .option('--no-wait', 'Do not wait for the labels (read them later with classify-status, which applies them)')
    .option('--interval <seconds>', 'Seconds between status reads while waiting', '5')
    .option('--request-id <id>', 'Idempotency id, 8 to 48 letters, digits or hyphens (default: a new one). A repeat with the same id reuses its batches')
    .addHelpText('after', PAID_HELP)
    .action(async (o) => {
      if (!oneOf(o.mode, MODES, '--mode')) return;
      const requestId = requestIdFlag(o.requestId);
      if (!requestId) return;
      const every = intervalMs(o.interval);
      if (every === null) return;
      const c = getClient();
      const ids = await conversationIds(c, o);
      if (ids === null) return;
      if (ids.length === 0) { console.error('No unlabelled conversation to classify for this client.'); return; }
      const body = { clientId: o.client, conversationIds: ids, ...(o.mode ? { mode: o.mode } : {}) };
      let eligible = 0;
      let announced = false;
      const res = await runPaidStart<Quote & { eligible: number }>({
        yes: o.yes,
        estimateOnly: o.estimateOnly,
        estimate: () => c.post('/sell/responses/price', body),
        read: (r) => {
          eligible = num(r.data?.eligible) ? r.data.eligible : 0;
          const q = readQuote(r.data?.quote);
          return q ? { ...q, eligible } : { credits: 0, threads: 0, replies: 0, remaining: null, insufficient: false, checkUnavailable: false, model: null, billingNotice: null, eligible };
        },
        readChanged: (r) => {
          const q = changedQuote(r);
          return q ? { ...q, eligible: q.replies ?? eligible } : null;
        },
        changedCode: CHANGED,
        credits: (e) => e.credits,
        amount: (e) => `${e.credits} credits`,
        describe: (e, r) => [
          `Classify ${plural(e.eligible, 'reply', 'replies')} of client ${o.client} with Epsimo AI.${skippedText(r.data?.skipped ?? r.details?.skipped) ? ` ${skippedText(r.data?.skipped ?? r.details?.skipped)}` : ''}`,
          ...(e.eligible > 0 ? costLines(e) : []),
        ],
        refuse: (e) => {
          if (e.eligible === 0) return 'Nothing to classify: these conversations are labelled, opted out or have no reply text.';
          if (e.insufficient) return `The company owner's credits do not cover this classification (${e.credits} needed${e.remaining !== null ? `, ${e.remaining} left` : ''}). ${BUY_CREDITS_MESSAGE}`;
          return null;
        },
        question: (e) => `classify ${plural(e.eligible, 'reply', 'replies')} with Epsimo AI for ${e.credits} credits`,
        start: (e) => {
          if (!announced) {
            console.error(`requestId ${requestId}: if this start is interrupted, run it again with --request-id ${requestId} to reuse the same batches.`);
            announced = true;
          }
          return c.post('/sell/responses/classify', { ...body, requestId, confirmCredits: e.credits });
        },
        printSuccess: false,
      });
      if (!res?.success) return;
      const batchIds: string[] = (Array.isArray(res.data?.batches) ? res.data.batches : []).map((b: any) => b?.id).filter((v: unknown): v is string => typeof v === 'string');
      if (!o.wait || batchIds.length === 0) {
        formatOutput(res);
        if (batchIds.length && !jsonOutput()) console.error(`Read and apply the labels with: lgp sell responses classify-status ${batchIds.join(',')} --wait`);
        return;
      }
      if (!jsonOutput()) console.error(`Epsimo AI is classifying ${plural(num(res.data?.replies) ? res.data.replies : eligible, 'reply', 'replies')}...`);
      const status = await waitBatches(c, batchIds, every);
      if (jsonOutput()) formatOutput(status.success ? { success: true, data: { start: res.data, status: status.data } } : status);
      else printBatches(status);
    });

  responses
    .command('classify-status <batchIds>')
    .description('The batches of an Epsimo AI classification: pending, done (the labels are applied) or failed. Free')
    .option('-w, --wait', 'Read again until every batch is done or failed', false)
    .option('--interval <seconds>', 'Seconds between reads with --wait', '5')
    .action(async (batchIds: string, o) => {
      const ids = [...new Set(list(batchIds))];
      if (ids.length === 0) return fail('Give the batch ids from lgp sell responses classify (comma-separated).');
      const c = getClient();
      if (o.wait) {
        const every = intervalMs(o.interval);
        if (every === null) return;
        printBatches(await waitBatches(c, ids, every));
        return;
      }
      printBatches(await readBatches(c, ids));
    });

  responses
    .command('draft <conversationId>')
    .description('A suggested reply by Epsimo AI, printed as text (nothing is sent). The first one opens the thread: price and confirmation unless --yes')
    .option('-i, --instructions <text>', `What the reply should say, or what to change in the last suggestion (${INSTRUCTIONS_MAX} characters at most)`)
    .option('-y, --yes', 'Start without asking (the server still checks the price)', false)
    .option('--estimate-only', 'Print the price and stop (free)', false)
    .option('--no-wait', 'Do not wait for the text (read it later with draft-get)')
    .option('--interval <seconds>', 'Seconds between reads while waiting', '3')
    .option('--request-id <id>', 'Idempotency id, 8 to 48 letters, digits or hyphens (default: a new one)')
    .addHelpText('after', `
The first suggested reply of a conversation opens its "Epsimo AI Responses" thread (0.5 credit at
the current price, paid by the company owner); the next 20 requests of that conversation are
included, without a question. When Epsimo AI could not answer, ask again: it reuses the same
thread, with no new charge. Nothing is sent to the prospect: copy the text into the platform.`)
    .action(async (id: string, o) => {
      if (o.instructions !== undefined && o.instructions.length > INSTRUCTIONS_MAX) return fail(`--instructions is limited to ${INSTRUCTIONS_MAX} characters.`);
      const requestId = requestIdFlag(o.requestId);
      if (!requestId) return;
      const every = intervalMs(o.interval);
      if (every === null) return;
      const c = getClient();
      const extra = o.instructions?.trim() ? { instructions: o.instructions.trim() } : {};
      const priced = await c.post('/sell/responses/price', { conversationId: id });
      if (!priced.success) { formatOutput(priced); return; }
      if (priced.data?.pending) {
        console.error(`Epsimo AI is still writing the last suggested reply. Read it: lgp sell responses draft-get ${id}`);
        return;
      }
      let res: ApiResponse | null;
      let printed = false;
      if (!readQuote(priced.data?.quote)) {
        if (!jsonOutput()) console.error("Included in this conversation's Epsimo AI thread: no charge.");
        if (o.estimateOnly) { formatOutput(priced); return; }
        res = await c.post(`/sell/responses/${seg(id)}/draft`, { requestId, ...extra });
        // The block of 20 ended in between: the server asks for the price.
        if (!res.success && res.code === CHANGED && changedQuote(res)) {
          const q = changedQuote(res)!;
          for (const line of costLines(q)) console.error(line);
          if (!(await confirmDestructive(`${PAID_NOTICE}: this request starts a new block of 20 for ${q.credits} credits`, o.yes))) return;
          res = await c.post(`/sell/responses/${seg(id)}/draft`, { requestId, confirmCredits: q.credits, ...extra });
        }
      } else {
        printed = true; // runPaidStart prints a refused or failed start itself
        res = await runPaidStart<Quote>({
          yes: o.yes,
          estimateOnly: o.estimateOnly,
          estimate: async () => priced,
          read: (r) => readQuote(r.data?.quote),
          readChanged: changedQuote,
          changedCode: CHANGED,
          credits: (q) => q.credits,
          describe: (q, r) => [
            obj(r.data).reason === 'next_block'
              ? `This request starts a new block of 20 in conversation ${id}'s Epsimo AI thread.`
              : `The first suggested reply opens conversation ${id}'s Epsimo AI thread; the next 20 requests are included.`,
            ...costLines(q),
          ],
          refuse: (q) => (q.insufficient ? `The company owner's credits do not cover this (${q.credits} needed${q.remaining !== null ? `, ${q.remaining} left` : ''}). ${BUY_CREDITS_MESSAGE}` : null),
          question: (q) => `ask Epsimo AI for a suggested reply to conversation ${id} for ${q.credits} credits`,
          start: (q) => c.post(`/sell/responses/${seg(id)}/draft`, { requestId, confirmCredits: q.credits, ...extra }),
          printSuccess: false,
        });
      }
      if (!res) return;
      if (!res.success) {
        if (!printed) formatOutput(res);
        askAgainHint(res, id);
        return;
      }
      if (res.data?.pending && o.wait) {
        if (!jsonOutput()) console.error('Epsimo AI is writing the suggested reply...');
        const read = await waitDraft(c, id, every);
        printDraft(read.success ? { ...read, data: { ...obj(read.data), charged: res.data?.charged } } : read, id);
        return;
      }
      printDraft(res, id);
    });

  responses
    .command('draft-get <conversationId>')
    .description('The latest Epsimo AI suggested reply of a conversation (text only), or its state. Free')
    .action(async (id: string) => {
      printDraft(await getClient().get(`/sell/responses/${seg(id)}/draft`), id);
    });
}
