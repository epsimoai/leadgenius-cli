import { Command } from 'commander';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { fail } from '../utils.js';
import { intFlag, query, seg } from '../cmd-helpers.js';

// Sell LinkedIn (lgp 3.7.0; LinkedIn v2 design decision 20). Routes under /api/automation
// (server: src/lib/automation/sellRoutes.server.ts in the LeadGenius repo, which runs the
// web-app handlers of src/lib/linkedin/linkedinSend.server.ts; docs:
// docs/automation-api/28_Sell_LinkedIn.md):
//   GET  /sell/linkedin/status              lgp sell linkedin status
//   GET  /sell/linkedin/queue               lgp sell linkedin queue list
//   POST /sell/linkedin/queue/{id}/cancel   lgp sell linkedin queue cancel <id>
// All free, and only the key creator's own LinkedIn: a teammate's actions never show and
// cannot be cancelled. Nothing here sends: queueing invitations and messages, Reply on
// LinkedIn, the LinkedIn setup, pause/resume and history import stay in the web app.
//
// lgp 3.8.0 (gtm-api design, decision 18): the status gives `provider` (unipile, gtm-api or
// null), `webhooks.state` (on or off) and, for gtm-api, a `gtm` block with today's limits
// (ours, gtm-api's remaining budget, the lower one) and the account and browser words; each
// queue row gives its `provider`. The commands print them. Choosing or switching the
// provider stays in the app (sell.linkedin.switch in notExposed). No new command.

export const QUEUE_STATUSES = ['all', 'pending', 'queued', 'sending', 'sent', 'skipped', 'failed', 'cancelled', 'expired'];

export const LINKEDIN_SETTINGS = 'Settings > LinkedIn automation';

export const LINKEDIN_WEB_ONLY = [
  'Sending stays in the app: queue LinkedIn invitations and messages (and Reply',
  'on LinkedIn) from Sell > Engagement and Sell > Responses. Choose Unipile or',
  'gtm-api, connect, set up, switch, pause or resume LinkedIn in Settings >',
  'LinkedIn automation. Nothing reaches a prospect from the CLI.',
].join('\n');

const PROVIDER_LABELS: Record<string, string> = { unipile: 'Unipile', 'gtm-api': 'gtm-api' };

/** "Unipile" or "gtm-api" (another value as given); null when the server gave none (servers before 3.8.0). */
export function providerLabel(provider: unknown): string | null {
  if (typeof provider !== 'string' || !provider) return null;
  return PROVIDER_LABELS[provider] ?? provider;
}

function healthText(health: string, provider: unknown): string {
  if (health === 'none') return 'not connected';
  if (health === 'ok') return 'connected and sending';
  if (health === 'paused') return 'sending paused';
  if (health === 'attention') {
    return provider === 'gtm-api'
      ? `needs attention: log in again in the gtm-api app, then press Check now in ${LINKEDIN_SETTINGS}`
      : `needs attention: reconnect it in ${LINKEDIN_SETTINGS}`;
  }
  return health ?? '?';
}

const KIND_LABELS: Record<string, string> = { invites: 'invitations', messages: 'messages', lookups: 'profile lookups' };

/** gtm-api's daily budget from `gtm.today`: what is left today (the lower of our limit and gtm-api's budget). */
function gtmBudgetLine(today: any): string | null {
  if (!today || typeof today !== 'object') return null;
  const parts: string[] = [];
  for (const kind of ['invites', 'messages', 'lookups']) {
    const t = today[kind];
    if (!t || typeof t !== 'object') continue;
    const theirs = typeof t.theirs === 'number' ? String(t.theirs) : 'unknown';
    parts.push(`${t.effective ?? '?'} ${KIND_LABELS[kind]} (ours ${t.ours ?? '?'}, gtm-api ${theirs})`);
  }
  return parts.length ? `Left today with gtm-api's daily budget: ${parts.join(', ')}. The lower of the two applies.` : null;
}

function gtmLines(gtm: any): string[] {
  if (!gtm || typeof gtm !== 'object') return [];
  const lines: string[] = [];
  const smart = gtm.smartLimitsEnabled === true ? ', smart limits on' : gtm.smartLimitsEnabled === false ? ', smart limits off' : '';
  lines.push(`gtm-api account: ${gtm.accountStatus ?? 'unknown'}, browser: ${gtm.browserStatus ?? 'unknown'}${smart}.`);
  const budget = gtmBudgetLine(gtm.today);
  if (budget) lines.push(budget);
  if (gtm.importing) lines.push('gtm-api is still importing your LinkedIn account. Sending starts once the import is done.');
  if (gtm.relogin) lines.push(`Log in again in the gtm-api app, then press Check now in ${LINKEDIN_SETTINGS}.`);
  return lines;
}

