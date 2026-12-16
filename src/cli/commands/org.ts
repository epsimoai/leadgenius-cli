import { Command } from 'commander';
import { getClient, formatOutput } from '../index.js';
import { confirmDestructive } from '../secrets.js';

export function registerOrgCommands(program: Command) {
  const org = program.command('org').description('Organization management commands');

  org
    .command('list')
    .description('List companies')
    .option('-l, --limit <n>', 'Maximum records (default 50, max 500)')
    .action(async (options) => {
      const params = new URLSearchParams();
      if (options.limit) params.append('limit', options.limit);
      const query = params.toString();
      formatOutput(await getClient().get(`/companies/manage${query ? `?${query}` : ''}`));
    });

  org.command('get <id>').description('Get company detail').action(async (id) => {
    formatOutput(await getClient().get(`/companies/manage?${new URLSearchParams({ id })}`));
  });

  org
    .command('create')
    .description('Create company')
    .requiredOption('-n, --name <name>', 'Company name')
    .action(async (options) => {
      formatOutput(await getClient().post('/companies/manage', { name: options.name }));
    });

  org
    .command('rename <id>')
    .description('Rename company')
    .requiredOption('-n, --name <name>', 'New name')
    .action(async (id, options) => {
      formatOutput(await getClient().put('/companies/manage', { id, action: 'rename', name: options.name }));
    });

  org
    .command('delete <id>')
    .description('Delete company (asks for confirmation unless --yes)')
    .option('-y, --yes', 'Confirm the delete without prompting', false)
    .action(async (id, options) => {
      if (!await confirmDestructive(`Delete company ${id}`, options.yes)) return;
      formatOutput(await getClient().delete(`/companies/manage?${new URLSearchParams({ id })}`));
    });

  org
    .command('users <companyId>')
    .description('List company users')
    .option('-l, --limit <n>', 'Maximum records (default 50, max 500)')
    .action(async (companyId, options) => {
      const params = new URLSearchParams({ id: companyId, users: 'true' });
      if (options.limit) params.append('limit', options.limit);
      formatOutput(await getClient().get(`/companies/manage?${params}`));
    });

  org
    .command('add-user <companyId>')
    .description('Add user to company')
    .requiredOption('-e, --email <email>', 'User email')
    .option('--role <role>', 'Role')
    .option('--group <group>', 'Group')
    .option('--user-id <id>', 'Cognito sub of an existing login (without it the member is pending)')
    .action(async (companyId, options) => {
      formatOutput(await getClient().put('/companies/manage', {
        company_id: companyId, action: 'add-user',
        email: options.email, role: options.role, group: options.group,
        ...(options.userId ? { user_id: options.userId } : {}),
      }));
    });

  org
    .command('update-user <userId>')
    .description('Update company user')
    .option('--role <role>')
    .option('--group <group>')
    .option('--status <status>')
    .action(async (userId, options) => {
      formatOutput(await getClient().put('/companies/manage', {
        action: 'update-user', id: userId,
        role: options.role, group: options.group, status: options.status
      }));
    });

  org
    .command('remove-user <userId>')
    .description('Remove user from company (asks for confirmation unless --yes)')
    .option('-y, --yes', 'Confirm the removal without prompting', false)
    .action(async (userId, options) => {
      if (!await confirmDestructive(`Remove user ${userId} from their company`, options.yes)) return;
      formatOutput(await getClient().put('/companies/manage', { action: 'remove-user', id: userId }));
    });
}
