import { Command } from 'commander';
import { randomUUID } from 'crypto';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { confirmDestructive } from '../secrets.js';
import { fail } from '../utils.js';
import { intFlag, list, query, readTextFile, seg } from '../cmd-helpers.js';
import { UNTRUSTED_NOTICE } from './sell-responses.js';

// Sell > Engagement workbench (lgp 3.6.0). Routes under /api/automation (server:
// src/lib/automation/sellRoutes.server.ts in the LeadGenius repo, which runs the
// web-app handlers; docs: docs/automation-api/27_Sell_Engagement.md):
//   GET   /sell/engagement                          lgp sell engagement list
//   GET   /sell/engagement/changes                  lgp sell engagement changes
//   GET   /sell/engagement/leads/{id}               lgp sell engagement get
//   GET   /sell/engagement/leads/{id}/activities    lgp sell engagement timeline
//   PATCH /sell/engagement/leads/{id}               lgp sell engagement set
//   POST  /sell/engagement/leads/{id}/activities    lgp sell engagement log
//   PUT   /sell/engagement/leads/{id}/notes         lgp sell engagement notes
//   POST  /sell/engagement/bulk                     lgp sell engagement bulk
// All free. LeadGenius sends nothing: `log` records an action done elsewhere (your
// mailbox, LinkedIn, phone, WhatsApp). Opening those, Chat with lead and Undo are in
// the app only. Opting a lead out can be undone only by a company owner or admin.

export const STAGES = ['to_contact', 'connection_sent', 'connected', 'dm_sent', 'email_1_sent', 'email_2_sent', 'called', 'answered', 'meeting_booked'];
export const STATUSES = ['active', 'nurture', 'not_interested', 'opted_out'];
const LOG_TYPES = ['connection_sent', 'dm_sent', 'email_sent', 'call', 'whatsapp_sent', 'linkedin_accepted', 'note_added'];
const CALL_OUTCOMES = ['connected_interested', 'connected_not_now', 'connected_not_interested', 'voicemail', 'no_answer', 'gatekeeper', 'wrong_number', 'callback_requested'];
const VIAS = ['manual', 'mailto', 'gmail', 'outlook'];
const CHANNELS = ['linkedin', 'email', 'phone', 'whatsapp'];
const SORTS = ['due', 'lastActivity', 'stage', 'score', 'name', 'company'];
const SIGNALS = ['any', 'reply', 'interested', 'engaged', 'none'];
const CRM_STATES = ['any', 'never', 'synced', 'failed', 'changed'];
const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const BULK_MAX = 200;
const NOTES_MAX = 20000;

const OPT_OUT_HELP = `
Opted out blocks every outbound action, campaign send and estimate, and adds the
lead's email to the company's opt-out list. Any member may opt a lead out; only a
company owner or admin can take it out of Opted out (OPT_OUT_UNDO_ADMIN_ONLY).`;

function oneOf(value: string | undefined, allowed: string[], flag: string): boolean {
  if (value === undefined || allowed.includes(value)) return true;
  fail(`${flag} must be one of ${allowed.join(', ')}.`);
  return false;
}

function listOf(value: string | undefined, allowed: string[], flag: string): string[] | null {
  const values = [...new Set(list(value))];
  const bad = values.filter((v) => !allowed.includes(v));
  if (bad.length) {
    fail(`${flag}: ${bad.join(', ')} is not one of ${allowed.join(', ')}.`);
    return null;
  }
  return values;
}

/** An ISO time from --next-action / --followup ('none' clears with null when allowed); undefined when absent; false after an error. */
function timeFlag(value: string | undefined, flag: string, allowNone: boolean): string | null | undefined | false {
  if (value === undefined) return undefined;
  if (allowNone && (value === 'none' || value === '')) return null;
  const t = Date.parse(value);
  if (Number.isNaN(t)) {
    fail(`${flag} must be a date or time, for example 2027-01-05 or 2027-01-05T09:00:00Z${allowNone ? ', or none to clear it' : ''}.`);
    return false;
  }
  return new Date(t).toISOString();
}

/** --request-id, or a new one. Null (after an error) when the value is invalid. */
function requestIdFlag(value: string | undefined): string | null {
  if (value === undefined) return randomUUID();
  if (!REQUEST_ID.test(value)) {
    fail('--request-id must be 8 to 64 letters, digits or hyphens.');
    return null;
  }
  return value;
}

