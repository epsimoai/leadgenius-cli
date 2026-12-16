import { Command } from 'commander';
import { getClient, formatOutput } from '../index.js';

export function registerSharesCommands(program: Command) {
  const shares = program.command('shares').description('Shared link management');

  shares
    .command('list')
    .description('List shared links')
    .option('-s, --status <status>', 'active|revoked|expired|all (default all)')
    .option('-c, --client <id>')
    .option('-l, --limit <n>', 'Maximum records (default 50, max 500)')
    .option('-t, --next-token <token>', 'Pagination token')
    .action(async (options) => {
      const params = new URLSearchParams();
      if (options.status) params.append('status', options.status);
      if (options.client) params.append('client_id', options.client);
      if (options.limit) params.append('limit', options.limit);
      if (options.nextToken) params.append('nextToken', options.nextToken);
      formatOutput(await getClient().get(`/shares?${params}`));
    });

  shares.command('get <id>').description('Get shared link detail').action(async (id) => {
    formatOutput(await getClient().get(`/shares/${encodeURIComponent(id)}`));
  });

  shares
    .command('create')
    .description('Create shared link')
    .option('-c, --client-id <id>', 'Client ID the link is for (default: none)')
    .option('--view-type <type>', 'View type: sdr|crm (default sdr)')
    .option('--days <n>', 'Expiration days (default 7)')
    .option('--allow-edit', 'Allow editing', false)
    .action(async (options) => {
      const body: any = { allowEdit: options.allowEdit };
      if (options.clientId) body.client_id = options.clientId;
      if (options.viewType) body.viewType = options.viewType;
      if (options.days) body.expirationDays = parseInt(options.days);
      formatOutput(await getClient().post('/shares', body));
    });

  shares
    .command('extend <id>')
    .description('Extend expiration by N days (1-365)')
    .requiredOption('--days <n>', 'Additional days')
    .action(async (id, options) => {
      formatOutput(await getClient().patch(`/shares/${encodeURIComponent(id)}`, { additionalDays: parseInt(options.days) }));
    });

  shares
    .command('set-expiry <id>')
    .description('Set explicit expiration')
    .requiredOption('--date <iso>', 'ISO date')
    .action(async (id, options) => {
      formatOutput(await getClient().patch(`/shares/${encodeURIComponent(id)}`, { expiresAt: options.date }));
    });

  shares.command('revoke <id>').description('Revoke shared link').action(async (id) => {
    formatOutput(await getClient().delete(`/shares/${encodeURIComponent(id)}`));
  });

  shares
    .command('reactivate <id>')
    .description('Re-enable revoked link')
    .option('--days <n>', 'Also extend the expiration by N days')
    .action(async (id, options) => {
      const body: any = { reactivate: true };
      if (options.days) body.additionalDays = parseInt(options.days);
      formatOutput(await getClient().patch(`/shares/${encodeURIComponent(id)}`, body));
    });
}
