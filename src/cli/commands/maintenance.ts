import { Command } from 'commander';
import { getClient, formatOutput } from '../index.js';
import type { ApiClient, ApiResponse } from '../../core/api.js';

const MAX_PAGES = 50;

/**
 * Every Maintenance record of one type, newest first. Reads all pages of the tables API, and matches
 * the type in any case (records hold both `bug` and `BUG`).
 */
async function listMaintenance(client: ApiClient, type: 'bug' | 'enhancement'): Promise<ApiResponse> {
  const res = await client.get('/tables/Maintenance?limit=1000');
  if (!res.success || !Array.isArray(res.data)) return res;
  const rows: any[] = [...res.data];
  let next: string | undefined = res.nextToken;
  for (let page = 1; next && page < MAX_PAGES; page++) {
    const more = await client.get(`/tables/Maintenance?limit=1000&nextToken=${encodeURIComponent(next)}`);
    if (!more.success || !Array.isArray(more.data)) return more;
    rows.push(...more.data);
    next = more.nextToken;
  }
  res.data = rows
    .filter((r) => String(r.type).toLowerCase() === type)
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
  if (next) res.nextToken = next;
  else delete res.nextToken;
  return res;
}

export function registerMaintenanceCommands(program: Command) {
  const maintenance = program.command('maintenance').description('Maintenance commands');

  const bugs = maintenance.command('bugs').description('Bug reports');

  bugs.command('list').description('List bug reports').action(async () => {
    formatOutput(await listMaintenance(getClient(), 'bug'));
  });

  bugs
    .command('report')
    .description('Report a bug')
    .requiredOption('--desc <text>', 'Bug description')
    .option('--email <email>', 'Contact email')
    .action(async (options) => {
      formatOutput(await getClient().post('/tables/Maintenance', {
        type: 'bug',
        description: options.desc,
        userEmail: options.email,
        status: 'open',
      }));
    });

  const enhancements = maintenance.command('enhancements').description('Enhancement requests');

  enhancements.command('list').description('List enhancement requests').action(async () => {
    formatOutput(await listMaintenance(getClient(), 'enhancement'));
  });

  enhancements
    .command('request')
    .description('Request enhancement')
    .requiredOption('--desc <text>', 'Enhancement description')
    .option('--email <email>', 'Contact email')
    .action(async (options) => {
      formatOutput(await getClient().post('/tables/Maintenance', {
        type: 'enhancement',
        description: options.desc,
        userEmail: options.email,
        status: 'open',
      }));
    });
}
