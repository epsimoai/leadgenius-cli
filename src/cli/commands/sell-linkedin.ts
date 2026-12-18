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

export const QUEUE_STATUSES = ['all', 'pending', 'queued', 'sending', 'sent', 'skipped', 'failed', 'cancelled', 'expired'];

export const LINKEDIN_WEB_ONLY = [
  'Sending stays in the app: queue LinkedIn invitations and messages (and Reply',
  'on LinkedIn) from Sell > Engagement and Sell > Responses, and connect, set up,',
  'pause or resume LinkedIn in Settings > Unipile. Nothing reaches a prospect',
  'from the CLI.',
].join('\n');

const HEALTH: Record<string, string> = {
  none: 'not connected',
  ok: 'connected and sending',
  attention: 'needs attention: reconnect it in Settings > Unipile',
  paused: 'sending paused',
};

function statusLines(d: any): string[] {
  const li = d?.linkedin ?? {};
  const lines: string[] = [];
  if (!li.keySaved) {
    lines.push('No Unipile key saved. Add your own key in the app: Settings > Unipile.');
    return lines;
  }
  if (!li.connected) {
    lines.push('No LinkedIn account connected for Sell. Connect it in the app: Settings > Unipile > LinkedIn for Sell.');
    return lines;
  }
  const plan = li.premium === true ? 'Premium' : li.premium === false ? 'Free' : 'plan unknown (run the setup in the app)';
  lines.push(`LinkedIn ${li.account?.name ? `"${li.account.name}" ` : ''}${HEALTH[li.health] ?? li.health ?? '?'} (${plan})${li.setupDone ? '' : ', setup not finished'}.`);
  const u = li.usage ?? {};
  const l = li.limits ?? {};
  lines.push(
    `Today: ${u.invitesToday ?? 0} of ${l.invitesPerDay ?? '?'} invitations, ${u.messagesToday ?? 0} of ${l.messagesPerDay ?? '?'} messages, ` +
      `${u.lookupsToday ?? 0} of ${l.lookupsPerDay ?? '?'} profile lookups. This week: ${u.invitesThisWeek ?? 0} of ${l.invitesPerWeek ?? '?'} invitations.` +
      (l.halved ? ' New account: half caps for 2 weeks.' : '')
  );
  const p = li.pause ?? {};
  if (p.paused || p.invitesPaused) {
    lines.push(`${p.paused ? 'Sending' : 'Invitations'} paused${p.until || p.invitesPausedUntil ? ` until ${p.until ?? p.invitesPausedUntil}` : ''}: ${p.reasonLabel ?? p.reason ?? 'no reason given'}${p.canResume ? ' Resume it in the app.' : ''}`);
  }
  const q = d?.queue;
  if (q) lines.push(`Your queue: ${q.pending ?? 0} waiting (${q.queued ?? 0} queued, ${q.sending ?? 0} being sent)${q.more ? ', more than counted' : ''}.`);
  return lines;
}

export function registerSellLinkedinCommands(sell: Command) {
  const linkedin = sell
    .command('linkedin')
    .description('Sell LinkedIn: your own LinkedIn status and queue, and cancel a queued action (free; sending stays in the app)');

  linkedin
    .command('status')
    .description('Your LinkedIn for Sell: account health, Premium or Free, caps used today and this week, pause and reason, your waiting actions')
    .addHelpText('after', `
Only the LinkedIn of the person who created the API key. No Unipile key, secret
or account id is returned.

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
    .description('Your LinkedIn actions of the last 30 days, newest first: queued, sending, sent, skipped, failed, cancelled, expired')
    .option('-s, --status <status>', `${QUEUE_STATUSES.join(', ')} (default all; pending = queued or sending)`)
    .option('--lead <leadId>', 'Only the actions of this lead')
    .option('-l, --limit <n>', 'Rows read per page, 1 to 100 (default 50)')
    .option('--cursor <cursor>', 'nextCursor of the previous page')
    .addHelpText('after', `
With --status or --lead a page can hold fewer rows than --limit, even none:
go on with --cursor while the answer gives one. Each action shows the text
preview of the app's queue panel (160 characters at most, only while it waits).
A teammate's actions never show.

${LINKEDIN_WEB_ONLY}`)
    .action(async (o) => {
      if (o.status !== undefined && !QUEUE_STATUSES.includes(o.status)) return fail(`--status must be one of ${QUEUE_STATUSES.join(', ')}.`);
      const limit = intFlag(o.limit, '--limit', 1, 100);
      if (limit === null) return;
      const res = await getClient().get(`/sell/linkedin/queue${query({ status: o.status, leadId: o.lead, limit, cursor: o.cursor })}`);
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      const d = res.data ?? {};
      const actions = Array.isArray(d.actions) ? d.actions : [];
      const waiting = actions.filter((a: any) => a?.canCancel).length;
      console.error(`${actions.length} actions${d.status && d.status !== 'all' ? ` (${d.status})` : ''}${waiting ? `, ${waiting} can be cancelled` : ''}.${d.nextCursor ? ` Next page: --cursor ${d.nextCursor}` : ''}`);
    });

  queue
    .command('cancel <id>')
    .description('Cancel one of your own queued LinkedIn actions before it is sent (id from `lgp sell linkedin queue list`)')
    .addHelpText('after', `
Only an action with status queued can be cancelled. One being sent answers
ACTION_SENDING; an ended one comes back unchanged; anyone else's answers
ACTION_NOT_FOUND. Needs a key with write access; a viewer cannot cancel.
To queue it again, use the app.`)
    .action(async (id: string) => {
      if (!id || !id.trim()) return fail('Give the id of the action to cancel (from `lgp sell linkedin queue list`).');
      const res = await getClient().post(`/sell/linkedin/queue/${seg(id.trim())}/cancel`, {});
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      const a = res.data?.action ?? {};
      if (res.data?.unchanged) console.error(`Not changed: the action is already ${a.status ?? 'ended'}.`);
      else console.error(`Cancelled: ${a.kindLabel ?? 'action'}${a.leadName ? ` to ${a.leadName}` : ''} will not be sent.`);
    });
}
