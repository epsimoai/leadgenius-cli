import { Command } from 'commander';
import { getClient, formatOutput, jsonOutput } from '../index.js';
import { resolveClient } from '../client-picker.js';
import { renderTable } from '../utils.js';
import { query } from '../cmd-helpers.js';

// lgp 3.14.0: market territories, read only. GET /territories?client_id= lists the
// MarketTerritory records that Market Intelligence's "Create territory" writes (the ones
// the Territory Workbench lists). Aggregates only: a count under 10 is null and named in
// counts.suppressed. Docs: docs/automation-api/04_Territory_Companies.md of the LeadGenius
// repo, "List Market Territories". The rest of Market Intelligence is web only.

const LIST_HELP = `
Each territory: id, name, country, level, areas, the ICP filters of the session at
hand-off time and its counts (accounts, contacts, with email, with phone). A count
under 10 is shown as "<10" (in --format json it is null and named in
counts.suppressed). No person or company data. Free (read key).

The companies of a territory: lgp companies list -c <client> --territory <id>
Market Intelligence sessions, sizing and the market ICP agent are web only.`;

export const TERRITORY_HINTS: Record<string, string> = {
  CLIENT_ID_REQUIRED: 'Give the client with -c <client_id> (lgp clients list).',
  TERRITORY_NOT_FOUND: 'No market territory with this id in this client. List them with: lgp territories list -c <client>',
  TERRITORIES_UNAVAILABLE: 'The market territories could not be read. Nothing changed; try again in a minute.',
};

function count(counts: any, key: string): string {
  const v = counts?.[key];
  if (typeof v === 'number') return String(v);
  const suppressed: unknown[] = Array.isArray(counts?.suppressed) ? counts.suppressed : [];
  return suppressed.includes(key) ? '<10' : '';
}

function areasText(areas: unknown): string {
  const list = Array.isArray(areas) ? areas.map(String) : [];
  if (list.length <= 4) return list.join(', ');
  return `${list.slice(0, 4).join(', ')} +${list.length - 4}`;
}

export function registerTerritoriesCommands(program: Command) {
  const territories = program
    .command('territories')
    .description('Market territories (read only): the territories Market Intelligence hands off, with their counts');

  territories
    .command('list')
    .description("A client's market territories, newest first (at most 100): GET /territories")
    .option('-c, --client <id>', 'Client ID (prompts if omitted)')
    .addHelpText('after', LIST_HELP)
    .action(async (options) => {
      const c = getClient();
      const clientId = await resolveClient(c, options.client);
      if (!clientId) return;
      const res = await c.get(`/territories${query({ client_id: clientId })}`);
      if (!res.success || jsonOutput()) { formatOutput(res, TERRITORY_HINTS); return; }
      const items: any[] = Array.isArray(res.data) ? res.data : [];
      if (items.length === 0) {
        console.log(`No market territory in client ${clientId}. Create one in the app: Market Intelligence > Create territory.`);
        return;
      }
      renderTable(['ID', 'Name', 'Country', 'Level', 'Areas', 'Accounts', 'Contacts', 'With email', 'With phone', 'Created'], items.map((t) => [
        t?.id ?? '', t?.name ?? '', t?.country ?? '', t?.level ?? '', areasText(t?.areas),
        count(t?.counts, 'accounts'), count(t?.counts, 'contacts'), count(t?.counts, 'contactsWithEmail'), count(t?.counts, 'contactsWithPhone'),
        t?.createdAt ?? '',
      ]));
      console.log(`${items.length} territor${items.length === 1 ? 'y' : 'ies'}. Companies of one: lgp companies list -c ${clientId} --territory <id>`);
    });
}
