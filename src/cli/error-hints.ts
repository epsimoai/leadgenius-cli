import type { ApiResponse } from '../core/api.js';
import { BUY_CREDITS_MESSAGE } from './utils.js';

// Readable explanations of the refusals that the automation routes share.
// Codes and their meaning: docs/automation-api/01_Authentication.md ("Who a key
// acts as") and the per-route pages (19 Workbench, 20 Prompts, 21 Company
// Workbench, 22 Credits, 03 Tasks, 08 Tables; 3.3.0: 17 Enrichment Services,
// 23 Source Leads, 24 Sell, 04 Territory Companies; 3.4.0: 25 CRM Sync; 3.6.0: 26 Sell Responses,
// 27 Sell Engagement; 3.7.0: 28 Sell LinkedIn; 3.12.0: 29 Sell Autopilot; 3.13.0: 26 Sell Responses,
// Epsimo AI analysis) of the LeadGenius repo.

export const API_KEYS_PAGE = 'https://app.leadgenius.app/settings-api-keys';

function detailsObject(res: ApiResponse): Record<string, any> {
  return res.details && typeof res.details === 'object' && !Array.isArray(res.details) ? res.details : {};
}

/** One line per field error of a 422 (`details.fieldErrors`). */
function fieldErrorLines(details: Record<string, any>): string | undefined {
  const errors = Array.isArray(details.fieldErrors) ? details.fieldErrors : [];
  if (errors.length === 0) return undefined;
  return ['Fields to fix:', ...errors.slice(0, 20).map((e: any) =>
    `  ${e?.field ?? '?'}${e?.code ? ` (${e.code})` : ''}: ${e?.message ?? ''}`.trimEnd())].join('\n');
}