function engagementLine(e: any): string {
  if (!e || typeof e !== 'object') return '';
  const next = e.nextAction ? `, next: ${e.nextAction.action}${e.nextAction.step ? ` ${e.nextAction.step}` : ''}` : '';
  return `stage ${e.stageLabel ?? e.stage ?? '?'}, status ${e.statusLabel ?? e.status ?? '?'}${next}`;
}

export function registerSellEngagementCommands(sell: Command) {
  const engagement = sell.command('engagement').description('Sell > Engagement workbench: stages, statuses and actions of one client\'s leads (free)');

  engagement
    .command('list')
    .description("One client's leads with stage, status, channels, last touch and next action (pages of 50)")
    .requiredOption('-c, --client <id>', 'Client id')
    .option('--stage <list>', `Stages, comma-separated: ${STAGES.join(', ')}`)
    .option('-s, --status <status>', `active (default), ${STATUSES.filter((s) => s !== 'active').join(', ')} or all`)
    .option('--min-score <n>', 'Minimum lead score, 0 to 100')
    .option('--qualification <list>', 'AI qualification values, comma-separated')
    .option('--channel <list>', `Channels available, comma-separated: ${CHANNELS.join(', ')}`)
    .option('--agent-email <yes|no>', 'With (yes) or without (no) agent-written emails')
    .option('--last-touch <when>', 'never, or 3, 7, 14 (no touch for more than that many days)')
    .option('--signal <kind>', `Inbound signal: ${SIGNALS.join(', ')}`)
    .option('--signal-days <n>', '7 (default) or 30')
    .option('--due <when>', 'Next action due: today or overdue')
    .option('--crm <state>', `CRM state: ${CRM_STATES.join(', ')}`)
    .option('--created-from <date>', 'Created on or after (YYYY-MM-DD)')
    .option('--created-to <date>', 'Created on or before (YYYY-MM-DD)')
    .option('--search <text>', 'Name, company or email')
    .option('--sort <key>', SORTS.join(', '))
    .option('--reverse', 'Reverse the sort', false)
    .option('-p, --page <n>', 'Page number (1-based)')
    .action(async (o) => {
      const stages = listOf(o.stage, STAGES, '--stage');
      const channels = listOf(o.channel, CHANNELS, '--channel');
      if (!stages || !channels) return;
      if (!oneOf(o.status, [...STATUSES, 'all'], '--status') || !oneOf(o.agentEmail, ['yes', 'no'], '--agent-email') || !oneOf(o.lastTouch, ['never', '3', '7', '14'], '--last-touch')
        || !oneOf(o.signal, SIGNALS, '--signal') || !oneOf(o.signalDays, ['7', '30'], '--signal-days') || !oneOf(o.due, ['today', 'overdue'], '--due')
        || !oneOf(o.crm, CRM_STATES, '--crm') || !oneOf(o.sort, SORTS, '--sort')) return;
      for (const [flag, v] of [['--created-from', o.createdFrom], ['--created-to', o.createdTo]] as const) {
        if (v !== undefined && !DAY.test(v)) return fail(`${flag} must be a date like 2026-12-01.`);
      }
      const minScore = intFlag(o.minScore, '--min-score', 0, 100);
      const page = intFlag(o.page, '--page', 1, 10000);
      if (minScore === null || page === null) return;
      const res = await getClient().get(`/sell/engagement${query({
        clientId: o.client, stage: stages.join(','), status: o.status, minScore, qualification: list(o.qualification).join(','), channel: channels.join(','),
        agentEmail: o.agentEmail, lastTouch: o.lastTouch, signal: o.signal, signalDays: o.signalDays, due: o.due, crm: o.crm,
        createdFrom: o.createdFrom, createdTo: o.createdTo, search: o.search, sort: o.sort, dir: o.reverse ? 'reverse' : undefined, page,
      })}`);
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      const d = res.data ?? {};
      console.error(`Page ${d.page ?? 1} of ${d.pageCount ?? 1}: ${d.matched ?? 0} matching leads of ${d.total ?? 0}.${d.truncated ? ' Only the newest 20,000 leads of this client are listed.' : ''}`);
    });

  engagement
    .command('changes')
    .description('Activities of the client written or undone since a cursor (for polling)')
    .requiredOption('-c, --client <id>', 'Client id')
    .option('--cursor <cursor>', 'changesCursor of `list`, then cursor of the previous answer (without it: a first cursor)')
    .action(async (o) => {
      const res = await getClient().get(`/sell/engagement/changes${query({ clientId: o.client, cursor: o.cursor })}`);
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      console.error(`${(res.data?.rows ?? []).length} changes. Next: --cursor ${res.data?.cursor ?? '?'}${res.data?.more ? ' (more than 200: read the list again)' : ''}`);
    });

  engagement
    .command('get <leadId>')
    .description('One lead: full lead, stage, status, channels, next action, permissions and the latest activities')
    .option('--timeline-limit <n>', 'Activities included, 1 to 100 (default 20)')
    .action(async (leadId: string, o) => {
      const limit = intFlag(o.timelineLimit, '--timeline-limit', 1, 100);
      if (limit === null) return;
      const res = await getClient().get(`/sell/engagement/leads/${seg(leadId)}${query({ timelineLimit: limit })}`);
      if (res.success && !jsonOutput()) console.error(UNTRUSTED_NOTICE);
      formatOutput(res);
      if (res.success && !jsonOutput()) console.error(`Lead ${leadId}: ${engagementLine(res.data?.engagement)}.${res.data?.timelineCursor ? ` More activities: lgp sell engagement timeline ${leadId} --cursor ${res.data.timelineCursor}` : ''}`);
    });

  engagement
    .command('timeline <leadId>')
    .description("The lead's activities, newest first")
    .option('-l, --limit <n>', 'Activities per page, 1 to 100 (default 30)')
    .option('--cursor <cursor>', 'cursor of the previous page')
    .action(async (leadId: string, o) => {
      const limit = intFlag(o.limit, '--limit', 1, 100);
      if (limit === null) return;
      const res = await getClient().get(`/sell/engagement/leads/${seg(leadId)}/activities${query({ limit, cursor: o.cursor })}`);
      if (res.success && !jsonOutput()) console.error(UNTRUSTED_NOTICE);
      formatOutput(res);
      if (res.success && !jsonOutput() && res.data?.cursor) console.error(`Next page: --cursor ${res.data.cursor}`);
    });

  engagement
    .command('set <leadId>')
    .description("Set the lead's stage or status (not both), and/or its next action date")
    .option('--stage <stage>', STAGES.join(', '))
    .option('-s, --status <status>', STATUSES.join(', '))
    .option('--next-action <date>', 'Next action date (ISO), or none to clear it')
    .option('--request-id <id>', 'Repeat a call safely (8 to 64 letters, digits or hyphens; default: a new one)')
    .option('-y, --yes', 'Opt out without asking', false)
    .addHelpText('after', OPT_OUT_HELP)
    .action(async (leadId: string, o) => {
      if (o.stage && o.status) return fail('Set --stage or --status, not both at once.');
      if (!oneOf(o.stage, STAGES, '--stage') || !oneOf(o.status, STATUSES, '--status')) return;
      const next = timeFlag(o.nextAction, '--next-action', true);
      if (next === false) return;
      if (!o.stage && !o.status && next === undefined) return fail('Give --stage, --status or --next-action.');
      const requestId = requestIdFlag(o.requestId);
      if (!requestId) return;
      if (o.status === 'opted_out' && !(await confirmDestructive(`Opt lead ${leadId} out (only an owner or admin can undo it)`, o.yes))) return;
      const body: Record<string, unknown> = { requestId };
      if (o.stage) body.stage = o.stage;
      if (o.status) body.status = o.status;
      if (next !== undefined) body.nextActionDate = next;
      const res = await getClient().patch(`/sell/engagement/leads/${seg(leadId)}`, body);
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      if (res.data?.warning) console.error(`Warning: ${res.data.warning}`);
      console.error(`Lead ${leadId}${res.data?.unchanged ? ' unchanged' : ''}: ${engagementLine(res.data?.engagement)}.`);
    });

  engagement
    .command('log <leadId>')
    .description('Record an action done outside LeadGenius (call, email, LinkedIn, WhatsApp) or a note; sends nothing')
    .requiredOption('-t, --type <type>', LOG_TYPES.join(', '))
    .option('--step <n>', 'email_sent: the email step, 1 to 10')
    .option('--outcome <outcome>', `call (required): ${CALL_OUTCOMES.join(', ')}`)
    .option('--meeting-booked', 'call: the lead was reached and a meeting was booked (sets Meeting booked)', false)
    .option('--via <via>', `How the email was sent: ${VIAS.join(', ')} (default manual)`)
    .option('--subject <text>', 'Subject of the email or message (200 characters at most)')
    .option('--body <text>', 'Text sent (4,000 characters at most)')
    .option('--note <text>', 'note_added: the note (required); call: the feedback summary (2,000 characters at most)')
    .option('--followup <date>', 'Follow-up date (ISO)')
    .option('--append-to-notes', 'note_added: also add a dated line to the lead notes', false)
    .option('--request-id <id>', 'Repeat a call safely (8 to 64 letters, digits or hyphens; default: a new one)')
    .addHelpText('after', `
Examples:
  lgp sell engagement log <leadId> --type call --outcome no_answer
  lgp sell engagement log <leadId> --type email_sent --step 1 --via gmail --subject "Hello"
  lgp sell engagement log <leadId> --type note_added --note "Met at the fair" --append-to-notes
The stage follows the action; Answered and Meeting booked never go back on their own.
On an opted-out lead, outbound types answer CONTACT_SUPPRESSED.`)
    .action(async (leadId: string, o) => {
      if (!oneOf(o.type, LOG_TYPES, '--type') || !oneOf(o.outcome, CALL_OUTCOMES, '--outcome') || !oneOf(o.via, VIAS, '--via')) return;
      if (o.type === 'call' && !o.outcome) return fail('--outcome is required for a call.');
      if (o.type !== 'call' && o.outcome) return fail('--outcome is only for --type call.');
      if (o.meetingBooked && o.type !== 'call') return fail('--meeting-booked is only for --type call.');
      if (o.type === 'note_added' && !o.note) return fail('--note is required for --type note_added.');
      const step = intFlag(o.step, '--step', 1, 10);
      if (step === null) return;
      if (step !== undefined && o.type !== 'email_sent') return fail('--step is only for --type email_sent.');
      const followupAt = timeFlag(o.followup, '--followup', false);
      if (followupAt === false) return;
      const requestId = requestIdFlag(o.requestId);
      if (!requestId) return;
      const body: Record<string, unknown> = { type: o.type, requestId };
      if (step !== undefined) body.step = step;
      if (o.outcome) body.outcome = o.outcome;
      if (o.meetingBooked) body.meetingBooked = true;
      if (o.via) body.via = o.via;
      if (o.subject) body.subject = o.subject;
      if (o.body) body.bodyText = o.body;
      if (o.note) body.note = o.note;
      if (followupAt) body.followupAt = followupAt;
      if (o.appendToNotes) body.appendToNotes = true;
      const res = await getClient().post(`/sell/engagement/leads/${seg(leadId)}/activities`, body);
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      if (res.data?.warning) console.error(`Warning: ${res.data.warning}`);
      console.error(`${res.data?.duplicate ? 'Already logged' : 'Logged'} ${o.type} on lead ${leadId}: ${engagementLine(res.data?.engagement)}.`);
    });

  engagement
    .command('notes <leadId>')
    .description("Replace the lead's notes (the Sales CRM notes field), with the app's conflict check")
    .option('--text <text>', 'The new notes')
    .option('-f, --file <path>', 'Read the new notes from a text file')
    .option('--expected-updated-at <iso>', "The lead's updatedAt you edited (default: read now with the current notes)")
    .addHelpText('after', '\nWhen someone changed the notes since, nothing is saved (NOTES_CONFLICT) and the current notes are shown.')
    .action(async (leadId: string, o) => {
      if ((o.text === undefined) === (o.file === undefined)) return fail('Give the notes with --text or --file (one of them).');
      const notes = o.text !== undefined ? o.text : readTextFile(o.file, '--file');
      if (notes === null) return;
      if (notes.length > NOTES_MAX) return fail(`Notes are limited to ${NOTES_MAX.toLocaleString('en-US')} characters (got ${notes.length.toLocaleString('en-US')}).`);
      const c = getClient();
      let expectedUpdatedAt: string | null;
      let baseNotes: string | undefined;
      if (o.expectedUpdatedAt !== undefined) {
        if (Number.isNaN(Date.parse(o.expectedUpdatedAt))) return fail('--expected-updated-at must be the ISO updatedAt of the lead.');
        expectedUpdatedAt = o.expectedUpdatedAt;
      } else {
        const lead = await c.get(`/sell/engagement/leads/${seg(leadId)}${query({ timelineLimit: 1 })}`);
        if (!lead.success) return formatOutput(lead);
        expectedUpdatedAt = typeof lead.data?.lead?.updatedAt === 'string' ? lead.data.lead.updatedAt : null;
        baseNotes = typeof lead.data?.lead?.notes === 'string' ? lead.data.lead.notes : '';
      }
      const res = await c.put(`/sell/engagement/leads/${seg(leadId)}/notes`, { notes, expectedUpdatedAt, ...(baseNotes !== undefined ? { baseNotes } : {}) });
      formatOutput(res);
      if (res.success && !jsonOutput()) console.error(res.data?.unchanged ? 'The notes were already this text.' : `Notes of lead ${leadId} saved.`);
    });

  engagement
    .command('bulk')
    .description(`Set the stage, status, a note or the next action of up to ${BULK_MAX} leads of one client`)
    .requiredOption('-c, --client <id>', 'Client id (every lead must belong to it)')
    .requiredOption('--leads <ids>', `Lead ids, comma-separated (at most ${BULK_MAX})`)
    .option('--stage <stage>', STAGES.join(', '))
    .option('-s, --status <status>', STATUSES.join(', '))
    .option('--note <text>', 'Add this note to each lead (2,000 characters at most)')
    .option('--next-action <date>', 'Next action date (ISO), or none to clear it')
    .option('--request-id <id>', 'Repeat the same change safely (default: a new one)')
    .option('-y, --yes', 'Opt the leads out without asking', false)
    .addHelpText('after', OPT_OUT_HELP)
    .action(async (o) => {
      const leadIds = [...new Set(list(o.leads))];
      if (leadIds.length === 0) return fail('--leads needs at least one lead id.');
      if (leadIds.length > BULK_MAX) return fail(`--leads has ${leadIds.length} ids; send at most ${BULK_MAX} per call.`);
      const next = timeFlag(o.nextAction, '--next-action', true);
      if (next === false) return;
      const actions = [o.stage !== undefined, o.status !== undefined, o.note !== undefined, next !== undefined].filter(Boolean).length;
      if (actions !== 1) return fail('Give exactly one of --stage, --status, --note or --next-action.');
      if (!oneOf(o.stage, STAGES, '--stage') || !oneOf(o.status, STATUSES, '--status')) return;
      const requestId = requestIdFlag(o.requestId);
      if (!requestId) return;
      const body: Record<string, unknown> = { clientId: o.client, leadIds, requestId };
      if (o.stage) Object.assign(body, { action: 'stage', stage: o.stage });
      else if (o.status) Object.assign(body, { action: 'status', status: o.status });
      else if (o.note !== undefined) Object.assign(body, { action: 'note', note: o.note });
      else Object.assign(body, { action: 'nextAction', nextActionDate: next });
      if (o.status === 'opted_out') {
        if (!(await confirmDestructive(`Opt ${leadIds.length} lead${leadIds.length === 1 ? '' : 's'} out (only an owner or admin can undo it)`, o.yes))) return;
        body.confirmCount = leadIds.length;
      }
      const res = await getClient().post('/sell/engagement/bulk', body);
      formatOutput(res);
      if (!res.success || jsonOutput()) return;
      const n = res.data?.counts ?? {};
      console.error(`${n.done ?? 0} done, ${n.unchanged ?? 0} unchanged, ${n.already ?? 0} already done, ${n.refused ?? 0} refused, ${n.failed ?? 0} failed.`);
      if (res.data?.complete === false) {
        process.exitCode = 1;
        console.error(`Some leads failed. Run the same command again with --request-id ${requestId} to retry them.`);
      }
    });
}