export function statusLines(d: any): string[] {
  const li = d?.linkedin ?? {};
  const lines: string[] = [];
  const hasProvider = Object.prototype.hasOwnProperty.call(li, 'provider');
  const name = providerLabel(li.provider);
  if (name) {
    const state = li.webhooks?.state;
    lines.push(`Provider: ${name}${state === 'on' || state === 'off' ? `, webhooks ${state}` : ''}.`);
  } else if (hasProvider) {
    lines.push('Provider: none set up yet.');
  }
  if (!li.keySaved) {
    if (li.provider === 'gtm-api') lines.push(`No gtm-api key saved. Add your own key in the app: ${LINKEDIN_SETTINGS}.`);
    else if (hasProvider && !name) lines.push(`No LinkedIn provider set up. Choose Unipile or gtm-api in the app: ${LINKEDIN_SETTINGS}.`);
    else lines.push('No Unipile key saved. Add your own key in the app: Settings > Unipile.');
    return lines;
  }
  if (!li.connected) {
    if (li.provider === 'gtm-api') lines.push(`No LinkedIn account bound for Sell. Connect it in the gtm-api app, then bind it in the app: ${LINKEDIN_SETTINGS}.`);
    else lines.push(`No LinkedIn account connected for Sell. Connect it in the app: ${LINKEDIN_SETTINGS}.`);
    return lines;
  }
  const plan = li.premium === true ? 'Premium' : li.premium === false ? 'Free' : 'plan unknown (run the setup in the app)';
  lines.push(`LinkedIn ${li.account?.name ? `"${li.account.name}" ` : ''}${healthText(li.health, li.provider)} (${plan})${li.setupDone ? '' : ', setup not finished'}.`);
  const u = li.usage ?? {};
  const l = li.limits ?? {};
  lines.push(
    `Today: ${u.invitesToday ?? 0} of ${l.invitesPerDay ?? '?'} invitations, ${u.messagesToday ?? 0} of ${l.messagesPerDay ?? '?'} messages, ` +
      `${u.lookupsToday ?? 0} of ${l.lookupsPerDay ?? '?'} profile lookups. This week: ${u.invitesThisWeek ?? 0} of ${l.invitesPerWeek ?? '?'} invitations.` +
      (l.halved ? ' New account: half caps for 2 weeks.' : '')
  );
  if (li.provider === 'gtm-api') lines.push(...gtmLines(li.gtm));
  const p = li.pause ?? {};
  if (p.paused || p.invitesPaused) {
    lines.push(`${p.paused ? 'Sending' : 'Invitations'} paused${p.until || p.invitesPausedUntil ? ` until ${p.until ?? p.invitesPausedUntil}` : ''}: ${p.reasonLabel ?? p.reason ?? 'no reason given'}${p.canResume ? ' Resume it in the app.' : ''}`);
  }
  const q = d?.queue;
  if (q) lines.push(`Your queue: ${q.pending ?? 0} waiting (${q.queued ?? 0} queued, ${q.sending ?? 0} being sent)${q.more ? ', more than counted' : ''}.`);
  return lines;
}

