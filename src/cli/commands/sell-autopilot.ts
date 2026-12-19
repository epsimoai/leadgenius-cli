import { Command } from 'commander';
import { ApiClient } from '../../core/api.js';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { fail, renderTable } from '../utils.js';
import { intFlag, query, seg } from '../cmd-helpers.js';

// Sell > Engagement autopilot (lgp 3.12.0; autopilot design decision 26: read, pause and
// resume only). Routes under /api/automation (server: src/lib/automation/sellRoutes.server.ts
// in the LeadGenius repo, which runs the web-app handlers of
// src/lib/autopilot/autopilotRoutes.server.ts; docs: docs/automation-api/29_Sell_Autopilot.md):
//   GET  /sell/autopilot/runs                                lgp sell autopilot runs list [--scope mine|company]
//   GET  /sell/autopilot/runs/{id}                           lgp sell autopilot runs get <runId> [--tz <IANA>]
//   GET  /sell/autopilot/runs/{id}/leads                     lgp sell autopilot leads list <runId> [--filter] [--page] [--tz]
//   GET  /sell/autopilot/actions                             lgp sell autopilot actions [--tz <IANA>]
//   POST /sell/autopilot/runs/{id}/pause                     lgp sell autopilot runs pause <runId>
//   POST /sell/autopilot/runs/{id}/resume                    lgp sell autopilot runs resume <runId>
//   POST /sell/autopilot/runs/{id}/leads/{leadId}/pause      lgp sell autopilot leads pause <runId> <leadId>
//   POST /sell/autopilot/runs/{id}/leads/{leadId}/resume     lgp sell autopilot leads resume <runId> <leadId>
// All free; nothing sends. The answers hold no message text and no contact identifier, and the
// tables print none. Starting a run, the settings, Pause all, playbooks, step assistants and
// prompts, Test on one lead, the approvals of Your actions (Approve, Mark as done, Skip), the
// lead panel, Change date, removing a lead and the mailbox stay in the app (contract notExposed
// sell.autopilot.*).

export const SCOPES = ['mine', 'company'];
export const SHEET_FILTERS = ['all', 'turn', 'replied', 'today'];

/** Agenda items printed by `runs get` (the JSON answer has them all, 500 at most). */
export const AGENDA_SHOWN = 10;

export const AUTOPILOT_PAGE = 'Sell > Engagement autopilot';

export const AUTOPILOT_WEB_ONLY = [
  'Web only (in the app, Sell > Engagement autopilot): starting a run (simulation',
  'or live), the settings of Playbook and autonomy (Turn on autopilot, pacing,',
  'caps, automatic replies, booking link, credit cap), Pause all and Resume all,',
  'playbooks, step assistants and their prompts, Test on one lead, and Your',
  'actions: Approve, Mark as done and Skip. The CLI reads runs and pauses or',
  'resumes one run or one lead; it sends nothing and prints no message text.',
].join('\n');

const FILTER_LABELS: Record<string, string> = { all: 'all leads', turn: 'your turn', replied: 'replied', today: 'an action today' };

function oneOf(value: string | undefined, allowed: string[], flag: string): boolean {
  if (value === undefined || allowed.includes(value)) return true;
  fail(`${flag} must be one of ${allowed.join(', ')}.`);
  return false;
}

/** True when Intl knows the IANA time zone. */
export function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** --tz: undefined when absent, null (after an error) when Intl does not know it. */
function tzFlag(value: string | undefined): string | undefined | null {
  if (value === undefined) return undefined;
  const tz = value.trim();
  if (!tz || !validTimeZone(tz)) {
    fail('--tz must be an IANA time zone, for example Europe/Paris, America/New_York or UTC.');
    return null;
  }
  return tz;
}

/** An argument id, trimmed; null (after an error) when empty. */
function idArg(value: string, what: string, from: string): string | null {
  const id = String(value ?? '').trim();
  if (!id) {
    fail(`Give the ${what} (from \`${from}\`).`);
    return null;
  }
  return id;
}

