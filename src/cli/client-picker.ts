import { select } from '@inquirer/prompts';
import { ApiClient, ApiResponse } from '../core/api.js';

export interface ClientRecord { id: string; client_id: string; clientName: string; companyURL?: string; description?: string }

/** Thrown when the client list could not be read from the API. */
export class ClientListError extends Error {
  constructor(public response: ApiResponse) {
    super(response.error || 'Could not list clients');
  }
}

let cachedClients: ClientRecord[] | null = null;

/** List the company's clients (GET /tables/Client). Throws ClientListError when the API call fails. */
export async function fetchClients(apiClient: ApiClient): Promise<ClientRecord[]> {
  if (cachedClients) return cachedClients;
  const res = await apiClient.get('/tables/Client?limit=100');
  if (res.success && Array.isArray(res.data)) {
    cachedClients = res.data as ClientRecord[];
    return cachedClients;
  }
  throw new ClientListError(res.success ? { success: false, error: 'Unexpected response from GET /tables/Client' } : res);
}

export function clearClientCache() { cachedClients = null; }

function printApiError(res: ApiResponse) {
  console.error(`Error: ${res.error || 'Request failed'}`);
  if (res.details) console.error(`  ${res.details}`);
  if (res.code) console.error(`  Code: ${res.code}`);
}

function clientLabel(c: ClientRecord): string {
  return `${c.clientName || c.client_id}${c.description ? ` — ${c.description}` : ''}`;
}

/** Interactive client picker. Returns null (and sets exit code 1) when there is nothing to pick. */
export async function pickClient(apiClient: ApiClient, message = 'Select client'): Promise<string | null> {
  let clients: ClientRecord[];
  try {
    clients = await fetchClients(apiClient);
  } catch (e) {
    if (e instanceof ClientListError) { printApiError(e.response); process.exitCode = 1; return null; }
    throw e;
  }
  if (clients.length === 0) {
    console.error('  No clients found. Create one first with `lgp clients create -n <name>`.');
    process.exitCode = 1;
    return null;
  }
  const choices = clients.map(c => ({ name: clientLabel(c), value: c.client_id }));
  choices.push({ name: '✏️  Enter ID manually', value: '__manual__' });
  const val = await select({ message, choices });
  if (val === '__manual__') {
    const { input } = await import('@inquirer/prompts');
    return input({ message: 'Client ID:' });
  }
  return val;
}

export function isInteractive(): boolean {
  return !!process.stdin.isTTY && !!process.stdout.isTTY;
}

/**
 * For CLI commands: use the --client flag if given. Otherwise prompt with the
 * picker on a terminal. Without a terminal, print the clients with their ids
 * and fail (exit code 1) so the caller can re-run with the flag.
 */
export async function resolveClient(apiClient: ApiClient, flagValue?: string, flagName = '-c <client_id>'): Promise<string | null> {
  if (flagValue) return flagValue;
  if (isInteractive()) return pickClient(apiClient);

  let clients: ClientRecord[];
  try {
    clients = await fetchClients(apiClient);
  } catch (e) {
    if (e instanceof ClientListError) { printApiError(e.response); process.exitCode = 1; return null; }
    throw e;
  }
  process.exitCode = 1;
  if (clients.length === 0) {
    console.error('Error: no client given, and this company has no clients. Create one with `lgp clients create -n <name>`.');
    return null;
  }
  console.error(`Error: no client given and no terminal to pick one. Re-run with ${flagName}. Clients:`);
  for (const c of clients) console.error(`  ${c.client_id}  ${clientLabel(c)}`);
  return null;
}
