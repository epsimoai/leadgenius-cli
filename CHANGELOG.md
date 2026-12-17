# Changelog

## 3.3.0

Commands for the phase 2 automation routes of LeadGenius and the Sell campaign assistant status. Every new command matches an operation of the route contract (`contract/automation-contract.json`, synced from the LeadGenius repo, 147 operations) with `cliSince: "3.3.0"`, and was checked against its route handler.

### Added

- `lgp source-leads copy <ids...> --target b2b|enrich [-c <client>]` (`POST /source-leads/copy`): copies 1 to 200 source leads into B2B leads, or B2B and enriched leads, with the app's duplicate rules. Free. Prints the created, merged, skipped and failed counts.
- `lgp enrichment-services`:
  - `catalog list` (`GET /enrichment-services/catalog`): Epsimo AI catalog entries with their credits, and the company's enrichment runtime.
  - `catalog install <entryId> [--name] [--question] [--query-template] [--idempotency-key]` (`POST /enrichment-services/catalog`, full access key). `--idempotency-key` is sent as the `Idempotency-Key` header.
  - `credentials` (`GET /enrichment-credentials`): the connections saved in the app, metadata only (id, provider, label, status, created). Never a key.
  - `provider create --preset --credential [...]`, `provider update <id> [...] [--active true|false]` and `provider delete <id>` (`/enrichment-services/provider`, full access key, owner or admin creator). `delete` asks for confirmation unless `--yes`.
- `lgp tasks enrich-client -c <client> --services <ids> [--limit] [--overwrite] [--only-empty <field>] [--search-job <jobId>] [--estimate-only] [--yes]` (`POST /tasks/enrich/client`): client-wide enrichment. It reads the free estimate, prints leads, calls, credits per service and the owner's balance, stops when the owner cannot pay, asks unless `--yes` (refuses without a terminal), then confirms with `expectedItems` and `expectedCredits`. On 409 `ENRICHMENT_RUN_COST_CHANGED` it asks again on a terminal; with `--yes` it resends once only when the new cost is not higher.
- `lgp prompts test <kind> <versionId> -c <client> [--leads] [--estimate-only] [--wait] [--yes]` (`POST /prompts/{kind}/tests`) and `lgp prompts test-result <testId> [--wait] [--interval] [--timeout]` (`GET /prompts/tests/{id}`): side-by-side tests of a saved version against the active prompt, with the same estimate-then-confirm flow (`expectedCalls`, `expectedCredits`; 409 `PROMPT_TEST_COST_CHANGED`).
- `lgp companies run-pipeline <clientId> [--batch-size <n>]` (`POST /companies/run-pipeline`): the Territory Workbench "Run pipeline". Free. Pipeline schedules have no API route.
- `lgp sell campaigns assistant` (`GET /sell/campaigns/assistant`): read-only status of the Sell > Campaigns campaign assistant.
- Readable hints for the new codes: `ENRICHMENT_RUN_COST_CHANGED`, `PROMPT_TEST_COST_CHANGED`, `RUN_NOTHING_TO_DO`, `ENRICHMENT_RUN_NOT_AVAILABLE`, `ENRICHMENT_CATALOG_NOT_AVAILABLE`, `PROMPT_TEST_NOT_AVAILABLE`, `BILLING_OWNER_UNKNOWN`, `BILLING_OWNER_NOT_ELIGIBLE`, `BILLING_LOOKUP_FAILED`, `CREDENTIAL_MANAGER_REQUIRED`, `PROMPT_COACH_MANAGER_REQUIRED`, `ENRICHMENT_CREDENTIAL_REQUIRED`, `CREDENTIAL_NOT_FOUND`, `CREDENTIAL_PROVIDER_MISMATCH`, `CREDENTIAL_HOST_MISMATCH`, `PROVIDER_INVALID`, `PROVIDER_OPERATION_INVALID`, the output mapping and field errors, `CATALOG_ENTRY_UNKNOWN`, `IDEMPOTENCY_KEY_REUSED`, `PROMPT_TEST_NO_ICP`, `PROMPT_TEST_NO_LEADS`, `PROMPT_TEST_NO_CHANGE`, `SDR_SETTINGS_MISSING`, `PROMPT_TEST_NOT_FOUND`, `CLIENT_FORBIDDEN`, `CLIENT_NOT_FOUND`, `DEDUP_UNAVAILABLE`, `SERVICE_OFF`.
- TUI: an Enrichment services menu (catalog, connections, client-wide enrichment with the estimate first, source-lead copy), a Sell menu, and prompt tests in the Prompts menu.
- `test/v330.test.mjs`: the new commands against a mock server. `test/contract.test.mjs` also checks that the 3.3.0 commands exist and that they send their routes.