/** A hint for a failed response, or undefined when the server message is enough. */
export function errorHint(res: ApiResponse): string | undefined {
  if (!res || res.success !== false) return undefined;
  const d = detailsObject(res);
  switch (res.code) {
    case 'INSUFFICIENT_PERMISSIONS':
      return `This API key's access level is too low for this command (read < read & write < full access). Create a key with more access in Settings > API keys: ${API_KEYS_PAGE}`;
    case 'COMPANY_MISMATCH':
      return 'The person who created this API key now works in another company, so the key can no longer act for its own company. Create a new key in the company you want to use.';
    case 'COMPANY_MEMBERSHIP_REQUIRED':
      return 'The person who created this API key is no longer an active member of its company. Ask a company owner or admin for a new key.';
    case 'KEY_OWNER_UNKNOWN':
      return 'This API key has no known creator, so it cannot act as a company member. Create a new key in Settings > API keys.';
    case 'ADMIN_ROLE_REQUIRED':
      return "Only a company owner or admin can do this. A key acts as the person who created it, with that person's current role: use a key created by an owner or admin.";
    case 'API_KEY_REQUIRED':
      return 'This command needs an API key (set LGP_API_KEY). An admin key alone has no company to act for.';
    case 'NO_CREDITS':
    case 'INSUFFICIENT_CREDITS':
    case 'ENRICHMENT_INSUFFICIENT_CREDITS': {
      const balance = d.balance ?? d.available ?? d.remaining;
      return `${balance !== undefined ? `Credits left: ${balance}${d.credits !== undefined ? ` (about ${d.credits} needed)` : ''}. ` : ''}${BUY_CREDITS_MESSAGE}`;
    }
    case 'RUN_ACTIVE':
      return d.runId
        ? `A run of this workflow is already active. Follow it with: lgp workbench runs get ${d.runId}`
        : 'A run of this workflow is already active. List it with: lgp workbench runs list --status running';
    case 'DEFINITION_CHANGED':
      return 'Someone saved this workflow after you read it. Read it again (lgp workbench definitions get <id>), apply your change and send the new updatedAt.';
    case 'DEFINITION_INVALID':
    case 'INVALID_EXPORT_OPTIONS':
    case 'VALIDATION_ERROR':
      return fieldErrorLines(d);
    case 'CLIENT_NAME_TAKEN': {
      const existing = d.existingClient;
      return existing?.client_id
        ? `A client with this name already exists: client_id ${existing.client_id} (${existing.clientName ?? ''}). Use that id with -c, or choose another name.`
        : 'A client with this name already exists in your company. Choose another name.';
    }
    case 'CREDITS_CONFIRMATION_REQUIRED': {
      const credits = d.estimate ?? d.credits;
      return credits !== undefined && typeof credits !== 'object'
        ? `The credit estimate is now ${credits}${d.companies !== undefined ? ` for ${d.companies} companies` : d.leads !== undefined ? ` for ${d.leads} leads` : ''}. Nothing was started. Run the command again to confirm the new estimate.`
        : 'The credit estimate changed. Nothing was started. Run the command again to confirm the new estimate.';
    }
    case 'NOT_FOUND_OR_ACCESS_DENIED':
      return "Not found, or it belongs to a client that the key's creator cannot access.";
    // --- lgp 3.3.0 routes ---
    case 'ENRICHMENT_RUN_COST_CHANGED':
    case 'PROMPT_TEST_COST_CHANGED': {
      const e = d.estimate && typeof d.estimate === 'object' ? d.estimate : {};
      const credits = e.credits ?? e.maxCredits;
      return `The scope or cost changed since the estimate${credits !== undefined ? ` (now at most ${credits} credits${e.items !== undefined ? ` for ${e.items} calls` : e.calls !== undefined ? ` for ${e.calls} calls` : ''})` : ''}. Nothing was started. Run the command again to see and confirm the new estimate.`;
    }
    case 'RUN_NOTHING_TO_DO':
      return 'No lead in scope needs these services: their output fields are already filled. Use --overwrite to replace values, or another --services / --only-empty.';
    case 'ENRICHMENT_RUN_NOT_AVAILABLE':
    case 'ENRICHMENT_CATALOG_NOT_AVAILABLE':
    case 'PROMPT_TEST_NOT_AVAILABLE':
      return 'This needs the AWS batch runtime, which is not enabled for your company on this site. `lgp enrichment-services catalog list` shows the runtime.';
    case 'BILLING_OWNER_UNKNOWN':
    case 'BILLING_OWNER_NOT_ELIGIBLE':
      return 'The company owner has no connected Epsimo AI project to bill. The owner connects one in the LeadGenius app.';
    case 'BILLING_LOOKUP_FAILED':
      return "The company owner's credits could not be checked. Nothing was called or charged. Try again in a minute.";
    case 'CREDENTIAL_MANAGER_REQUIRED':
    case 'PROMPT_COACH_MANAGER_REQUIRED':
      return "Only a company owner or admin can do this. A key acts as the person who created it, with that person's current role: use a key created by an owner or admin.";
    case 'ENRICHMENT_CREDENTIAL_REQUIRED':
    case 'CREDENTIAL_NOT_FOUND':
      return 'Name a connection saved in the app with --credential (ids: lgp enrichment-services credentials). Keys are saved in the app only: Settings > Enrichment Workbench > Connections.';
    case 'CREDENTIAL_PROVIDER_MISMATCH':
      return 'The connection is for another provider. Pick a connection whose provider matches --preset (lgp enrichment-services credentials).';
    case 'CREDENTIAL_HOST_MISMATCH':
      return "A custom API may only call the host of its connection. Fix the host in --config-file, or use the connection saved for that host.";
    case 'PROVIDER_INVALID':
    case 'PROVIDER_OPERATION_INVALID':
      return 'Unknown provider or operation. See lgp enrichment-services provider --help for the list.';
    case 'OUTPUT_MAPPING_INVALID':
    case 'OUTPUT_MAPPING_WHOLE_ANSWER_REFUSED':
    case 'PROVIDER_SERVICE_FIELD_INVALID':
      return d.field ? `Field to fix: ${d.field}.` : undefined;
    case 'CATALOG_ENTRY_UNKNOWN':
      return 'Unknown catalog entry. List the entry ids with: lgp enrichment-services catalog list';
    case 'IDEMPOTENCY_KEY_REUSED':
      return 'This --idempotency-key was already used to install another service. Use a new key.';
    case 'PROMPT_TEST_NO_ICP':
      return 'The client has no ICP. Add one in the app before testing a prompt on its leads.';
    case 'PROMPT_TEST_NO_LEADS':
      return 'The client has no lead the test can use. Pick another client with -c.';
    case 'PROMPT_TEST_NO_CHANGE':
      return 'This version is the same as the active prompt: there is nothing to compare.';
    case 'SDR_SETTINGS_MISSING':
      return 'The company has no SDR AI settings yet. Set them up in the app first.';
    case 'PROMPT_TEST_NOT_FOUND':
      return 'Unknown or expired test, or a test started by another person (only the creator of the key that started it can read it).';
    case 'CLIENT_FORBIDDEN':
      return "The key's creator cannot use this client. Pick a client they have access to (lgp clients list).";
    case 'CLIENT_NOT_FOUND':
      return "No client with this id in your company, or one the key's creator cannot use. List them with: lgp clients list";
    case 'DEDUP_UNAVAILABLE':
      return 'The duplicate check could not read the target leads, so nothing was copied. Try again.';
    case 'SERVICE_OFF':
      return 'This enrichment service is turned off. Turn it on in the app, or with lgp enrichment-services provider update <id> --active true for a provider service.';
    // --- lgp 3.4.0: CRM sync (docs/automation-api/25_CRM_Sync.md) ---
    case 'LEADS_CONFIRMATION_REQUIRED':
      return `The number of leads changed since the estimate${d.leads !== undefined ? ` (now ${d.leads}${d.credits !== undefined ? `, about ${d.credits} credits` : ''})` : ''}. Nothing was started. Run the command again to see and confirm the new count.`;
    case 'COMPANIES_CONFIRMATION_REQUIRED':
      return `The number of companies changed since the estimate${d.companies !== undefined ? ` (now ${d.companies})` : ''}. Nothing was started. Run the command again to see and confirm the new count.`;
    case 'LEADS_IN_FLIGHT':
      return d.leads === 0
        ? 'Every selected lead is already being synced. Wait until that sync ends (lgp sell crm-sync history).'
        : `${d.inFlight !== undefined ? `${d.inFlight} of the selected leads are` : 'Some selected leads are'} already being synced. Re-run with --exclude-in-flight to leave them out.`;
    case 'CUSTOM_CRM_FIRST_LEAD_ONLY':
      return 'Your CRM assistant reaches the CRM through an MCP server that LeadGenius cannot check, so the first sync is limited to 1 lead. ' +
        'Sync one lead with `lgp sell crm-sync start -c <client> --leads <leadId>`; once it is created, updated or unchanged in your CRM, larger syncs (also of Workbench runs and companies) are allowed.';
    case 'CRM_TARGET_REQUIRED':
      return 'No CRM assistant is set up for leads. Set it up in the app: Sell > Sync with CRM, "CRM assistant" (an owner or admin who owns the Epsimo AI project).';
    case 'PROJECT_REQUIRED':
    case 'ASSISTANT_REQUIRED':
      return 'The Company Workbench CRM settings have no Epsimo AI Agents project or assistant. Check them with `lgp company-workbench crm settings get`; the CRM assistant is set up in the app (Sell > Sync with CRM).';
    case 'PROJECT_NOT_CONNECTED':
      return 'This Epsimo AI Agents project is not connected to your company. Use one of connectedProjectIds from `lgp company-workbench crm settings get`.';
    case 'CRM_STEP_RUNNING':
      return 'The run\'s own CRM step is syncing. Wait until it ends (lgp workbench runs get <runId> --watch), then sync.';
    case 'REQUEST_IN_PROGRESS':
      return 'A start with this requestId is still being recorded. Wait a few seconds and run the same command (same --request-id) again: it returns that sync.';
    case 'SYNC_TOO_LARGE':
      return 'Too many for one sync: a Sell sync takes up to 20,000 leads (20 parts of 1,000), a Workbench run sync 1,000 leads, a company sync 500 companies. Narrow the selection.';
    case 'PART_IN_PROGRESS':
      return 'A part of this sync is still running. Wait for it with `lgp sell crm-sync status <runId> --wait`, then try again.';
    case 'NO_MORE_PARTS':
      return 'Every part of this sync has started. Follow it with `lgp sell crm-sync status <runId> --wait`.';
    case 'PART_ALREADY_STARTED':
      return 'This part is already being started (by another call). Follow it with `lgp sell crm-sync status <runId> --wait`.';
    case 'LEADS_INDEX_UNAVAILABLE':
      return 'The lead index of this client is being updated. Nothing was started. Try again in a few minutes.';
    case 'SELL_QUEUE_UNAVAILABLE':
    case 'SELL_STORE_UNAVAILABLE':
      return 'The sync could not be recorded or queued. Nothing was charged. Try again in a minute.';
    case 'LEAD_CRM_NOT_ENABLED_FOR_COMPANY':
    case 'SDR_NOT_ENABLED_FOR_COMPANY':
      return 'Assistant runs on the AWS runtime are not enabled for your company, so CRM syncs cannot run on this site.';
    // --- lgp 3.6.0: Sell Responses, Signal radar, opt-out list, Engagement (docs/automation-api/26 and 27) ---
    case 'VIEWER_READ_ONLY':
      return "The person who created this API key is a viewer: they can read Sell pages but not change them. Use a key created by a member, admin or owner.";
    case 'OPT_OUT_UNDO_ADMIN_ONLY':
      return 'Only a company owner or admin can take a lead out of Opted out. Use a key created by an owner or admin, or ask one to do it in the app.';
    case 'CONTACT_SUPPRESSED':
      return 'This lead opted out (or its email is on the opt-out list), so no outbound action can be logged. Check with `lgp sell engagement get <leadId>`.';
    case 'NOTES_CONFLICT':
      return `Someone changed these notes since you read them; nothing was saved.${typeof d.currentNotes === 'string' ? ` Current notes:\n${d.currentNotes}\n` : ' '}Run the command again to save over the new version.`;
    case 'OPT_OUT_CONFIRMATION_REQUIRED':
      return `Opting out several leads needs a confirmation${d.count !== undefined ? ` of ${d.count} leads` : ''}. Run the command again and confirm (or add --yes).`;
    case 'BULK_TOO_LARGE':
      return `Send at most ${d.maxLeads ?? 200} leads per call: split --leads into parts.`;
    case 'SOURCES_ADMIN_ONLY':
      return 'Only a company owner or admin can list the inbound sources. Use a key created by an owner or admin.';
    case 'CONVERSATION_NOT_FOUND':
      return 'No such conversation in your company, or one of a client the key\'s creator cannot use. List them with: lgp sell responses list -c <client>';
    // --- lgp 3.7.0: Sell LinkedIn (docs/automation-api/28_Sell_LinkedIn.md) ---
    case 'ACTION_NOT_FOUND':
      return 'No such action in your own LinkedIn queue: the CLI reads and cancels only the actions of the person who created the API key. List them with: lgp sell linkedin queue list --status queued';
    case 'ACTION_SENDING':
      return 'This LinkedIn action is being sent right now and can no longer be cancelled. Check it with: lgp sell linkedin queue list';
    case 'ACTION_CHANGED':
      return 'The action changed while cancelling (the queue moved it). Read the queue again with: lgp sell linkedin queue list';
    case 'LINKEDIN_QUEUE_NOT_FOUND':
      return 'The CLI reads only the LinkedIn queue of the person who created the API key; there is no option for a teammate\'s queue.';
    // --- lgp 3.12.0: Sell Engagement autopilot (docs/automation-api/29_Sell_Autopilot.md) ---
    case 'RUN_NOT_FOUND':
      return 'No such autopilot run that the creator of this API key can see (another company, a client they cannot use, or another member\'s run when they see only their own leads).';
    case 'NOT_RUN_OWNER':
      return 'Only the member who started this run, or a company owner or admin, can pause or resume it or its leads. Use a key created by one of them.';
    case 'RUN_DONE':
      return 'This run has ended: it can no longer be paused or resumed. Start a new run in the app (Sell > Engagement autopilot).';
    case 'RUN_CHANGED':
    case 'AUTOPILOT_LEAD_CHANGED':
      return 'The run or the lead changed during the call. Read it again with `lgp sell autopilot runs get <runId>`, then try again.';
    case 'AUTOPILOT_PAUSED_ALL':
      return 'Pause all is on for your company, so no run can be resumed. A company owner or admin clicks Resume all in the app (Sell > Engagement autopilot).';
    case 'LEAD_NOT_ACTIVE':
      return 'Only an active lead can be paused. Check its state with `lgp sell autopilot leads list <runId>`.';
    case 'LEAD_STOPPED':
      return 'This lead stopped (it replied, opted out or ended), so it cannot be resumed. Its timeline: `lgp sell engagement timeline <leadId>`.';
    case 'RUN_PLAYBOOK_INVALID':
      return "The run's copy of its playbook cannot be read. Open the run in the app (Sell > Engagement autopilot).";
    case 'AUTOPILOT_UNAVAILABLE':
    case 'AUTOPILOT_SAVE_FAILED':
      return 'Autopilot could not be read or saved just now. Read the run again with `lgp sell autopilot runs get <runId>` and try again in a minute.';
    // --- lgp 3.13.0: Responses Epsimo AI analysis settings, instructions, test, actions (docs/automation-api/26_Sell_Responses.md) ---
    case 'MODEL_PRICE_CONFIRMATION_REQUIRED':
      return `A model change needs its live price confirmed${typeof d.creditsPerThread === 'number' ? ` (${d.model ?? 'the new model'}: ${d.creditsPerThread} credits per thread)` : ''}. Nothing was saved. Run \`lgp sell responses ai set --model <model>\` on a terminal to confirm, or add --yes.`;
    case 'AUTO_CONFIRMATION_REQUIRED':
      return 'Automatic mode needs its price and estimate confirmed. Nothing was saved. Run `lgp sell responses ai set --mode auto` on a terminal to confirm, or add --yes.';
    case 'AUTOMATIC_NOT_AVAILABLE':
      return 'Automatic mode is not open to your company yet; nothing was priced or saved. On click (--mode click) works as usual.';
    case 'MODEL_NOT_ALLOWED':
      return 'The models Epsimo AI Responses can use are in options.models of: lgp --format json sell responses ai settings';
    case 'ACTION_MODE_NOT_ALLOWED':
      return 'Stage Meeting booked can never run automatically: use --action stage=suggest or stage=off.';
    case 'UNKNOWN_FIELD':
    case 'INVALID_SETTING':
      return d.field ? `The setting ${d.field} was refused. Current settings and choices: lgp sell responses ai settings` : undefined;
    case 'SETTINGS_CHANGED':
      return 'Someone changed the Epsimo AI settings at the same time; nothing was saved. Read them again (lgp sell responses ai settings) and run the command again.';
    case 'PRICE_UNAVAILABLE':
    case 'AI_SETTINGS_NOT_SAVED':
      return 'Nothing was saved. Try again in a minute.';
    case 'PROMPT_TEXT_REQUIRED':
      return 'Give the instructions with --text <text> or --file <path>.';
    case 'PROMPT_TEXT_TOO_LONG':
      return 'Epsimo AI instructions are limited to 4,000 characters.';
    case 'PROMPT_VERSION_NOT_FOUND':
      return 'No such instruction version in this scope (company, or the --client given). List them with: lgp sell responses ai prompts [--client <id>]';
    case 'PROMPT_VERSION_CONFLICT':
    case 'PROMPT_ACTIVE_CONFLICT':
      return 'The instructions changed at the same time. Read them again with `lgp sell responses ai prompts` and run the command again.';
    case 'PROMPT_TEST_LIMIT':
      return `The free prompt tests of your company are used up for today (${d.limit ?? 30} a day, shared with the autopilot step tests)${typeof d.resetAt === 'string' ? `; they reset at ${d.resetAt}` : ''}.`;
    case 'PROMPT_TEST_BUSY':
      return 'Another prompt test is starting. Run the command again in a moment.';
    case 'PROMPT_TEST_UNAVAILABLE':
      return 'The free prompt test is not available right now. Try again later.';
    case 'SAMPLE_TOO_LONG':
      return 'A sample message is limited to 4,000 characters.';
    case 'SAMPLE_REQUIRED':
      return 'Give a sample message with --text or --file, or a stored reply with --conversation <id>.';
    case 'PAID_FLOW_REQUIRED':
      return 'This action is paid (suggested reply, CRM note or task): run it first with its price confirmation (a suggested reply: lgp sell responses draft <conversationId>), then mark it applied with --completed.';
    case 'ALERT_AUTOMATIC_ONLY':
      return 'Alerts are sent by the automatic Epsimo AI run only; they cannot be applied by hand. Dismiss it with `lgp sell responses action-dismiss`.';
    case 'ACTION_NOT_PENDING':
      return 'This Epsimo AI action is not waiting for a decision (it was already applied, dismissed or undone). See ai.actions in: lgp --format json sell responses get <conversationId>';
    case 'ACTION_NOT_APPLIED':
      return 'Only an applied Epsimo AI action can be undone. See ai.actions in: lgp --format json sell responses get <conversationId>';
    case 'ACTION_NOT_UNDOABLE':
      return 'This action cannot be undone: paid actions (suggested reply, CRM note or task) and Stage Meeting booked stay as they are.';
    case 'USE_OPT_OUT_UNDO':
      return 'An opt-out is undone in the app, from the conversation, by a company owner or admin (it also takes the contact off the platform blacklist).';
    case 'CONVERSATION_OPTED_OUT':
      return 'This contact opted out: Epsimo AI does not act on the conversation any more.';
    case 'CONVERSATION_CHANGED':
      return 'The conversation changed during the call. Read it again with `lgp sell responses get <conversationId>` and run the command again.';
    case 'AI_ACTION_NOT_SAVED':
      return 'The action could not be saved; nothing changed. Try again in a minute.';
    case 'ROUTE_NOT_FOUND':
    case 'NETWORK_ERROR':
      return undefined;
  }
  if (res.httpStatus === 401) {
    return `The API key was refused. Set LGP_API_KEY to a key from Settings > API keys (${API_KEYS_PAGE}), or run \`lgp config set api-key\` (it prompts for the key).`;
  }
  if (res.httpStatus === 402) return BUY_CREDITS_MESSAGE;
  return undefined;
}

/** Print the hint of a failed response to stderr. `hints`: a command's own hints, by code, in place of the shared ones. */
export function explainError(res: ApiResponse, hints?: Record<string, string | undefined>): void {
  const own = !!hints && typeof res?.code === 'string' && Object.prototype.hasOwnProperty.call(hints, res.code);
  const hint = own ? hints![res.code as string] : errorHint(res);
  if (hint) console.error(hint);
}
