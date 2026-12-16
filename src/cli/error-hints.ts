import type { ApiResponse } from '../core/api.js';
import { BUY_CREDITS_MESSAGE } from './utils.js';

// Readable explanations of the refusals that the automation routes share.
// Codes and their meaning: docs/automation-api/01_Authentication.md ("Who a key
// acts as") and the per-route pages (19 Workbench, 20 Prompts, 21 Company
// Workbench, 22 Credits, 03 Tasks, 08 Tables) of the LeadGenius repo.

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
      const balance = d.balance ?? d.available;
      return `${balance !== undefined ? `Credits left: ${balance}. ` : ''}${BUY_CREDITS_MESSAGE}`;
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
    case 'CREDITS_CONFIRMATION_REQUIRED':
      return d.estimate !== undefined
        ? `The credit estimate is now ${d.estimate}${d.companies !== undefined ? ` for ${d.companies} companies` : ''}. Run the command again to confirm the new estimate.`
        : 'The credit estimate changed. Run the command again to confirm the new estimate.';
    case 'NOT_FOUND_OR_ACCESS_DENIED':
      return "Not found, or it belongs to a client that the key's creator cannot access.";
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

/** Print the hint of a failed response to stderr. */
export function explainError(res: ApiResponse): void {
  const hint = errorHint(res);
  if (hint) console.error(hint);
}