### Docs

- README, skill and references describe the new commands, their cost and the permissions they need. Two new workflows in `references/workflows.md`: enrich the leads of a client with catalog or provider services; test a prompt version before activating it.
- The web-app only list now names what stays in the app: pipeline schedules, the chats, saving and testing provider keys, and setting up the campaign assistant.
## 3.2.0

Commands for the automation routes that LeadGenius added for the Workbench, the Company Workbench, prompt versions and the company credit balance (live on app.leadgenius.app). Every command matches the route contract of the LeadGenius repo (`src/lib/automation/contract.ts`), which a new test checks.

### Added

- `lgp workbench`: `definitions list|get|create|update|delete`, `options`, and `runs list|start|get|leads|changes|pause|resume|cancel|retry|approve|reject|export`.
  - `definitions create` adds a `formSessionId` when the file has none (a retry then returns the same workflow); `definitions update` reads `updatedAt` first when the file has none.
  - `runs start` uses the company owner's Epsimo AI credits: without `--yes` it shows the workflow, its steps and the balance, then asks; without a terminal it refuses.
  - `runs get --watch` polls `changes` until the run completes, fails, is cancelled, pauses or waits for approval.
  - `runs cancel|approve|reject` and `definitions delete` ask for confirmation. `runs retry` needs `--step`.
  - `runs export --fields ... --out run.csv` writes the CSV file.
- `lgp company-workbench`: `settings get|set`, `import` (repeats the call until done, one progress line per round), `companies list|get`, `estimate`, and `run`. `run` reads the estimate, shows it, asks unless `--yes`, and sends it as `confirmCredits`. On 409 `CREDITS_CONFIRMATION_REQUIRED` it asks again on a terminal; with `--yes` it resends once only when the new estimate is not higher.
- `lgp prompts`: `list [--kind]`, `get`, `create --text-file`, `activate` and `rollback` (both ask for confirmation).
- `lgp credits`: the company owner's remaining Epsimo AI credits with the API key alone.
- `lgp tasks estimate --services --leads`, `tasks items`, `tasks updated-fields` and `tasks failures`.
- Readable hints on stderr, for every command, for 401, 403 `INSUFFICIENT_PERMISSIONS`, `COMPANY_MISMATCH`, `COMPANY_MEMBERSHIP_REQUIRED`, `ADMIN_ROLE_REQUIRED`, `API_KEY_REQUIRED`, 402 `NO_CREDITS` / `INSUFFICIENT_CREDITS`, 404 `NOT_FOUND_OR_ACCESS_DENIED`, 409 `RUN_ACTIVE`, `DEFINITION_CHANGED`, `CLIENT_NAME_TAKEN`, `CREDITS_CONFIRMATION_REQUIRED`, and the field errors of a 422. An object `details` is printed as JSON instead of `[object Object]`.
- TUI menus: Workbench, Company Workbench, Prompts and Credits.
- `contract/automation-contract.json` (copy of the LeadGenius route contract, 135 operations) and `npm run sync-contract -- <path>` to refresh it. `test/contract.test.mjs` fails when a contract command with `cliSince` at most the package version is missing, or when a command sends an `/api/automation` method and path that the contract does not list.
- `test/v320.test.mjs`: the new commands against a mock server.

