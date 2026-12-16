import { Command } from 'commander';
import { getClient, formatOutput } from '../index.js';
import { confirmDestructive, readSecret, warnSecretOnCommandLine } from '../secrets.js';

export function registerUsersCommands(program: Command) {
  const users = program.command('users').description('User management commands');

  users
    .command('list')
    .description('List company users')
    .option('-g, --group <group>', 'Filter by group')
    .option('-l, --limit <n>', 'Maximum records')
    .action(async (options) => {
      const params = new URLSearchParams();
      if (options.group) params.append('group', options.group);
      if (options.limit) params.append('limit', options.limit);
      formatOutput(await getClient().get(`/users?${params}`));
    });

  users.command('get <id>').description('Get user detail').action(async (id) => {
    formatOutput(await getClient().get(`/users/${encodeURIComponent(id)}`));
  });

  users
    .command('create')
    .description('Create/invite user')
    .requiredOption('-e, --email <email>', 'User email')
    .option('--role <role>', 'Role: owner|admin|member|viewer')
    .option('--group <group>', 'Group: admin|manager|user|viewer')
    .option('--user-id <id>', 'Cognito sub (if known)')
    .option('--menu-access <keys>', 'Comma-separated menu keys')
    .option('--permissions <json>', 'JSON permissions object')
    .option('--client-access-mode <mode>', 'all|own|specific')
    .option('--allowed-client-ids <ids>', 'Comma-separated client IDs')
    .action(async (options) => {
      const body: any = { email: options.email };
      if (options.role) body.role = options.role;
      if (options.group) body.group = options.group;
      if (options.userId) body.user_id = options.userId;
      if (options.menuAccess) body.menuAccess = options.menuAccess.split(',');
      if (options.permissions) { try { body.permissions = JSON.parse(options.permissions); } catch { console.error('Error: Invalid JSON for --permissions.'); process.exitCode = 1; return; } }
      if (options.clientAccessMode) body.clientAccessMode = options.clientAccessMode;
      if (options.allowedClientIds) body.allowedClientIds = options.allowedClientIds.split(',');
      formatOutput(await getClient().post('/users', body));
    });

  users
    .command('update <id>')
    .description('Update user')
    .option('--role <role>')
    .option('--group <group>')
    .option('--status <status>')
    .option('--menu-access <keys>', 'Comma-separated menu keys')
    .option('--permissions <json>', 'JSON permissions object')
    .option('--client-access-mode <mode>', 'all|own|specific')
    .option('--allowed-client-ids <ids>', 'Comma-separated client IDs')
    .action(async (id, options) => {
      const body: any = {};
      if (options.role) body.role = options.role;
      if (options.group) body.group = options.group;
      if (options.status) body.status = options.status;
      if (options.menuAccess) body.menuAccess = options.menuAccess.split(',');
      if (options.permissions) { try { body.permissions = JSON.parse(options.permissions); } catch { console.error('Error: Invalid JSON for --permissions.'); process.exitCode = 1; return; } }
      if (options.clientAccessMode) body.clientAccessMode = options.clientAccessMode;
      if (options.allowedClientIds) body.allowedClientIds = options.allowedClientIds.split(',');
      formatOutput(await getClient().put(`/users/${encodeURIComponent(id)}`, body));
    });

  users
    .command('delete <id>')
    .description('Remove user (asks for confirmation unless --yes)')
    .option('-y, --yes', 'Confirm the delete without prompting', false)
    .action(async (id, options) => {
      if (!await confirmDestructive(`Delete user ${id}`, options.yes)) return;
      formatOutput(await getClient().delete(`/users/${encodeURIComponent(id)}`));
    });

  users
    .command('provision')
    .description('Full provisioning: Cognito user + company membership, and an API key for a new company (owner/admin only)')
    .requiredOption('-e, --email <email>', 'User email')
    .option('-p, --password <pwd>', 'Password (min 8 chars). Omit it: the CLI then reads it from a hidden prompt or stdin')
    .option('-n, --name <name>', 'Display name')
    .option('--company-name <name>', 'New company name')
    .option('--company-id <id>', 'Existing company ID to join')
    .option('--role <role>', 'Role: owner|admin|member|viewer (server default: owner for a new company, member when joining)')
    .option('--group <group>', 'Group: admin|manager|user|viewer (server default: admin for a new company, user when joining)')
    .option('--menu-access <keys>', 'Comma-separated menu keys')
    .option('--permissions <json>', 'JSON permissions object')
    .option('--client-access-mode <mode>', 'all|own|specific')
    .option('--allowed-client-ids <ids>', 'Comma-separated client IDs')
    .option('--create-api-key', 'Create an API key (default: yes for a new company, no when joining with --company-id). Owners and admins only')
    .option('--no-create-api-key', 'Do not create an API key')
    .option('--api-key-name <name>', 'API key display name')
    .action(async (options) => {
      let password: string = options.password;
      if (password) warnSecretOnCommandLine('--password', 'Omit --password to type it in a hidden prompt.');
      else password = await readSecret(`Password for ${options.email} (min 8 chars):`);
      if (!password) { console.error('Error: a password is required.'); process.exitCode = 1; return; }
      const body: any = { email: options.email, password };
      // Sent only when asked for: the server then applies its own default
      // (a key for a new company, none when joining an existing one).
      if (options.createApiKey !== undefined) body.createApiKey = options.createApiKey;
      if (options.name) body.name = options.name;
      if (options.companyName) body.companyName = options.companyName;
      if (options.companyId) body.company_id = options.companyId;
      if (options.role) body.role = options.role;
      if (options.group) body.group = options.group;
      if (options.menuAccess) body.menuAccess = options.menuAccess.split(',');
      if (options.permissions) { try { body.permissions = JSON.parse(options.permissions); } catch { console.error('Error: Invalid JSON for --permissions.'); process.exitCode = 1; return; } }
      if (options.clientAccessMode) body.clientAccessMode = options.clientAccessMode;
      if (options.allowedClientIds) body.allowedClientIds = options.allowedClientIds.split(',');
      if (options.apiKeyName) body.apiKeyName = options.apiKeyName;
      // The admin key, when set, lets provisioning mark the email as verified.
      formatOutput(await getClient({ admin: true }).post('/users/provision', body));
    });

  users.command('menu-config').description('Get menu keys and group defaults').action(async () => {
    formatOutput(await getClient().get('/users/menu-config'));
  });
}