/** "2026-12-21 10:42" in the time zone (the machine's when none); '' when absent. */
export function when(iso: unknown, timeZone?: string): string {
  if (typeof iso !== 'string' || !iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  try {
    const parts: Record<string, string> = {};
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    for (const p of fmt.formatToParts(new Date(t))) parts[p.type] = p.value;
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
  } catch {
    return iso;
  }
}

/** running, paused (by a person | Pause all | reason) or done. */
export function runStateText(run: any): string {
  const state = run?.state ?? '?';
  if (state !== 'paused') return state;
  const reason = run?.pausedReason;
  if (reason === 'user') return 'paused (by a person)';
  if (reason === 'company') return 'paused (Pause all)';
  return reason ? `paused (${reason})` : 'paused';
}

/** client_id -> clientName from GET /clients; empty when it cannot be read (the table then shows the id). */
async function clientNames(client: ApiClient): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  try {
    const res: any = await client.get('/clients');
    const rows = res?.success ? (Array.isArray(res.data) ? res.data : Array.isArray(res.data?.items) ? res.data.items : []) : [];
    for (const c of rows) {
      if (c && typeof c.client_id === 'string' && typeof c.clientName === 'string' && c.clientName) names.set(c.client_id, c.clientName);
    }
  } catch {
    // Names are a convenience: the ids are shown instead.
  }
  return names;
}

/** `runs list` table rows: run id, name, client, mode, state, leads, active, started. */
export function runRows(runs: any[], names: Map<string, string> = new Map()): any[][] {
  return runs.map((r: any) => [
    r?.id ?? '',
    r?.name ?? '',
    (r?.clientId && names.get(r.clientId)) || r?.clientId || '',
    r?.mode ?? '',
    runStateText(r),
    r?.leadCount ?? 0,
    r?.activeCount ?? 0,
    when(r?.startedAt),
  ]);
}

/** Company switches of the runs list: autopilot off, Pause all on, first run must be a simulation. */
function companyLines(d: any): string[] {
  const lines: string[] = [];
  if (d?.enabled === false) lines.push(`Autopilot is turned off for the company: an owner or admin turns it on in the app (${AUTOPILOT_PAGE} > Playbook and autonomy).`);
  if (d?.pausedAll) lines.push('Pause all is on for the company: nothing is sent until an owner or admin clicks Resume all in the app.');
  if (d?.canStart && d?.simulationRequired) lines.push('Your next run must be a simulation (the first run of each user).');
  return lines;
}

const count = (n: unknown) => (typeof n === 'number' ? n : 0);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The status bar of a run: LinkedIn, emails and credits today, next action. */
export function statusBarLines(status: any, timeZone?: string): string[] {
  const lines: string[] = [];
  const li = status?.linkedin;
  if (li && typeof li === 'object') {
    const caps = li.caps ?? {};
    lines.push(`LinkedIn today: ${count(li.invites)} of ${caps.invites ?? '?'} invitations, ${count(li.dms)} of ${caps.dms ?? '?'} messages, ${count(li.lookups)} of ${caps.lookups ?? '?'} profile lookups`);
  } else {
    lines.push('LinkedIn today: not shown (not your run, or your LinkedIn account could not be read)');
  }
  const em = status?.emails;
  if (em && typeof em === 'object') lines.push(`Emails today: ${count(em.sent)} of ${em.cap ?? '?'} sent by this run`);
  const cr = status?.credits;
  if (cr && typeof cr === 'object') lines.push(`Credits today: ${count(cr.used)} of ${cr.cap ?? '?'} (the company's autopilot)`);
  const next = status?.nextAction;
  lines.push(next && typeof next === 'object' ? `Next action: ${next.label ?? '?'}${next.name ? `, ${next.name}` : ''}${next.at ? `, ${when(next.at, timeZone)}` : ''}` : 'Next action: none planned');
  return lines;
}

