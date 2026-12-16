import { Command, Option } from 'commander';
import { getAdminClient, formatOutput } from '../index.js';
import { confirmDestructive } from '../secrets.js';

// Admin commands call the routes under /api/admin (not /api/automation). Those
// routes accept the X-Admin-Key header (isAdminAuthenticated in
// src/utils/automationAuth.ts), so these commands need LGP_ADMIN_KEY.
const ADMIN = { apiPrefix: '/api/admin' };

export function registerAdminCommands(program: Command) {
  const admin = program.command('admin').description('Administration commands (requires LGP_ADMIN_KEY)');

  const backup = admin.command('backup').description('Backup management');

  backup
    .command('tables')
    .description('List DynamoDB tables')
    .option('--prefix <p>', 'Filter by prefix')
    .action(async (options) => {
      const params = new URLSearchParams();
      if (options.prefix) params.append('prefix', options.prefix);
      formatOutput(await getAdminClient().get(`/backups/tables?${params}`, ADMIN));
    });

  backup
    .command('create')
    .description('Create on-demand backup')
    .option('--table <name>', 'Table name')
    .option('--all', 'Backup all tables', false)
    .action(async (options) => {
      formatOutput(await getAdminClient().post('/backups/create', { tableName: options.table, all: options.all }, ADMIN));
    });

  backup
    .command('list')
    .description('List existing backups')
    .option('--table <name>', 'Filter by table')
    .option('-s, --status <status>', 'Filter by status (AVAILABLE, CREATING, DELETED)')
    .option('--from <iso>', 'Start of the time range (ISO 8601)')
    .option('--to <iso>', 'End of the time range (ISO 8601)')
    .action(async (options) => {
      const params = new URLSearchParams();
      if (options.table) params.append('tableName', options.table);
      if (options.status) params.append('status', options.status);
      if (options.from) params.append('from', options.from);
      if (options.to) params.append('to', options.to);
      formatOutput(await getAdminClient().get(`/backups?${params}`, ADMIN));
    });

  backup
    .command('describe')
    .description('Describe a backup')
    .requiredOption('--arn <arn>', 'Backup ARN')
    .action(async (options) => {
      formatOutput(await getAdminClient().get(`/backups/describe?arn=${encodeURIComponent(options.arn)}`, ADMIN));
    });

  backup
    .command('delete')
    .description('Delete a backup (asks for confirmation unless --yes)')
    .requiredOption('--arn <arn>', 'Backup ARN')
    .option('-y, --yes', 'Confirm without prompting', false)
    .action(async (options) => {
      if (!await confirmDestructive(`Delete backup ${options.arn}`, options.yes)) return;
      formatOutput(await getAdminClient().delete(`/backups?arn=${encodeURIComponent(options.arn)}`, undefined, ADMIN));
    });

  backup
    .command('restore')
    .description('Restore from backup')
    .requiredOption('--arn <arn>', 'Backup ARN')
    .requiredOption('--target-table <name>', 'Target table name')
    .option('-y, --yes', 'Confirm without prompting', false)
    .action(async (options) => {
      if (!await confirmDestructive(`Restore backup ${options.arn} into table ${options.targetTable}`, options.yes)) return;
      formatOutput(await getAdminClient().post('/backups/restore', { backupArn: options.arn, targetTableName: options.targetTable }, ADMIN));
    });

  const pitr = admin.command('pitr').description('Point-in-time recovery');

  pitr
    .command('status')
    .description('Check PITR status')
    .option('--table <name>', 'Table name')
    .action(async (options) => {
      const params = new URLSearchParams();
      if (options.table) params.append('tableName', options.table);
      formatOutput(await getAdminClient().get(`/backups/pitr?${params}`, ADMIN));
    });

  pitr
    .command('enable')
    .description('Enable PITR')
    .requiredOption('--table <name>', 'Table name')
    .action(async (options) => {
      formatOutput(await getAdminClient().post('/backups/pitr', { tableName: options.table, enabled: true }, ADMIN));
    });

  pitr
    .command('disable')
    .description('Disable PITR (asks for confirmation unless --yes)')
    .requiredOption('--table <name>', 'Table name')
    .option('-y, --yes', 'Confirm without prompting', false)
    .action(async (options) => {
      if (!await confirmDestructive(`Disable point-in-time recovery on table ${options.table}`, options.yes)) return;
      formatOutput(await getAdminClient().post('/backups/pitr', { tableName: options.table, enabled: false }, ADMIN));
    });

  admin
    .command('org-tree')
    .description('Display organisation tree (use the global --format json for raw JSON)')
    .requiredOption('--company <id>', 'Company ID')
    // Removed in 3.1.0 (the server reads no query parameters); accepted so old scripts keep working.
    .addOption(new Option('--detailed').hideHelp())
    .addOption(new Option('--json').hideHelp())
    .action(async (options) => {
      if (options.detailed) console.error('Warning: --detailed is ignored (the server always returns the same tree).');
      if (options.json) console.error('Warning: --json is ignored. Use the global --format json.');
      formatOutput(await getAdminClient().get(`/companies/${encodeURIComponent(options.company)}/org-tree`, ADMIN));
    });

  const adminCompanies = admin.command('companies').description('Company administration');
  adminCompanies.command('list').description('List all companies').action(async () => {
    formatOutput(await getAdminClient().get('/companies', ADMIN));
  });
  adminCompanies
    .command('show')
    .description('Show company detail')
    .requiredOption('--id <id>', 'Company ID')
    .action(async (options) => {
      formatOutput(await getAdminClient().get(`/companies/${encodeURIComponent(options.id)}`, ADMIN));
    });

  const adminUsers = admin.command('users').description('User administration');
  adminUsers
    .command('list')
    .description('List Cognito users')
    .option('--search <term>', 'Email substring (case-insensitive)')
    .action(async (options) => {
      const params = new URLSearchParams();
      if (options.search) params.append('search', options.search);
      formatOutput(await getAdminClient().get(`/users?${params}`, ADMIN));
    });

  admin.command('views').description('List view configurations').action(async () => {
    formatOutput(await getAdminClient().get('/views', ADMIN));
  });

  admin.command('clients').description('List all clients across companies').action(async () => {
    formatOutput(await getAdminClient().get('/clients', ADMIN));
  });
}
