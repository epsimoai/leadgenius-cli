import { Command } from 'commander';
import { getClient, formatOutput } from '../index.js';
import { resolveClient } from '../client-picker.js';
import { smartSearch } from '../smart-search.js';
import { readFileSync } from 'fs';
import { fail } from '../utils.js';
import { ApiClient, ApiResponse } from '../../core/api.js';
import { registerAgentSearchCommands } from './agent-search.js';
import { importLeads } from '../import-batches.js';

/** PUT /api/automation/leads accepts at most 25 leads per request. */
export const UPDATE_BATCH_SIZE = 25;

/**
 * Batch update one field on leads from CSV rows ({ id, [field]: value }) with
 * PUT /api/automation/leads, 25 leads per request.
 */
export async function updateLeadsField(client: ApiClient, rows: Record<string, string>[], field: string): Promise<ApiResponse> {
  const leads: { id: string; [k: string]: string }[] = [];
  const skipped: { row: number; error: string }[] = [];
  rows.forEach((row, i) => {
    if (!row.id) skipped.push({ row: i + 2, error: 'Missing id' });
    else if (row[field] === undefined) skipped.push({ row: i + 2, error: `Missing value for ${field}` });
    else leads.push({ id: row.id, [field]: row[field] });
  });

  let updated = 0;
  const errors: any[] = [];
  for (let i = 0; i < leads.length; i += UPDATE_BATCH_SIZE) {
    const batch = leads.slice(i, i + UPDATE_BATCH_SIZE);
    const res = await client.put('/leads', { leads: batch });
    if (!res.success) {
      return {
        ...res,
        success: false,
        error: `${res.error || 'Batch update failed'} (stopped after ${updated} of ${leads.length} leads)`,
        data: { field, rows: rows.length, updated, errors, skipped },
      };
    }
    updated += res.data?.updated ?? 0;
    for (const e of res.data?.errors || []) errors.push({ ...e, index: (e.index ?? 0) + i });
  }

  const failed = errors.length + skipped.length;
  const summary = { field, rows: rows.length, updated, failed, errors, skipped };
  if (failed > 0) {
    return { success: false, error: `${failed} of ${rows.length} rows were not updated`, data: summary };
  }
  return { success: true, data: summary, message: `Updated ${field} on ${updated} leads` };
}

/** Flags of `lgp leads update` and the lead field each one sets. */
export const UPDATE_FLAGS: { option: string; field: string }[] = [
  { option: 'status', field: 'status' },
  { option: 'phoneValidity', field: 'phoneValidity' },
  { option: 'lastCallOutcome', field: 'lastCallOutcome' },
  { option: 'employmentStatus', field: 'employmentStatus' },
  { option: 'nextActionDate', field: 'nextActionDate' },
  { option: 'callFeedback', field: 'callFeedbackSummary' },
  { option: 'personaFit', field: 'personaFitValidation' },
];

/**
 * The body of PUT /leads/{id}: the fields of --data (a JSON object), then the
 * field flags on top. Returns an error message instead when the input is unusable.
 */
export function buildLeadUpdate(options: Record<string, any>): { body: Record<string, any> } | { error: string } {
  let body: Record<string, any> = {};
  if (options.data !== undefined) {
    let parsed: unknown;
    try { parsed = JSON.parse(options.data); } catch (e: any) { return { error: `Invalid JSON in --data. ${e.message}` }; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { error: '--data must be a JSON object of fields, e.g. \'{"notes":"Asked for a demo"}\'.' };
    }
    body = { ...(parsed as Record<string, any>) };
  }
  for (const { option, field } of UPDATE_FLAGS) {
    if (options[option] !== undefined) body[field] = options[option];
  }
  if (options.adjustedScore !== undefined) {
    const n = Number(options.adjustedScore);
    if (String(options.adjustedScore).trim() === '' || !Number.isFinite(n)) return { error: '--adjusted-score must be a number.' };
    body.adjustedLeadScore = n;
  }
  if (Object.keys(body).length === 0) {
    return { error: 'Nothing to update: give --data <json> or a field flag (see lgp leads update --help).' };
  }
  return { body };
}

/** Activity types accepted by POST /leads/{id}/activities (VALID_ACTIVITY_TYPES on the server). */
export const ACTIVITY_TYPES = [
  'linkedin_connection_sent', 'linkedin_connection_accepted', 'linkedin_message_sent', 'linkedin_message_received',
  'linkedin_profile_viewed', 'email_sent', 'email_opened', 'email_clicked', 'email_answered', 'email_bounced',
  'call_completed', 'call_no_answer', 'meeting_scheduled', 'meeting_completed', 'form_submitted', 'website_visited',
  'content_downloaded', 'demo_requested', 'proposal_sent', 'contract_signed', 'custom',
];