/** The summary lines of `runs get`. */
export function runSummaryLines(d: any, names: Map<string, string> = new Map()): string[] {
  const run = d?.run ?? {};
  const tz = typeof d?.timeZone === 'string' ? d.timeZone : 'UTC';
  const c = d?.counts ?? {};
  const playbook = run.playbookName ? `${run.playbookName}${run.playbookVersion ? ` v${run.playbookVersion}` : ''}` : '';
  const lines = [
    `Run: ${run.name ?? '(no name)'} (${run.id ?? '?'})`,
    `Client: ${(run.clientId && names.get(run.clientId)) || run.clientId || '?'}`,
    `Mode: ${run.mode === 'simulation' ? 'simulation (messages are written, nothing is sent)' : run.mode ?? '?'}`,
    `State: ${runStateText(run)}${run.pausedAt && run.state === 'paused' ? ` since ${when(run.pausedAt, tz)}` : ''}`,
  ];
  if (playbook) lines.push(`Playbook: ${playbook}`);
  lines.push(`Started: ${when(run.startedAt, tz) || '?'}`);
  lines.push(`Sheet: ${plural(count(c.all), 'lead')} (${count(run.activeCount)} active), ${count(c.turn)} your turn, ${count(c.replied)} replied, ${count(c.today)} with an action today`);
  lines.push(...statusBarLines(d?.status, tz));
  const yours = Array.isArray(d?.yourActions) ? d.yourActions.length : 0;
  lines.push(`Your actions: ${yours}${yours ? ` (lgp sell autopilot leads list ${run.id ?? '<runId>'} --filter turn)` : ''}`);
  if (count(run.reviewLeft) > 0) lines.push(`Review left: ${plural(count(run.reviewLeft), 'automatic message')} still to review in the app`);
  if (d?.companyPaused) lines.push('Pause all is on for the company: nothing is sent until an owner or admin clicks Resume all in the app.');
  lines.push(`Times in ${tz}.`);
  return lines;
}

/** The next agenda items of `runs get`: when, lead, step, state, planned by. */
export function agendaRows(agenda: any[], timeZone?: string, max = AGENDA_SHOWN): any[][] {
  return agenda.slice(0, max).map((a: any) => [
    when(a?.at, timeZone) || a?.day || '',
    a?.name ?? '',
    a?.label ?? a?.stepId ?? '',
    a?.state ?? '',
    a?.plannedBy === 'user' ? 'a person' : a?.plannedBy === 'auto' ? 'playbook' : a?.plannedBy ?? '',
  ]);
}

/** `leads list` table rows: lead id, lead, company, next step, next date, state. No message text. */
export function leadRows(rows: any[], timeZone?: string): any[][] {
  return rows.map((r: any) => [
    r?.leadId ?? '',
    r?.name ?? '',
    r?.company ?? '',
    r?.next?.label ?? r?.next?.kind ?? '',
    when(r?.next?.at, timeZone),
    typeof r?.status === 'string' && r.status ? r.status : r?.state ?? '',
  ]);
}

/** `actions` table rows: lead, action, why, due, run. No draft text. */
export function actionRows(items: any[], timeZone?: string): any[][] {
  return items.map((a: any) => [
    `${a?.name ?? ''}${a?.company ? ` (${a.company})` : ''}`,
    `${a?.label ?? a?.kind ?? ''}${a?.hasDraft ? ' (draft waiting)' : ''}`,
    a?.why ?? '',
    when(a?.due, timeZone),
    a?.runName ?? a?.runId ?? '',
  ]);
}

/** A pause or resume answer, flattened for the human output. */
function changeRecord(res: any, extra: Record<string, unknown>) {
  const d = res?.data ?? {};
  return { ...res, data: { ...extra, ...(d.run ? { run: d.run.id, name: d.run.name ?? null, state: runStateText(d.run) } : {}), ...(d.lead ? { state: d.lead.state } : {}), unchanged: !!d.unchanged, ...('cancelled' in d ? { cancelled: d.cancelled } : {}), ...('replanned' in d ? { replanned: d.replanned } : {}) } };
}

const RUNS_HINT = 'lgp sell autopilot runs list';

