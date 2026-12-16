// Refresh contract/automation-contract.json from the LeadGenius repo.
//   npm run sync-contract -- <path to the LeadGenius repo, or to an automation-contract.json>
// The LeadGenius repo generates the file from src/lib/automation/contract.ts
// (`npm run contract:export` there). test/contract.test.mjs reads the copy.
import { copyFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const arg = process.argv[2];
if (!arg) {
  console.error('Usage: npm run sync-contract -- <path to the LeadGenius repo or to automation-contract.json>');
  process.exit(1);
}
let source = resolve(arg);
if (existsSync(source) && statSync(source).isDirectory()) source = join(source, 'automation-contract.json');
if (!existsSync(source)) {
  console.error(`Not found: ${source}`);
  process.exit(1);
}

let contract;
try {
  contract = JSON.parse(readFileSync(source, 'utf-8'));
} catch (e) {
  console.error(`${source} is not valid JSON: ${e.message}`);
  process.exit(1);
}
if (!Array.isArray(contract.operations) || contract.operations.some((op) => !op.method || !op.path)) {
  console.error(`${source} has no operations list with method and path.`);
  process.exit(1);
}

const target = join('contract', 'automation-contract.json');
copyFileSync(source, target);
const withCli = contract.operations.filter((op) => op.cli).length;
console.log(`Copied ${source} to ${target}: ${contract.operations.length} operations, ${withCli} with an lgp command.`);