export function registerLeadsCommands(program: Command) {
  const leads = program.command('leads').description('Lead management commands');

  leads
    .command('list')
    .description('List leads for a specific client')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .option('-l, --limit <n>', 'Maximum records per page (the server caps it at 50)', '50')
    .option('-t, --next-token <token>', 'Pagination token')
    .option('--fields <fields>', 'Comma-separated fields') // no -f: that is the global --format
    .option('--include-deleted', 'Include soft-deleted leads', false)
    .action(async (options) => {
      const client = getClient();
      const clientId = await resolveClient(client, options.client);
      if (!clientId) return;
      const params = new URLSearchParams({ client_id: clientId, limit: options.limit });
      if (options.nextToken) params.append('nextToken', options.nextToken);
      if (options.fields) params.append('fields', options.fields);
      if (options.includeDeleted) params.append('includeDeleted', 'true');
      formatOutput(await client.get(`/leads?${params}`));
    });

  leads.command('get <id>').description('Retrieve lead detail').action(async (id) => {
    formatOutput(await getClient().get(`/leads/${encodeURIComponent(id)}`));
  });

  leads
    .command('update <id>')
    .description('Update fields on one lead (PUT /leads/{id}). The server drops system and unknown fields; null clears a field')
    .option('--data <json>', 'JSON object of fields, e.g. \'{"notes":"Asked for a demo"}\'')
    .option('--status <status>', 'Lead status')
    .option('--phone-validity <v>', 'Valid, Wrong Number or Disconnected')
    .option('--last-call-outcome <v>', 'Left VM, No Answer, Gatekeeper Blocked or Callback Requested')
    .option('--employment-status <v>', 'Employed, Left Company or Unknown')
    .option('--next-action-date <iso>', 'nextActionDate, ISO 8601 datetime')
    .option('--call-feedback <text>', 'callFeedbackSummary')
    .option('--persona-fit <text>', 'personaFitValidation (non-empty)')
    .option('--adjusted-score <n>', 'adjustedLeadScore (a number)')
    .action(async (id, options) => {
      const built = buildLeadUpdate(options);
      if ('error' in built) { fail(built.error); return; }
      formatOutput(await getClient().put(`/leads/${encodeURIComponent(id)}`, built.body));
    });

  leads
    .command('import')
    .description('Import leads from CSV, JSON file, or inline JSON (large lists are sent in batches)')
    .option('--file <path>', 'CSV or JSON file path')
    .option('--data <json>', 'Inline JSON data')
    .option('-c, --client <id>', 'Client ID (prompts if omitted, required for CSV)')
    .option('--strict', 'Reject on duplicates', false)
    .action(async (options) => {
      const c = getClient();
      let body: any;
      if (options.file) {
        let content: string;
        try { content = readFileSync(options.file, 'utf-8'); } catch (e: any) { fail(`Could not read ${options.file}: ${e.message}`); return; }
        if (options.file.endsWith('.csv')) {
          const { parseCsv } = await import('../csv-parser.js');
          const leads = parseCsv(content);
          if (leads.length === 0) { fail('No leads found in CSV.'); return; }
          const clientId = await resolveClient(c, options.client);
          if (!clientId) return;
          leads.forEach(l => l.client_id = clientId);
          console.error(`  Importing ${leads.length} leads from CSV...`);
          body = { leads, strictMode: options.strict };
        } else {
          try { body = JSON.parse(content); } catch (e: any) { fail('Invalid JSON. ' + e.message); return; }
        }
      } else if (options.data) {
        try { body = JSON.parse(options.data); } catch (e: any) { fail('Invalid JSON. ' + e.message); return; }
      } else { fail('--file or --data required.'); return; }
      formatOutput(await importLeads(c, body, (m) => console.error(m)));
    });

  leads
    .command('search')
    .description('Search leads (exact match): by email, by first name (and last name), or by company/LinkedIn URL')
    .option('-q, --query <text>', 'Smart search: email, "First Last", first name, or URL')
    .option('--email <email>')
    .option('--first-name <name>')
    .option('--last-name <name>', 'Only with --first-name')
    .option('--company-url <url>')
    .option('--linkedin-url <url>')
    .option('--client <id>')
    .action(async (options) => {
      const c = getClient();
      const extra: Record<string, string> = {};
      if (options.client) extra.client_id = options.client;

      if (options.query) {
        formatOutput(await smartSearch(c, options.query, extra));
      } else {
        // Explicit flags
        if (options.lastName && !options.firstName) {
          fail('--last-name needs --first-name: the API looks up leads by first name, then narrows by last name.');
          return;
        }
        const params = new URLSearchParams(extra);
        if (options.email) params.append('email', options.email);
        if (options.firstName) params.append('firstName', options.firstName);
        if (options.lastName) params.append('lastName', options.lastName);
        if (options.companyUrl) params.append('companyUrl', options.companyUrl);
        if (options.linkedinUrl) params.append('linkedinUrl', options.linkedinUrl);
        formatOutput(await c.get(`/leads/search?${params}`));
      }
    });

  leads
    .command('dedup')
    .description('Find duplicate groups')
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .requiredOption('-m, --match <fields>', 'Match fields (comma-separated)')
    .action(async (options) => {
      const client = getClient();
      const clientId = await resolveClient(client, options.client);
      if (!clientId) return;
      formatOutput(await client.post('/leads/deduplicate', { client_id: clientId, matchFields: options.match.split(',') }));
    });

  leads
    .command('dedup-resolve')
    .description('Merge duplicates into keep lead')
    .requiredOption('--keep <id>', 'Lead ID to keep')
    .requiredOption('--merge <ids>', 'Comma-separated lead IDs to merge')
    .action(async (options) => {
      formatOutput(await getClient().post('/leads/deduplicate/resolve', { keepLeadId: options.keep, mergeLeadIds: options.merge.split(',') }));
    });

  leads
    .command('transfer')
    .description('Transfer leads between clients')
    .requiredOption('--from <id>', 'Source client ID')
    .requiredOption('--to <id>', 'Target client ID')
    .option('--all', 'Transfer all leads', false)
    .option('--lead-ids <ids>', 'Comma-separated lead IDs to transfer (instead of --all)')
    .option('--skip-source-validation', 'Allow a source client that no longer exists (orphaned leads)', false)
    .option('--dry-run', 'Preview only', false)
    .action(async (options) => {
      if (!options.all && !options.leadIds) { fail('Give --all or --lead-ids <ids>.'); return; }
      const body: Record<string, any> = { fromClientId: options.from, toClientId: options.to, transferAll: options.all, dryRun: options.dryRun };
      if (options.leadIds) body.leadIds = options.leadIds.split(',').map((s: string) => s.trim()).filter(Boolean);
      if (options.skipSourceValidation) body.skipSourceValidation = true;
      formatOutput(await getClient().post('/leads/transfer', body));
    });

  leads
    .command('activity <leadId>')
    .description('Log engagement activity')
    .requiredOption('-t, --type <type>', `Activity type: ${ACTIVITY_TYPES.join(', ')}`)
    .option('--notes <text>', 'Activity notes')
    .option('--metadata <json>', 'JSON metadata')
    .action(async (leadId, options) => {
      const body: any = { type: options.type };
      if (options.notes) body.notes = options.notes;
      if (options.metadata) { try { body.metadata = JSON.parse(options.metadata); } catch { fail('Invalid JSON metadata.'); return; } }
      formatOutput(await getClient().post(`/leads/${encodeURIComponent(leadId)}/activities`, body));
    });

  leads.command('activities <leadId>').description('Get engagement history').action(async (leadId) => {
    formatOutput(await getClient().get(`/leads/${encodeURIComponent(leadId)}/activities`));
  });

  leads.command('validate-ownership').description('Scan for ownership issues').action(async () => {
    formatOutput(await getClient().post('/leads/validate-ownership'));
  });

  leads
    .command('update-batch')
    .description('Batch update one field on leads from a CSV with an id column and the field column (PUT /leads, 25 per request)')
    .option('--client-id <id>', 'Not used: the API checks that each lead belongs to your company')
    .requiredOption('--field <f>', 'Field to update')
    .requiredOption('--csv <path>', 'CSV file path (columns: id, <field>)')
    .action(async (options) => {
      let content: string;
      try { content = readFileSync(options.csv, 'utf-8'); } catch (e: any) { fail('Error reading CSV: ' + e.message); return; }
      const { parseCsv } = await import('../csv-parser.js');
      const rows = parseCsv(content);
      if (rows.length === 0) { fail('No rows found in CSV.'); return; }
      if (!rows.some(r => r.id !== undefined)) { fail('The CSV has no id column.'); return; }
      if (!rows.some(r => r[options.field] !== undefined)) { fail(`The CSV has no ${options.field} column.`); return; }
      formatOutput(await updateLeadsField(getClient(), rows, options.field));
    });

  leads
    .command('prune-blanks')
    .description('Not available: the API has no route to delete blank leads in bulk')
    .option('--client-id <id>', 'Client ID')
    .option('--dry-run', 'Preview only', false)
    .option('-y, --yes', 'Confirm the delete without prompting', false)
    .action(async () => {
      fail(
        'lgp leads prune-blanks is not available: the LeadGenius API has no route to delete blank leads in bulk.',
        'POST /leads/purge only removes leads that are already soft-deleted, and needs an admin key. Use the LeadGenius web app.',
      );
    });
  // lgp 3.14.0: Find leads with Epsimo AI (commands/agent-search.ts).
  registerAgentSearchCommands(leads);
}