export function registerSellAutopilotCommands(sell: Command) {
  const autopilot = sell
    .command('autopilot')
    .description('Sell > Engagement autopilot: read runs, their leads and Your actions; pause or resume a run or one lead (free; starting runs and approvals stay in the app)');

  const runs = autopilot.command('runs').description('Autopilot runs: list, one run\'s summary, pause, resume');

  runs
    .command('list')
    .description('Your autopilot runs (with --scope company: every run of the company you can see): name, client, mode, state, leads, active, started')
    .option('--scope <scope>', 'mine (default): the runs you started; company: every run of the company you can see')
    .addHelpText('after', `
GET /sell/autopilot/runs (read key), 200 runs at most. A member who sees only
their own leads gets their own runs with --scope company too; with access to
some clients only, the runs of those clients. --format json prints the whole
answer (with enabled, pausedAll, canStart, canManage, simulationRequired).

${AUTOPILOT_WEB_ONLY}`)
    .action(async (o) => {
      if (!oneOf(o.scope, SCOPES, '--scope')) return;
      const c = getClient();
      const res = await c.get(`/sell/autopilot/runs${query({ scope: o.scope })}`);
      if (!res.success || jsonOutput()) {
        formatOutput(res);
        return;
      }
      const d = res.data ?? {};
      const list = Array.isArray(d.runs) ? d.runs : [];
      const scope = d.scope ?? o.scope ?? 'mine';
      if (list.length === 0) {
        console.error(`No autopilot runs${scope === 'company' ? ' you can see in the company' : ' started by you'}. Start one in the app: ${AUTOPILOT_PAGE}.`);
      } else {
        renderTable(['Run id', 'Name', 'Client', 'Mode', 'State', 'Leads', 'Active', 'Started'], runRows(list, await clientNames(c)));
        const paused = list.filter((r: any) => r?.state === 'paused').length;
        console.error(`${plural(list.length, 'run')} (${scope}): ${list.filter((r: any) => r?.state === 'running').length} running, ${paused} paused, ${list.filter((r: any) => r?.state === 'done').length} done. Details: lgp sell autopilot runs get <runId>`);
      }
      for (const line of companyLines(d)) console.error(line);
    });

  runs
    .command('get <runId>')
    .description("One run's summary: state, status bar (LinkedIn, emails and credits today, next action), sheet counters, Your actions and the next agenda items")
    .option('--tz <IANA>', 'Time zone of the days and times, for example Europe/Paris (default UTC)')
    .addHelpText('after', `
GET /sell/autopilot/runs/{id} (read key). The LinkedIn counters show only on
your own runs. Prints the first ${AGENDA_SHOWN} agenda items; --format json prints the
whole answer (columns, counts, status, yourActions, today, log, agenda), without
any message text: read what was sent or received with
lgp sell engagement timeline <leadId>. The rows are lgp sell autopilot leads list.

${AUTOPILOT_WEB_ONLY}`)
    .action(async (runIdArg: string, o) => {
      const runId = idArg(runIdArg, 'run id', RUNS_HINT);
      const tz = tzFlag(o.tz);
      if (!runId || tz === null) return;
      const c = getClient();
      const res = await c.get(`/sell/autopilot/runs/${seg(runId)}${query({ tz })}`);
      if (!res.success || jsonOutput()) {
        formatOutput(res);
        if (res.code === 'RUN_NOT_FOUND' && !jsonOutput()) console.error(`List the runs you can see with: ${RUNS_HINT} --scope company`);
        return;
      }
      const d = res.data ?? {};
      const zone = typeof d.timeZone === 'string' ? d.timeZone : tz ?? 'UTC';
      const names = d.run?.clientId ? await clientNames(c) : new Map<string, string>();
      for (const line of runSummaryLines(d, names)) console.log(line);
      const agenda = Array.isArray(d.agenda) ? d.agenda : [];
      if (agenda.length) {
        console.log(`\nNext on the agenda (${Math.min(agenda.length, AGENDA_SHOWN)} of ${agenda.length}):`);
        renderTable(['When', 'Lead', 'Step', 'State', 'Planned by'], agendaRows(agenda, zone));
      } else {
        console.log('\nNothing planned on the agenda.');
      }
      if (d.canEdit === false) console.error('You can read this run but not pause or resume it (it was started by another member, or you are a viewer).');
      else if (d.run?.state === 'running') console.error(`Pause it with: lgp sell autopilot runs pause ${runId}`);
      else if (d.run?.state === 'paused') console.error(`Resume it with: lgp sell autopilot runs resume ${runId}`);
    });

  for (const paused of [true, false]) {
    const verb = paused ? 'pause' : 'resume';
    runs
      .command(`${verb} <runId>`)
      .description(paused
        ? 'Pause a run: its queued LinkedIn and email sends are cancelled; replies are still recorded'
        : 'Resume a paused run: its active leads are planned again at the next sweep')
      .addHelpText('after', `
POST /sell/autopilot/runs/{id}/${verb} (read & write key; no body). Only the member
who started the run, or an owner or admin (NOT_RUN_OWNER otherwise); viewers
are refused (VIEWER_READ_ONLY). ${paused
        ? 'A paused run comes back unchanged; an ended run answers RUN_DONE.'
        : 'A running run comes back unchanged; while Pause all is on for the company\nit answers AUTOPILOT_PAUSED_ALL (an owner or admin clicks Resume all in the app).'}
Pause all and Resume all for the whole company stay in the app.`)
      .action(async (runIdArg: string) => {
        const runId = idArg(runIdArg, 'run id', RUNS_HINT);
        if (!runId) return;
        const res = await getClient().post(`/sell/autopilot/runs/${seg(runId)}/${verb}`);
        if (!res.success || jsonOutput()) {
          formatOutput(res);
          if (res.code === 'RUN_NOT_FOUND' && !jsonOutput()) console.error(`List the runs you can see with: ${RUNS_HINT} --scope company`);
          return;
        }
        formatOutput(changeRecord(res, {}));
        const d = res.data ?? {};
        const name = d.run?.name ? `"${d.run.name}"` : runId;
        if (d.unchanged) console.error(`Not changed: run ${name} is already ${paused ? 'paused' : 'running'}.`);
        else if (paused) console.error(`Paused run ${name}: ${plural(count(d.cancelled), 'queued send')} cancelled. Replies are still recorded. Resume it with: lgp sell autopilot runs resume ${runId}`);
        else console.error(`Resumed run ${name}: ${plural(count(d.replanned), 'active lead')} planned again at the next sweep.`);
      });
  }

  const leads = autopilot.command('leads').description("The leads of a run (the sheet rows, without message texts): list, pause or resume one lead");

  leads
    .command('list <runId>')
    .description('One page of 50 leads of a run: lead, company, next step and its date, state')
    .option('--filter <filter>', `${SHEET_FILTERS.join(', ')} (default all; turn: waiting for you, today: an action today)`)
    .option('-p, --page <n>', 'Page number (1-based; a page past the end gives the last page)')
    .option('--tz <IANA>', 'Time zone of the days and times, for example Europe/Paris (default UTC)')
    .addHelpText('after', `
GET /sell/autopilot/runs/{id}/leads (read key). Lead rows hold no email address,
phone number, profile link or message text. The first column is the lead id
used by lgp sell autopilot leads pause|resume and lgp sell engagement get.
--format json prints the whole answer (with each step cell: state, time,
skip or failure code, hasDraft).

${AUTOPILOT_WEB_ONLY}`)
    .action(async (runIdArg: string, o) => {
      const runId = idArg(runIdArg, 'run id', RUNS_HINT);
      if (!runId) return;
      if (!oneOf(o.filter, SHEET_FILTERS, '--filter')) return;
      const page = intFlag(o.page, '--page', 1, 10000);
      const tz = tzFlag(o.tz);
      if (page === null || tz === null) return;
      const res = await getClient().get(`/sell/autopilot/runs/${seg(runId)}/leads${query({ filter: o.filter, page, tz })}`);
      if (!res.success || jsonOutput()) {
        formatOutput(res);
        if (res.code === 'RUN_NOT_FOUND' && !jsonOutput()) console.error(`List the runs you can see with: ${RUNS_HINT} --scope company`);
        return;
      }
      const d = res.data ?? {};
      const rows = Array.isArray(d.rows) ? d.rows : [];
      const zone = typeof d.timeZone === 'string' ? d.timeZone : tz ?? 'UTC';
      const filter = d.filter ?? o.filter ?? 'all';
      if (rows.length) renderTable(['Lead id', 'Lead', 'Company', 'Next step', 'Next date', 'State'], leadRows(rows, zone));
      const c = d.counts ?? {};
      const pageNo = d.page ?? 1;
      const pages = d.pageCount ?? 1;
      console.error(
        `${rows.length ? `Page ${pageNo} of ${pages}` : 'No leads'} (${FILTER_LABELS[filter] ?? filter}): ` +
          `${count(c.all)} leads, ${count(c.turn)} your turn, ${count(c.replied)} replied, ${count(c.today)} with an action today. Times in ${zone}.` +
          (pageNo < pages ? ` Next page: --page ${pageNo + 1}` : '')
      );
    });

  for (const paused of [true, false]) {
    const verb = paused ? 'pause' : 'resume';
    leads
      .command(`${verb} <runId> <leadId>`)
      .description(paused
        ? 'Pause one active lead of a run (lead id from `leads list`): its queued sends are cancelled'
        : 'Resume a paused lead of a run: autopilot plans its next step at the next sweep')
      .addHelpText('after', `
POST /sell/autopilot/runs/{id}/leads/{leadId}/${verb} (read & write key; no body).
<leadId> is the lead id of lgp sell autopilot leads list. Same rights as
pausing the run (NOT_RUN_OWNER, VIEWER_READ_ONLY). ${paused
        ? 'A paused lead comes back\nunchanged; a lead that is not active answers LEAD_NOT_ACTIVE.'
        : 'An active lead comes back\nunchanged; a lead that stopped (it replied, opted out or ended) answers LEAD_STOPPED.'}
Removing a lead from a run and Change date stay in the app.`)
      .action(async (runIdArg: string, leadIdArg: string) => {
        const runId = idArg(runIdArg, 'run id', RUNS_HINT);
        const leadId = runId ? idArg(leadIdArg, 'lead id', `lgp sell autopilot leads list ${runId}`) : null;
        if (!runId || !leadId) return;
        const res = await getClient().post(`/sell/autopilot/runs/${seg(runId)}/leads/${seg(leadId)}/${verb}`);
        if (!res.success || jsonOutput()) {
          formatOutput(res);
          if (!jsonOutput() && res.code === 'LEAD_NOT_FOUND') console.error(`Not a lead of this run. Use a lead id of: lgp sell autopilot leads list ${runId}`);
          if (!jsonOutput() && res.code === 'RUN_NOT_FOUND') console.error(`List the runs you can see with: ${RUNS_HINT} --scope company`);
          return;
        }
        formatOutput(changeRecord(res, { run: runId, lead: leadId }));
        const d = res.data ?? {};
        if (d.unchanged) console.error(`Not changed: lead ${leadId} is already ${paused ? 'paused' : 'active'} in run ${runId}.`);
        else if (paused) console.error(`Paused lead ${leadId} in run ${runId}: ${plural(count(d.cancelled), 'queued send')} cancelled. Resume it with: lgp sell autopilot leads resume ${runId} ${leadId}`);
        else console.error(`Resumed lead ${leadId} in run ${runId}: autopilot plans its next step at the next sweep.`);
      });
  }

  autopilot
    .command('actions')
    .description('Your actions across your own runs, due first: lead, action, why, due (approving, marking done and skipping stay in the app)')
    .option('--tz <IANA>', 'Time zone of the due times, for example Europe/Paris (default UTC)')
    .addHelpText('after', `
GET /sell/autopilot/actions (read key): what waits for the person who created
the API key, 400 leads checked at most. No draft text is returned ("draft
waiting" says one is written). Approve, Mark as done and Skip are in the app:
${AUTOPILOT_PAGE} > Your actions. --format json prints the whole answer.`)
    .action(async (o) => {
      const tz = tzFlag(o.tz);
      if (tz === null) return;
      const res = await getClient().get(`/sell/autopilot/actions${query({ tz })}`);
      if (!res.success || jsonOutput()) {
        formatOutput(res);
        return;
      }
      const d = res.data ?? {};
      const items = Array.isArray(d.items) ? d.items : [];
      const zone = tz ?? 'UTC';
      if (items.length === 0) {
        console.error('Nothing waits for you in your autopilot runs.');
        return;
      }
      renderTable(['Lead', 'Action', 'Why', 'Due', 'Run'], actionRows(items, zone));
      const total = typeof d.count === 'number' ? d.count : items.length;
      console.error(`${plural(total, 'action')} waiting for you. Times in ${zone}. Approve, Mark as done and Skip in the app: ${AUTOPILOT_PAGE} > Your actions.`);
    });
}