/** " through gtm-api", " (1 Unipile, 2 gtm-api)" or "" when the rows carry no provider. */
export function providersSummary(actions: any[]): string {
  const counts = new Map<string, number>();
  for (const a of actions) {
    const name = providerLabel(a?.provider);
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  if (counts.size === 0) return '';
  if (counts.size === 1 && [...counts.values()][0] === actions.length) return ` through ${[...counts.keys()][0]}`;
  return ` (${[...counts].map(([n, c]) => `${c} ${n}`).join(', ')})`;
}

/** The table rows of `queue list`: the provider is one of the columns. The JSON answer is left as is. */
function queueTable(res: any) {
  const actions = res?.data?.actions;
  if (!Array.isArray(actions) || !actions.some((a) => a && typeof a === 'object' && 'provider' in a)) return res;
  const rows = actions.map((a: any) => ({
    id: a.id,
    leadName: a.leadName,
    kindLabel: a.kindLabel ?? a.kind,
    status: a.status,
    provider: providerLabel(a.provider),
    plannedAt: a.notBefore,
    canCancel: a.canCancel,
    reason: a.reason ?? '',
  }));
  return { ...res, data: { ...res.data, actions: rows } };
}

export function registerSellLinkedinCommands(sell: Command) {
  const linkedin = sell
    .command('linkedin')
    .description('Sell LinkedIn: your own LinkedIn status (Unipile or gtm-api) and queue, and cancel a queued action (free; sending stays in the app)');

  linkedin
    .command('status')
    .description('Your LinkedIn for Sell: provider (Unipile or gtm-api), account health, Premium or Free, caps used today and this week, gtm-api daily budget, pause and reason, your waiting actions')
    .addHelpText('after', `
Only the LinkedIn of the person who created the API key. No Unipile or gtm-api
key, secret, account, webhook or member id is returned. With gtm-api the
status also gives what is left today: our limit, gtm-api's remaining budget and
the lower of the two, which applies. --format json prints the whole answer.

${LINKEDIN_WEB_ONLY}`)
    .action(async () => {
      const res = await getClient().get('/sell/linkedin/status');
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      for (const line of statusLines(res.data)) console.error(line);
    });

  const queue = linkedin.command('queue').description('Your own LinkedIn queue: list it, cancel a queued action');

  queue
    .command('list')
    .description('Your LinkedIn actions of the last 30 days, newest first, with their provider: queued, sending, sent, skipped, failed, cancelled, expired')
    .option('-s, --status <status>', `${QUEUE_STATUSES.join(', ')} (default all; pending = queued or sending)`)
    .option('--lead <leadId>', 'Only the actions of this lead')
    .option('-l, --limit <n>', 'Rows read per page, 1 to 100 (default 50)')
    .option('--cursor <cursor>', 'nextCursor of the previous page')
    .addHelpText('after', `
With --status or --lead a page can hold fewer rows than --limit, even none:
go on with --cursor while the answer gives one. Each action shows the text
preview of the app's queue panel (160 characters at most, only while it waits)
and the provider it goes through (Unipile or gtm-api). After a switch of
provider the older rows keep theirs. A teammate's actions never show.
--format json prints the whole answer.

${LINKEDIN_WEB_ONLY}`)
    .action(async (o) => {
      if (o.status !== undefined && !QUEUE_STATUSES.includes(o.status)) return fail(`--status must be one of ${QUEUE_STATUSES.join(', ')}.`);
      const limit = intFlag(o.limit, '--limit', 1, 100);
      if (limit === null) return;
      const res = await getClient().get(`/sell/linkedin/queue${query({ status: o.status, leadId: o.lead, limit, cursor: o.cursor })}`);
      if (!res.success || jsonOutput()) {
        formatOutput(res);
        return;
      }
      formatOutput(queueTable(res));
      const d = res.data ?? {};
      const actions = Array.isArray(d.actions) ? d.actions : [];
      const waiting = actions.filter((a: any) => a?.canCancel).length;
      console.error(`${actions.length} actions${d.status && d.status !== 'all' ? ` (${d.status})` : ''}${providersSummary(actions)}${waiting ? `, ${waiting} can be cancelled` : ''}.${d.nextCursor ? ` Next page: --cursor ${d.nextCursor}` : ''}`);
    });

  queue
    .command('cancel <id>')
    .description('Cancel one of your own queued LinkedIn actions before it is sent (id from `lgp sell linkedin queue list`)')
    .addHelpText('after', `
Only an action with status queued can be cancelled. One being sent answers
ACTION_SENDING; an ended one comes back unchanged; anyone else's answers
ACTION_NOT_FOUND. Needs a key with write access; a viewer cannot cancel.
The answer names the provider of the action. To queue it again, use the app.`)
    .action(async (id: string) => {
      if (!id || !id.trim()) return fail('Give the id of the action to cancel (from `lgp sell linkedin queue list`).');
      const res = await getClient().post(`/sell/linkedin/queue/${seg(id.trim())}/cancel`, {});
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      const a = res.data?.action ?? {};
      const via = providerLabel(a.provider);
      if (res.data?.unchanged) console.error(`Not changed: the action${via ? ` (${via})` : ''} is already ${a.status ?? 'ended'}.`);
      else console.error(`Cancelled: ${a.kindLabel ?? 'action'}${a.leadName ? ` to ${a.leadName}` : ''}${via ? ` (${via})` : ''} will not be sent.`);
    });
}
