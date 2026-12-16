import { Command } from 'commander';
import { getClient, formatOutput } from '../index.js';
import { confirmDestructive } from '../secrets.js';

export function registerTablesCommands(program: Command) {
  const tables = program.command('tables').description('Generic table CRUD commands');

  tables
    .command('list <tableName>')
    .description('List records from a table')
    .option('-l, --limit <n>', 'Maximum records', '50')
    .action(async (tableName, options) => {
      const client = getClient();
      const response = await client.get(`/tables/${encodeURIComponent(tableName)}?limit=${encodeURIComponent(options.limit)}`);
      formatOutput(response);
    });

  tables
    .command('get <tableName> <id>')
    .description('Get record by ID')
    .action(async (tableName, id) => {
      const client = getClient();
      const response = await client.get(`/tables/${encodeURIComponent(tableName)}/${encodeURIComponent(id)}`);
      formatOutput(response);
    });

  tables
    .command('create <tableName>')
    .description('Create a new record')
    .requiredOption('-d, --data <json>', 'JSON data for the record')
    .action(async (tableName, options) => {
      const client = getClient();
      try {
        const body = JSON.parse(options.data);
        const response = await client.post(`/tables/${encodeURIComponent(tableName)}`, body);
        formatOutput(response);
      } catch (e: any) {
        console.error('Error: Invalid JSON data. ' + e.message); process.exitCode = 1;
      }
    });

  tables
    .command('update <tableName> <id>')
    .description('Update an existing record')
    .requiredOption('-d, --data <json>', 'JSON fields to update')
    .action(async (tableName, id, options) => {
      const client = getClient();
      try {
        const body = JSON.parse(options.data);
        const response = await client.put(`/tables/${encodeURIComponent(tableName)}/${encodeURIComponent(id)}`, body);
        formatOutput(response);
      } catch (e: any) {
        console.error('Error: Invalid JSON data. ' + e.message); process.exitCode = 1;
      }
    });

  tables
    .command('delete <tableName> <id>')
    .description('Delete a record (asks for confirmation unless --yes)')
    .option('-y, --yes', 'Confirm the delete without prompting', false)
    .action(async (tableName, id, options) => {
      if (!await confirmDestructive(`Delete record ${id} from table ${tableName}`, options.yes)) return;
      const client = getClient();
      const response = await client.delete(`/tables/${encodeURIComponent(tableName)}/${encodeURIComponent(id)}`);
      formatOutput(response);
    });
}