### Changed

- `clients list` and `clients create` call `GET` / `POST /api/automation/clients` instead of `/tables/Client`. A read & write key can now create clients; a taken name answers 409 `CLIENT_NAME_TAKEN` and `lgp` prints the existing client's id. `clients list` returns every client: `--limit` and `--next-token` are hidden and ignored with a note.
- The build no longer uses `cp` or `rm`: `build:extension` copies the extension files with `scripts/copy-extension-assets.mjs`, and `clean` uses Node, so `npm run build` and `npm publish` work in the Windows shell.

### Docs

- README, skill and references describe the new commands, the credit rules and an MCP section (`https://app.leadgenius.app/api/mcp`, key in the `X-API-Key` header, never in the URL).
- The web-app only list keeps the Territory Workbench, the chats (Enrichment Copilot, Workbench agent, Prompt Coach) and saved enrichment credentials. The Workbench, the Company Workbench and prompt versions are no longer web-app only.
- Two new workflows in `references/workflows.md`: run a saved workflow and watch it; score the accounts in the Company Workbench.

## 3.1.0

Builds on the route fixes of the `fix/api-routes-and-errors` branch (PR #2).

### Changed

- `epsimo purchase` is removed (hidden, exits 1). The server refuses credit purchases with 403 `CREDIT_PURCHASE_DISABLED`; the command and the TUI menu now point to Epsimo AI Agents, where the company owner adds credits.
- `generate from-icp` / `generate direct`: the help states the cost and token rules of both server runtimes (AWS: no Epsimo AI token, the company owner pays 1 credit per 10 saved leads, minimum 1; Trigger.dev: an Epsimo AI token and 1 credit per saved lead). 409 `LEAD_GENERATION_WORKFLOW_NOT_AVAILABLE`, 402 `EPSIMO_TOKEN_REQUIRED` and `INSUFFICIENT_CREDITS` get a readable hint.
- `users provision` no longer forces `createApiKey: true`. The server default applies (a key for a new company, none when joining one); `--create-api-key` and `--no-create-api-key` still override it. The TUI asks with the same default.
- `admin org-tree`: `--detailed` and `--json` are hidden and ignored with a warning (the server reads no query parameters). Use the global `--format json`.
- `fsd run` sends only the values given, so `--campaign` settings and server defaults apply (`--target` no longer forces 100).
- Path IDs are URL-encoded in every command.
- The short global flag `-f json` now prints raw JSON like `--format json` (it used to be ignored). The help no longer claims JSON is the default.

### Added

- `tasks score --overwrite`, `tasks copyright --overwrite`, `tasks enrich --service-id/--service-name`, `tasks list --next-token`.
- `shares create --client-id`, `shares list --limit/--next-token`.
- `leads list --include-deleted`, `leads transfer --lead-ids/--skip-source-validation` (`transfer` now needs `--all` or `--lead-ids`).
- `webhooks list --processing-status/--from/--to/--next-token`.
- `companies list --next-token`, `companies leads --limit/--next-token`, `companies events list --next-token`, `companies aggregate --company-name/--max-leads/--force-refresh` (`--force-refresh` deletes and rebuilds, so it asks for confirmation).
- `fsd run --campaign/--enrichment-services/--qualification-threshold/--send-to/--email-campaign`; `fsd create-campaign` and `fsd update-campaign` accept `--enrich/--score <true|false>`, `--threshold`, `--send-to`, `--email-campaign`, `--actor/--input`, and `update-campaign --icp/--active`.
- `generate schedule update <id> --frequency/--max-leads`.
- `org list --limit`, `org users --limit`, `org add-user --user-id`.

### Docs

- README, skill and references match the 3.1.0 commands: removed `leads update/delete/restore/purge`, `email-platforms`, `admin users set-*` and `admin companies members`, which `lgp` does not have.
- Added a list of web-app only features (Workbench, Company Workbench, Territory Workbench, Enrichment Copilot, enrichment credentials, Prompt Coach, prompt versions).
