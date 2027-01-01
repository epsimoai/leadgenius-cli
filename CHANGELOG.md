# Changelog

## Unreleased

Fixes for the maintenance records of 1 January 2027.

- `lgp leads import` sends a `leads` array or CSV 50 rows per request and sends the rows of `notProcessedIndexes` again, then prints one summary with the row numbers of the whole list (`complete` is true once every row was processed). A strict import keeps the whole list in the first request. A failed request is not resent: lgp exits 1 and lists the rows it could not confirm. An import that fits one request prints the response unchanged.
- `lgp maintenance bugs list` and `enhancements list` read every page, match the type in any case (`bug`, `BUG`) and list the newest first.
- A base URL without a scheme (`LGP_URL=app.leadgenius.app`) gets `https://`, or `http://` for localhost.
- A table cut at 50 rows says that `--format json` prints them all.

## 3.14.0

Find leads with Epsimo AI and the market territories from the command line (the 3 operations the LeadGenius contract dates `cliSince: "3.14.0"`, and the `territoryId` filter of `GET /companies`). A search started from an ICP is paid (one Epsimo AI thread billed to the company owner); reading it and the territories is free. Server routes: LeadGenius repo, `src/app/api/automation/lead-generation/agent` (running `src/lib/leadgen/agent/agentLeadSearch.server.ts`), `src/app/api/automation/territories/route.ts` and `src/lib/automation/marketTerritoryRoutes.server.ts`; docs: `docs/automation-api/13_Lead_Generation.md` ("Find leads with Epsimo AI (agent search)") and `docs/automation-api/04_Territory_Companies.md` ("List Market Territories").

### Added

- `lgp leads agent-search start --icp <id> [-c <client>] [--target 10|25|50|100] [--wait] [--interval <s>] [--timeout <s>] [--yes]`: `POST /lead-generation/agent` (read & write key) with `{ icpId, clientId?, target? }`, only the fields given. The search is paid, so lgp asks "This uses the Epsimo AI credits of your company owner: search N leads for ICP ... with Epsimo AI. Continue?"; `--yes` starts without asking, and without a terminal it refuses before any request (exit 1). Prints `searchId`, `jobId`, `clientId`, `status` and `resultsLink`, and the `status` command to follow it. `--wait` reads the search until it is no longer queued or running (only the final read is printed with `--format json`).
- `lgp leads agent-search status <searchId> [--wait] [--interval <s>] [--timeout <s>]`: `GET /lead-generation/agent/{searchId}`: the status, ICP, client, target, counters (saved, merged, rejected, failed, outside the countries), stop reason, error, results link and a table of the leads (name, title, company, country, email and its status, LinkedIn URL, source tool). `awaiting_criteria` and `waiting_user` print the link of the app's chat tab, where the search waits for an answer. `--wait` stops at the timeout with exit 1.
- `lgp territories list [-c <client>]`: `GET /territories?client_id=` (read key): a client's market territories (the Market Intelligence "Create territory" hand-off) as a table: id, name, country, level, areas, accounts, contacts, with email, with phone, created. A count under 10 is printed `<10` (null and named in `counts.suppressed` in `--format json`).
- `lgp companies list --territory <id>`: sends `territoryId`, so only the territory companies of the market territory's country and areas are listed.
- `--target`, `--interval` and `--timeout` are checked before any request. `--format json` prints every answer unchanged.
- Error hints for `AGENT_TARGET_REQUIRED`, `ICP_NOT_READY`, `ICP_NOT_FOUND`, `INVALID_TARGET`, `CLIENT_NOT_ACCESSIBLE`, `SEARCH_NOT_FOUND`, `AGENT_SEARCH_UNAVAILABLE` and `ENQUEUE_FAILED` (agent search), and `CLIENT_ID_REQUIRED`, `TERRITORY_NOT_FOUND` and `TERRITORIES_UNAVAILABLE` (territories, companies list).

Web only (contract `notExposed`): the chat tab, "Find 25 more", Stop and the sourcing assistant setup of Find leads with Epsimo AI; Market Intelligence (`market_intelligence.workbench`, `market_intelligence.agent.setup`) and the session routes of the Territory Workbench (`territory_workbench.session`).

### Changed

- `contract/automation-contract.json` synced from the LeadGenius repo (216 operations): `lead_generation.agent.start` and `lead_generation.agent.get` now carry `cliSince: "3.14.0"` (the LeadGenius contract had dated them 3.13.0, a release without them) and their MCP tools `start_agent_lead_search` and `get_agent_lead_search`; the new `territories.list` with `cliSince: "3.14.0"` and the MCP tool `list_market_territories`; 5 new web-only entries.
- `lgp leads --help` lists `agent-search`; the top-level help lists `territories`.
- Docs: README.md, skills/leadgenius-cli/SKILL.md and the references `cli_reference.md`, `api_endpoints.md` and `workflows.md`.

### Tests

- `test/v3140.test.mjs` (mock server): method, path and body of the agent search start (only the fields given), the confirmation (refusal without a terminal and no request, `--yes`), `--target` and `--timeout` checks before any request, the start and status output, `--wait` until the search is done (and only the final read in JSON), the waiting-for-the-app link, the hints of the refusals, the territories table with `<10` for suppressed counts, `companies list --territory`, the territory hints, JSON passthrough, the help texts and the version in the four files.
- `test/contract.test.mjs`: the 3 operations of 3.14.0 (method, path, permission, paid, command, MCP tool, arguments), the web-only entries, and the agent search routes sent by the commands.
- `test/v3130.test.mjs` accepts 3.13.0 or a later version.

## 3.13.0

Sell > Responses: the Epsimo AI analysis from the command line (LeadGenius inbound analysis design, section 5; the 11 operations the LeadGenius contract lists for lgp). How Epsimo AI reads replies (On click, Automatic or Off, the batch window, the daily cap, the model, platform labels, the time zone and the mode of each action type), the instructions it follows per company or per client, a free test on one sample message, today's usage, and the apply, dismiss and undo of the actions it suggested for a conversation. All free; nothing is sent to a prospect. Server routes: LeadGenius repo, `src/lib/automation/sellRoutes.server.ts` (running the web handlers of `src/lib/signals/responsesAiSettings.server.ts` and `responsesAiActions.server.ts`); docs: `docs/automation-api/26_Sell_Responses.md`, "Epsimo AI analysis: settings, instructions, test and actions".

### Added

- `lgp sell responses ai settings`: `GET /sell/responses/ai/settings` (read key): mode, batch window, daily cap, model, Replace platform labels, time zone, today's usage, whether Automatic is open to the company, and a table of the action types (mode, may be automatic, paid). stderr counts the change log entries (owners and admins) and says who may change the settings.
- `lgp sell responses ai set [--mode click|auto|off] [--window 10m|hourly|twice_daily] [--daily-cap <credits>] [--model <model>] [--replace-platform-labels on|off] [--tz <IANA>] [--action <type>=<mode> ...] [--yes]`: `PATCH /sell/responses/ai/settings` (read & write key, owner or admin) with only the fields given. A model change and switching to Automatic set what the company owner's Epsimo AI credits pay later, so they follow the paid-confirmation convention of `classify` and `draft`: the first answer (409 `MODEL_PRICE_CONFIRMATION_REQUIRED` with the live price per thread, or 409 `AUTO_CONFIRMATION_REQUIRED` with the model, price, daily cap and an estimate from the last 7 days) is printed, lgp asks "This uses the Epsimo AI credits of your company owner: ... Continue?", then sends the same body with `confirmCredits` and `confirmAutomatic: true`. `--yes` confirms without asking and resends a changed price only when it is not higher; without a terminal and without `--yes` it refuses (exit 1).
- `lgp sell responses ai usage`: `GET /sell/responses/ai/usage`: Automatic's spend today against the cap (and the cap-reached message), the free prompt tests used of 30, the reset time.
- `lgp sell responses ai prompts [-c <client>]`: `GET /sell/responses/ai/prompts[?clientId=]`: the active instructions (`company:v4`, `client:v2` or `default:3`) and their text, a table of the last 20 versions, and the clients with their own instructions.
- `lgp sell responses ai prompt-save (--text <text> | --file <path>) [-c <client>] [--notes] [--based-on <n>]`: `POST /sell/responses/ai/prompts` (owner or admin): a draft version. The text comes inline or from a UTF-8 file (BOM removed); line ends are normalised and the text trimmed as the server does, and the 4,000-character limit is checked before the request.
- `lgp sell responses ai prompt-activate <versionId> [-c <client>] [--yes]` and `lgp sell responses ai prompt-reset [-c <client>] [--yes]`: `POST /sell/responses/ai/prompts/activate` and `/reset` (owner or admin). Every later analysis uses the result, so both ask first and refuse without a terminal unless `--yes`, as `prompts activate` and `prompts rollback` do. `changed: false` prints `Not changed`.
- `lgp sell responses ai test (--text | --file | --conversation <id>) [--subject] [--instructions | --instructions-file | --version-id <id>] [-c <client>] [--compare]`: `POST /sell/responses/ai/test` (owner or admin; free, 30 a day per company): what Epsimo AI read (intent, confidence, sentiment, language, summary, objections, meeting, referral, return date, next step) and what it would apply and suggest under the current action modes. Writes nothing. Sample and instructions limits (4,000 characters) are checked before the request.
- `lgp sell responses action <conversationId> <actionId> [--completed] [--assignee <sub>]`, `action-dismiss <conversationId> <actionId>` and `action-undo <conversationId> <actionId>`: `POST /sell/responses/{id}/actions/{actionId}/apply|dismiss|undo` (read & write key). The action id (`a1`, `a2`, ...) of `ai.actions` is checked before the request; dismiss and undo send no body. A paid action answers 409 `PAID_FLOW_REQUIRED`: lgp points to `lgp sell responses draft <conversationId>` (its own price confirmation) and then `action ... --completed`.
- `--format json` prints every answer unchanged. Every flag (modes, window, cap from 0.5 to 100, time zone, `--action type=mode` with `stage=auto` refused, client and version ids, text sources and lengths) is checked before any request.
- Error hints for `MODEL_PRICE_CONFIRMATION_REQUIRED`, `AUTO_CONFIRMATION_REQUIRED`, `AUTOMATIC_NOT_AVAILABLE`, `MODEL_NOT_ALLOWED`, `ACTION_MODE_NOT_ALLOWED`, `UNKNOWN_FIELD`, `INVALID_SETTING`, `SETTINGS_CHANGED`, `PRICE_UNAVAILABLE`, `AI_SETTINGS_NOT_SAVED`, `PROMPT_TEXT_REQUIRED`, `PROMPT_TEXT_TOO_LONG`, `PROMPT_VERSION_NOT_FOUND`, `PROMPT_VERSION_CONFLICT`, `PROMPT_ACTIVE_CONFLICT`, `PROMPT_TEST_LIMIT`, `PROMPT_TEST_BUSY`, `PROMPT_TEST_UNAVAILABLE`, `SAMPLE_TOO_LONG`, `SAMPLE_REQUIRED`, `PAID_FLOW_REQUIRED`, `ALERT_AUTOMATIC_ONLY`, `ACTION_NOT_PENDING`, `ACTION_NOT_APPLIED`, `ACTION_NOT_UNDOABLE`, `USE_OPT_OUT_UNDO`, `CONVERSATION_OPTED_OUT`, `CONVERSATION_CHANGED` and `AI_ACTION_NOT_SAVED`. The action commands have their own hints for `ACTION_NOT_FOUND` (instead of the LinkedIn queue hint), `MEMBER_NOT_FOUND`, `NO_LEAD`, `LEAD_OPTED_OUT`, `DATE_INVALID` and the lead write errors; `formatOutput` takes per-command hints for this.

Web only (contract `notExposed`): the Undo of an opt-out, the inbound sources and their secrets, and Try again of a failed classification batch.

### Changed

- `contract/automation-contract.json`: the 11 operations carry `cliSince: "3.13.0"` (LeadGenius contract), and `test/contract.test.mjs` no longer keeps a not-shipped list.
- `lgp sell responses --help` names the Epsimo AI analysis settings, instructions and actions.
- Docs: README.md, skills/leadgenius-cli/SKILL.md and the references `cli_reference.md`, `api_endpoints.md`, `use_cases.md` and `workflows.md`.

### Tests

- `test/v3130.test.mjs` (mock server): methods, paths, query and bodies of the 11 commands (only the fields given, no body on dismiss and undo, URL-encoded ids), the settings and usage output, the model price and Automatic confirmations (refusal without a terminal after one request, `--yes` with `confirmCredits` and `confirmAutomatic`, a price that went up or down in between, the refused 409 in JSON), instructions inline and from files (BOM, CRLF, exactly 4,000 and 4,001 characters), confirmations of activate and reset, the test output, the action hints (`PAID_FLOW_REQUIRED`, `ACTION_NOT_FOUND` without the LinkedIn hint), flag checks before any request, JSON passthrough, the help texts and the version in the four files.
- `test/contract.test.mjs`: the 11 3.13.0 operations (method, path, permission, free, command, MCP tool, arguments), the web-only entries, and the 4 routes the commands send with placeholder arguments.
- `test/v3120.test.mjs` accepts 3.12.0 or a later version.

## 3.12.0

Sell > Engagement autopilot from the command line (LeadGenius PR #456, autopilot design decision 26: read, pause and resume only). An Epsimo AI assistant works the leads of one client through a playbook from the person's own LinkedIn account and mailbox; these commands read the runs, their sheet and Your actions, and pause or resume a run or one lead. They are free and send nothing. Server routes: LeadGenius repo, `src/lib/automation/sellRoutes.server.ts` (running the web handlers of `src/lib/autopilot/autopilotRoutes.server.ts`); docs: `docs/automation-api/29_Sell_Autopilot.md`.

### Added

- `lgp sell autopilot runs list [--scope mine|company]`: `GET /sell/autopilot/runs` (read key) as a table: run id, name, client (its name from `GET /clients`, or the id when that read fails), mode, state (`paused (by a person)`, `paused (Pause all)`), leads, active, started. It also says when autopilot is off for the company, when Pause all is on, and when your next run must be a simulation.
- `lgp sell autopilot runs get <runId> [--tz <IANA>]`: `GET /sell/autopilot/runs/{id}`: the run (client, mode, state, playbook and version, started), the sheet counters (all, your turn, replied, an action today), the status bar (LinkedIn invitations, messages and profile lookups today against the caps, only on your own runs; emails today against the mailbox cap; the company's autopilot credits today against the daily cap; the next action), the number of Your actions, the reviews left, and the first 10 agenda items (when, lead, step, state, planned by a person or the playbook). Times are in the answer's `timeZone`.
- `lgp sell autopilot leads list <runId> [--filter all|turn|replied|today] [--page <n>] [--tz <IANA>]`: `GET /sell/autopilot/runs/{id}/leads`, one page of 50 leads: lead id, lead, company, next step and its date, state (the Status column: `Active`, `Stopped: replied`, `Paused`...). No step cell, title, score or message text is printed.
- `lgp sell autopilot actions [--tz <IANA>]`: `GET /sell/autopilot/actions`, Your actions across your own runs: lead (and company), action (`(draft waiting)` when a draft is written), why, due, run.
- `lgp sell autopilot runs pause|resume <runId>`: `POST /sell/autopilot/runs/{id}/pause|resume` (read & write key, no body). Prints the queued sends cancelled (pause) or the active leads planned again (resume), and `Not changed` for a run already paused or running.
- `lgp sell autopilot leads pause|resume <runId> <leadId>`: `POST /sell/autopilot/runs/{id}/leads/{leadId}/pause|resume`, with the lead id of `leads list`.
- `--format json` prints every answer unchanged. `--scope`, `--filter`, `--page` and `--tz` (an IANA zone known to Intl) are checked before any request; the server would silently fall back to `mine`, `all` and `UTC`.
- Error hints for `RUN_NOT_FOUND`, `NOT_RUN_OWNER`, `RUN_DONE`, `RUN_CHANGED`, `AUTOPILOT_LEAD_CHANGED`, `AUTOPILOT_PAUSED_ALL`, `LEAD_NOT_ACTIVE`, `LEAD_STOPPED`, `RUN_PLAYBOOK_INVALID`, `AUTOPILOT_UNAVAILABLE` and `AUTOPILOT_SAVE_FAILED`; `LEAD_NOT_FOUND` on a lead pause or resume points to `leads list`.

Web only (contract `notExposed`, `sell.autopilot.*`): starting a run (simulation or live), the settings of Playbook and autonomy, Pause all and Resume all, the playbook builder and the company default playbook, step assistants and the prompts (Epsimo AI Autopilot instructions, task prompts, Improve with Epsimo AI), Test on one lead, Your actions' Approve, Mark as done and Skip, the lead panel, Change date, removing a lead from a run, and the mailbox.

### Changed

- `contract/automation-contract.json` synced from the LeadGenius repo (213 operations): the 8 `sell.autopilot.*` operations with `cliSince: "3.12.0"` and their MCP tools, the 10 `sell.autopilot.*` web-only entries, and 11 Responses Epsimo AI operations (`sell responses ai prompts|prompt-save|prompt-activate|prompt-reset|settings|set|test|usage`, `sell responses action|action-dismiss|action-undo`) that the LeadGenius contract dates `cliSince: "3.11.0"` although no lgp release has them yet.
- `lgp sell --help` names the Engagement autopilot.
- Docs: README.md, skills/leadgenius-cli/SKILL.md and the references `cli_reference.md`, `api_endpoints.md`, `use_cases.md` and `workflows.md`.

### Tests

- `test/v3120.test.mjs` (mock server): methods, paths and query of the 8 commands (no query without flags, URL-encoded ids, no body on pause and resume), the runs table with client names and the id fallback, the company switches, the run summary in `Europe/Paris` (status bar counters, Your actions count, 10 of 12 agenda items), another member's paused run, the leads table in `America/New_York` without cells or contact fields, paging, the actions table with the draft flag, unchanged answers, flag checks before any request, the refusals and their hints, JSON passthrough, the help texts and the version in the four files.
- `test/contract.test.mjs`: the 8 3.12.0 operations (method, path, permission, free, command, MCP tool, arguments), the web-only entries, and the 8 routes sent by the commands. The 11 Responses Epsimo AI operations are listed in `NOT_SHIPPED_YET`; a second test fails as soon as one of them gets its command, leaves the contract or moves past this version.
- `test/v3111.test.mjs` accepts 3.11.1 or a later version.

## 3.11.1

The LeadGenius territory pipeline now runs in chunks for large clients (LeadGenius repo: `src/lib/territory/runPipeline.server.ts`, `src/lib/automation/territoryRoutes.server.ts`; docs: `docs/automation-api/04_Territory_Companies.md`, "Run the Company Pipeline"). `POST /companies/run-pipeline` reads all of the client's leads (at most the 20,000 most recent per run), stops a call after about 20 seconds and answers `done: false` with a `cursor` when companies are left; it takes an optional `cursor` to continue, and answers 400 `INVALID_CURSOR` for a bad one. `batchSize` is now the page size, not the total. The same applies to the MCP tool `run_territory_pipeline`.

### Changed

- `lgp companies run-pipeline <clientId>` calls again with the returned `cursor` (and the same `batchSize`) until `done` is true, prints `Saving companies: N of M` after each unfinished call, and adds up `companiesCreated`, `companiesUpdated`, `totalEventsGenerated`, `processingDurationMs` and `errors` (with `calls`). It stops with exit 1 after 3 calls in a row that save no new company, after a `done: false` answer without a cursor, after 500 calls, or on a failed call, and prints the companies done so far and the `--cursor` to continue with. An answer without `done` (older servers) is a finished run, printed as before. A run that took one call prints the server's answer unchanged.
- `--batch-size` help: leads read per page, 1 to 500. The help no longer says "up to 20 territory companies per call".
- Docs: README.md, skills/leadgenius-cli/SKILL.md and the references `cli_reference.md` and `api_endpoints.md`.

### Added

- `--no-follow`: one call only; when the run is not done it prints the progress and `To continue this run: lgp companies run-pipeline <client> --cursor <cursor>`.
- `--cursor <cursor>`: continue an earlier run (after a stop or a `--no-follow` call). `INVALID_CURSOR` says to start a new run without `--cursor`.

### Tests

- `test/v3111.test.mjs` (mock server): four chunks summed with the cursor and `batchSize` sent back and a progress line per unfinished call (text and JSON), `--cursor`, a missing `done` (one call, answer unchanged), the stop after 3 calls without progress (also with `companiesProcessed: null` slow-read answers, JSON), a failed call mid-run (502) with the companies done, `INVALID_CURSOR`, `done: false` without a cursor, `--no-follow` (one call, the continue hint, JSON passthrough), the help text, and the version in the four files.
- `test/v3110.test.mjs` accepts 3.11.0 or a later version.

## 3.11.0

LinkedIn identities and Unipile accounts, for LeadGenius maintenance 15dfc27e (Unipile events and accounts; gap analysis PRs 2 and 4). A Unipile message names the other person by their LinkedIn provider id, and the webhook matches a lead by its LinkedIn identity first. Leads imported with the provider id only in their notes had no identity, so their messages were dropped. Server routes: LeadGenius repo, `src/lib/linkedin/linkedinIdentityImport.server.ts` and `src/lib/linkedin/linkedinAccounts.server.ts`; docs: `docs/automation-api/28_Sell_LinkedIn.md`.

### Added

- `lgp sell linkedin identities import --client <clientId> --from-notes [--dry-run] [--yes]`: reads every lead of the client (`GET /leads`, fields `id,notes,status`, all pages), takes the first provider id (`A[CD]oAA[A-Za-z0-9_-]+`) in each lead's notes, skips leads with status `duplicate` and leads without an id, and sends `POST /sell/linkedin/identities` (write key) with 100 items per request. It prints totals only (leads read, with an id, both skip counts, created, unchanged, conflict, invalid, not found), never a provider id. An existing identity is never overwritten (`conflict`). Without `--dry-run` it is a bulk change: it asks first with the count, and without a terminal it refuses unless `--yes`. A failed request stops the batches with the totals so far (exit 1); running it again is safe.
- `lgp sell linkedin accounts`: `GET /sell/linkedin/accounts` (read key), the Unipile accounts under the key creator's own Unipile key as a table: name, type, status, Sell account, linked by another user, `…` and the last 6 characters of the account id, LeadGenius webhooks. No key, full account id, provider id or webhook URL is returned. `--format json` passes the answer through. Choosing the Sell account stays in the app (Run setup shows a picker when the key has several LinkedIn accounts).

### Changed

- `contract/automation-contract.json` synced from the LeadGenius repo: `sell.linkedin.identities.import` and `sell.linkedin.accounts` with `cliSince: "3.11.0"` and no MCP tool, and `GET /api/unipile/linkedin/accounts` (the picker) added to the web routes of `sell.linkedin.setup`.
- Docs: README.md, skills/leadgenius-cli/SKILL.md (a new section; `sell linkedin identities import` added to the Bulk changes row of the safety table) and `references/cli_reference.md`.

### Tests

- `test/v3110.test.mjs` (mock server): paging of `GET /leads` until the last `nextToken` (an empty page included), the first id of the notes, duplicates and leads without an id skipped, batches of 100 (100, 100, 1), `--dry-run` sends `dryRun: true` and asks nothing, refusal without a terminal and without `--yes` (no write), a failed lead page or request, `--client` and `--from-notes` required, totals without provider ids, the accounts table and JSON passthrough, and the version in the four files.
- `test/contract.test.mjs`: the two 3.11.0 operations; the 3.8.0 test leaves them out of its list of 3 LinkedIn operations; `GET /sell/linkedin/accounts` is sent by a command.
- `test/v3101.test.mjs` accepts 3.10.1 or a later version.

## 3.10.1

The enrichment price text now matches what LeadGenius charges (LeadGenius repo, PR #420; worker: `src/lib/batch-runner/enrichmentAwsDispatch.ts`, `enrichmentItemRunner.ts`). There is no extra LeadGenius credit per lead: each lead and catalog service pair that writes data costs that service's price (the catalog `credits`, or `cachedCredits` for an answer from the tools.epsimo.org cache; for example 4 for Company qualification, 1 when cached, 2 for Company URL), charged once after the fields are written. A call that fails, ends with a "no data" warning or finds the field already filled costs nothing. Own-key provider services still cost 0 LeadGenius credits. No command or request changed.

### Fixed

- Help text: `lgp tasks enrich-client --help`, `lgp workbench --help`, the cost line of `lgp workbench runs start` and the note under `lgp enrichment-services catalog list` no longer say "plus 1 LeadGenius credit per enriched lead" or "enrichment 1 credit per enriched lead".
- Docs: the same text in README.md (Workbench runs, Enrichment services), skills/leadgenius-cli/SKILL.md and the references `cli_reference.md` (`tasks enrich-client`, Workbench credits, `catalog install`), `api_endpoints.md` (Workbench start, client enrichment cost) and `workflows.md` (Workbench run and client enrichment steps).

### Changed

- The hidden `lgp __commands` takes `--help-text`: each entry then also has `help`, the text `lgp <path> --help` prints (the root command first, with path `""`). Used by the new test only.

### Tests

- `test/v3101.test.mjs`: no doc or source file (README, skill, references, `src/`, plugin) and no command's help has "plus 1 LeadGenius credit", "1 credit per lead per service" or "1 credit per enriched lead"; the docs and the `workbench` and `tasks enrich-client` help give the per-service price with no extra charge per lead; the version in the four files.
- `test/v330.test.mjs`: the `catalog list` note and the `tasks enrich-client --help` cost text assert the new wording.
- `test/v3100.test.mjs` accepts 3.10.0 or a later version.

## 3.10.0

`lgp leads update <id>`, reported missing in LeadGenius maintenance bug 564c61af (retest with 3.9.0): the CLI reference of the LeadGenius repo (docs/automation-api/11_CLI_Reference.md) documents it, and the route `PUT /api/automation/leads/{id}` exists, but no lgp release had the command.

### Added

- `lgp leads update <id>`: `PUT /leads/{id}` (write key). `--data <json>` (a JSON object; `null` clears a field) and the flags of the LeadGenius CLI reference: `--status`, `--phone-validity`, `--last-call-outcome`, `--employment-status`, `--next-action-date`, `--call-feedback` (`callFeedbackSummary`), `--persona-fit` (`personaFitValidation`), `--adjusted-score` (`adjustedLeadScore`, a number). A flag wins over the same field in `--data`. Nothing to update, invalid JSON, a non-object `--data` or a non-numeric score exits 1 before any request. The server's allowlist, validation and 404 for another company's lead are unchanged.

### Changed

- `contract/automation-contract.json`: `leads.update` now names `cli: "leads update"` with `cliSince: "3.10.0"` (the CLI gap note is gone).

### Tests

- `test/v3100.test.mjs` (mock server): the flags and `--data` in the body, the calling flags mapped to their fields, flags over `--data`, `null` kept, the id encoded in the path, refusals before any request, 404/400 errors exit 1, `--help`, and the version in the four files.
- `test/v390.test.mjs` accepts 3.9.0 or a later version.

## 3.9.0

Commands for the Responses Epsimo AI routes of LeadGenius branch `feat/automation-responses-ai` (site; based on `fix/responses-ai-failure`; not merged or deployed when this was written). Every new command matches an operation of the route contract (`contract/automation-contract.json`, synced from that branch with `npm run sync-contract`, 192 operations) with `cliSince: "3.9.0"`, and was checked against its route handler. `price` and the two reads are free; `classify` and `draft` use the company owner's Epsimo AI credits after a confirmed price. Nothing is sent to a prospect.

### Added

- `lgp sell responses price`: `POST /sell/responses/price` (read key, free). With `-c <client>`: the price of classifying the unlabelled conversations of the inbox (or `--ids`), with the replies left out and the owner's balance. With `--conversation <id>`: the price of its next suggested reply, or "included".
- `lgp sell responses classify`: the price, the question (as the CRM syncs: `--yes` skips it, `--estimate-only` stops after the price, no terminal and no `--yes` refuses), then `POST /sell/responses/classify` with `confirmCredits`. A 409 `CREDITS_CONFIRMATION_REQUIRED` shows the new price and asks again (`--yes` resends only when it is not higher). It stops before the start when nothing is eligible or the owner's credits do not cover it. Then it waits for the labels (`--no-wait` to skip; reading applies them) and prints the labelled count and the opt-outs. `--request-id` reuses the same batches.
- `lgp sell responses classify-status <batchIds>`: `GET /sell/responses/classify?batch=` (4 ids per read, `--wait`). A failed batch prints "Epsimo AI could not answer right now. Try again in a moment." and points to Try again in the app (it reuses the thread already charged).
- `lgp sell responses draft <conversationId>`: the price, then `POST /sell/responses/{id}/draft` (`-i` instructions); no question when the request is included in the conversation's thread. It prints the suggested reply as text (stdout) and says nothing was sent. While it is pending it reads `GET .../draft`. A failure says to ask again (the same thread, no new charge).
- `lgp sell responses draft-get <conversationId>`: `GET /sell/responses/{id}/draft`, the latest suggested reply as text, or its state.

### Changed

- `lgp sell responses --help` lists the Epsimo AI commands (paid) next to the free ones.
- `contract/automation-contract.json` synced from `feat/automation-responses-ai`: 5 new operations (`sell.responses.price`, `.classify`, `.classify.status`, `.draft`, `.draft.get`) and `sell.responses.classify.retry` in `notExposed` (Try again of a failed batch stays in the app).

### Tests

- `test/v390.test.mjs` (mock server): the price of the inbox's unlabelled conversations and of a draft, flag checks before any request, `--estimate-only`, the refusal without `--yes` and without a terminal, the start with `confirmCredits`, the 409 on a changed price (lower: resent; higher: not resent), nothing eligible, not enough credits, waiting and the labels summary, a failed batch, several batch reads, the draft text on stdout, an included draft without a question, a pending draft read until ready, a failed draft, `draft-get` (text, failure, `--format json`), no sending route, and the version in the three files.
- `test/contract.test.mjs`: the 5 operations of 3.9.0 (price read and free, classify and draft write and paid, two reads), the `notExposed` retry entry, and the new routes are sent by the commands.
- `test/brand.test.mjs`: the help of the new commands says "Epsimo AI" (and "Epsimo AI Responses" and the company owner for the paid ones), with no old name and no emoji in their source.
- `test/v380.test.mjs` accepts 3.8.0 or a later version.

### Docs

- README, skill (version 3.9.0; Safety rule 2 lists `classify` and `draft` as paid commands that ask) and references (`api_endpoints.md`, `cli_reference.md`, `use_cases.md` step 7 of use case 5, `workflows.md` section 18b).

### Release order

Publish after the LeadGenius PRs are live on app.leadgenius.app: the worker PR `fix/responses-ai-failure-worker` (dev-tt-new), then the site PRs `fix/responses-ai-failure` and `feat/automation-responses-ai` (dev-tt-new-102026). Against the current site the 5 new commands answer 404 (the routes do not exist yet).

## 3.8.0

The Sell LinkedIn commands of 3.7.0 show the provider, for LeadGenius branch `feat/linkedin-gtm-contract` (PR 7 of the gtm-api LinkedIn providers design, decision 18; site PR thierryteisseire/epsimoai-b2b#398, not deployed when this was written). The route contract (`contract/automation-contract.json`, synced from that branch with `npm run sync-contract`, still 187 operations) adds no operation: `sell.linkedin.status` gains `provider`, `webhooks.state` and, for gtm-api, a `gtm` block; `sell.linkedin.queue.list` rows gain `provider`; `sell.linkedin.queue.cancel` is unchanged. Choosing or switching the provider stays web only (new `sell.linkedin.switch` in `notExposed`). There is no new command and nothing sends.

### Changed

- `lgp sell linkedin status` prints the provider (`Unipile` or `gtm-api`) and the webhook state (`on` or `off`). With gtm-api it also prints the gtm-api account and browser status (and smart limits on or off) and, per kind (invitations, messages, profile lookups), what is left today: our limit, gtm-api's remaining budget (`unknown` when gtm-api gave none) and the lower of the two, which applies. It says when gtm-api is still importing the account or asks to log in again, and points a missing gtm-api key, a missing account or no provider at all to Settings > LinkedIn automation. Against a server without `provider` it prints no provider line.
- `lgp sell linkedin queue list` shows a Provider column (with Planned At and Reason) when the rows carry a provider, and its summary counts the rows per provider (`through gtm-api`, or `(1 gtm-api, 1 Unipile)`).
- `lgp sell linkedin queue cancel` names the provider of the cancelled or unchanged action.
- The help of the three commands points to Settings > LinkedIn automation (connect, set up, switch, pause and resume) instead of Settings > Unipile; the Unipile key itself is still saved in Settings > Unipile.
- `--format json`, before or after the command, prints the server's answer unchanged (`provider`, `webhooks.state`, `gtm.today`, the rows' `provider`), with nothing on stderr.
- `contract/automation-contract.json` synced from `feat/linkedin-gtm-contract`: the `sell.linkedin.setup`, `.pause`, `.send` and `.history` entries name both providers' web routes, and `sell.linkedin.switch` (`GET|POST /api/linkedin/switch`) is new.

### Tests

- `test/v380.test.mjs`: the gtm-api and Unipile status lines, the budget line, importing, log in again, missing key, account or provider, a server without `provider`, the queue Provider column and per-provider counts, the cancel line, `--format json` passthrough for the three commands (before and after the command), no switch, setup or pause route and no new command.
- `test/contract.test.mjs` checks that 3.8.0 adds no operation, that the three Sell LinkedIn operations are the only ones, and that `sell.linkedin.switch` and the gtm-api setup routes are recorded as not exposed.
- `test/v370.test.mjs` accepts 3.7.0 or a later version.

### Docs

- README, skill (version 3.8.0) and references (`api_endpoints.md`, `cli_reference.md`, `workflows.md` section 19) describe the provider fields, gtm-api's daily budget, `--format json`, and choosing or switching the provider as web-only.

### Release order

Publish after PR #398 and its stack (PRs 4 to 6) are live on app.leadgenius.app: the help and the hints name Settings > LinkedIn automation, which comes with PR 4. Against the current site the commands still run, without the provider lines (the answers have no `provider`).

### Brand (LGP-1)

- Brand in the README, the skill and its references, the plugin and package descriptions, the CLI and TUI help, and the Chrome extension pages: the product is called "LeadGenius" (the "Pro" suffix is dropped), and the account and agents app read "Epsimo AI" and "Epsimo AI Agents". Command names, env vars, headers and error codes are unchanged.
- README and SKILL.md: sign up with the free Epsimo AI account at https://apps.epsimoai.com/?signup=1 (one account for LeadGenius, ContentGenius and Epsimo AI Agents), then create the API key in LeadGenius Settings > API keys (https://app.leadgenius.app/settings-api-keys). Credits are bought by the company owner in Epsimo AI Agents and shared by the three apps; the credits message of `lgp` says so too.
- New `test/brand.test.mjs`: scans the docs, the source strings and the `--help` output of every command for the old names, and checks the sign-up, API key and shared-credits lines.

## 3.7.0

Commands for the Sell LinkedIn routes of LeadGenius branch `feat/linkedin-v2-automation` (PR 8 of the LinkedIn v2 (Unipile) design, decision 20; not merged or deployed when this was written). Every new command matches an operation of the route contract (`contract/automation-contract.json`, synced from that branch, 187 operations) with `cliSince: "3.7.0"`, and was checked against its route handler. All three are free, act only on the LinkedIn of the person who created the API key, and send nothing to LinkedIn.

### Added

- `lgp sell linkedin status` (`GET /sell/linkedin/status`): the account health, Premium or Free, today's invitations, messages and profile lookups and this week's invitations against the caps, the pause and its reason, and the counts of your own waiting actions. No Unipile key, secret or account id is returned.
- `lgp sell linkedin queue list` (`GET /sell/linkedin/queue`) with `--status all|pending|queued|sending|sent|skipped|failed|cancelled|expired`, `--lead`, `--limit` (1 to 100) and `--cursor`: your own actions of the last 30 days, newest first, one page of the server's `ownerSub` index, with the text preview of the app's queue panel (160 characters at most).
- `lgp sell linkedin queue cancel <id>` (`POST /sell/linkedin/queue/{id}/cancel`): cancels one of your own queued actions before it is sent (read & write key; not a viewer).
- Hints for `ACTION_NOT_FOUND`, `ACTION_SENDING`, `ACTION_CHANGED` and `LINKEDIN_QUEUE_NOT_FOUND`.
- `test/v370.test.mjs`: the new commands against a mock server (queries, the cancel path, refusals before any request, the hints, no sending, setup, pause or history route). `test/contract.test.mjs` checks the 3 operations of 3.7.0 (`read` for GET, `write` for cancel, free), that the commands send their routes, and that LinkedIn sending, setup, pause and history import are recorded as not exposed.

### Changed

- `test/v360.test.mjs` accepts 3.6.0 or a later version.

### Docs

- README, skill (version 3.7.0) and references (`api_endpoints.md`, `cli_reference.md`, `workflows.md` section 19) describe the new commands, their answers, the own-queue rule and the web-only LinkedIn features: queueing invitations and messages (single, bulk, Reply on LinkedIn), connecting and setting up LinkedIn, pause and resume, Load LinkedIn history.

### Release order

The site routes must be live on app.leadgenius.app before 3.7.0 is published: against the current site the new commands answer 404 `ROUTE_NOT_FOUND`.

## 3.6.0

Commands for the Sell Responses, Signal radar, opt-out list and Engagement workbench routes of LeadGenius branch `feat/automation-sell-responses-engagement` (PR 10 of the Responses / Signal radar and Engagement workbench designs; not merged or deployed when this was written). Every new command matches an operation of the route contract (`contract/automation-contract.json`, synced from that branch, 184 operations) with `cliSince: "3.6.0"`, and was checked against its route handler. All of them are free: nothing calls Epsimo AI and nothing is sent to a contact.

### Added

- `lgp sell responses context` (`GET /sell/responses/context`): clients, team members (assignee subs), inbound sources per platform without secrets, the key creator's role.
- `lgp sell responses list -c <client>` (`GET /sell/responses`) with `--status`, `--intent`, `--source`, `--campaign`, `--from`, `--to`, `--assignee any|me|none`, `--opted-out`, `--cursor`: 50 conversations per page and the counts per status.
- `lgp sell responses get <id>` (`GET /sell/responses/{id}`): the conversation, its lead, the latest reply, the inbound messages, the lead timeline and the opt-out state, with a notice that the texts are outside-authored.
- `lgp sell responses update <id>` (`PATCH /sell/responses/{id}`): `--status`, `--snooze-until`, `--assign <sub>` / `--unassign`, `--note` / `--clear-note`, `--unread` / `--read`.
- `lgp sell radar list -c <client>` (`GET /sell/signals/radar`) and `lgp sell radar account <id>` (`GET /sell/signals/accounts/{id}`): accounts ranked by heat, one account's contacts, timeline with points, breakdown and trend.
- `lgp sell signals sources` (`GET /sell/signals/sources`): the inbound webhook endpoints, their health and a masked path; owner or admin key creator; no secret is returned.
- `lgp sell suppressions list [--email <email>]` (`GET /sell/suppressions`) and `lgp sell suppressions add <email> [-c <client>]` (`POST /sell/suppressions`): check an email or page the company's opt-out list (hashed emails), and add an email to it.
- `lgp sell engagement list -c <client>` (`GET /sell/engagement`) with the filters of the page (`--stage`, `--status`, `--min-score`, `--qualification`, `--channel`, `--agent-email`, `--last-touch`, `--signal`, `--signal-days`, `--due`, `--crm`, `--created-from`, `--created-to`, `--search`, `--sort`, `--reverse`, `--page`).
- `lgp sell engagement changes -c <client> [--cursor]` (`GET /sell/engagement/changes`), `get <leadId> [--timeline-limit]` (`GET /sell/engagement/leads/{id}`, the drawer and the first timeline page) and `timeline <leadId>` (`GET .../activities`).
- `lgp sell engagement set <leadId>` (`PATCH /sell/engagement/leads/{id}`): `--stage` or `--status`, and/or `--next-action <date>|none`, with a `requestId`. `--status opted_out` asks first (`--yes`), because only an owner or admin can undo it.
- `lgp sell engagement log <leadId> --type <type>` (`POST /sell/engagement/leads/{id}/activities`): records a connection request, DM, email (`--step`, `--via`), call (`--outcome`, `--meeting-booked`), WhatsApp message, accepted invitation or note done outside LeadGenius; the type rules are checked before any request.
- `lgp sell engagement notes <leadId> --text|--file` (`PUT .../notes`): reads the lead first and sends its `updatedAt` and current notes, so the server's conflict check (409 `NOTES_CONFLICT`) protects someone else's change.
- `lgp sell engagement bulk -c <client> --leads <ids>` (`POST /sell/engagement/bulk`): one stage, status, note or next action on up to 200 leads; opting several out asks and sends `confirmCount`; exit 1 with the `--request-id` to rerun when some leads failed.
- `lgp webhooks list --webhook-id <id>`: the events of one inbound webhook, read through its index on the server.
- Hints for `VIEWER_READ_ONLY`, `OPT_OUT_UNDO_ADMIN_ONLY`, `CONTACT_SUPPRESSED`, `NOTES_CONFLICT`, `OPT_OUT_CONFIRMATION_REQUIRED`, `BULK_TOO_LARGE`, `SOURCES_ADMIN_ONLY` and `CONVERSATION_NOT_FOUND`.
- `test/v360.test.mjs`: the new commands against a mock server. `test/contract.test.mjs` checks that the 3.6.0 commands exist with `read` for GET and `write` for the rest, free, and that they send their routes.

### Changed

- `test/v350.test.mjs` accepts 3.5.0 or a later version.

### Docs

- README, skill (version 3.6.0, safety rules for replies and opt-outs) and references (`api_endpoints.md`, `cli_reference.md`, `workflows.md` section 18) describe the new commands, their answers, the roles and the web-only features (source secrets, Undo, radar rules, opening a mailbox, LinkedIn or WhatsApp, Chat with lead).

### Release order

The site routes must be live on app.leadgenius.app before 3.6.0 is published: against the current site the new commands answer 404 `ROUTE_NOT_FOUND`.

## 3.5.0

Commands for the three read-only CRM sync estimate routes of LeadGenius PR #355 (branch `feat/automation-crm-sync-estimates`, not merged or deployed when this was written). Every new command matches an operation of the route contract (`contract/automation-contract.json`, synced from that branch, 167 operations) with `cliSince: "3.5.0"`, and was checked against its route handler. The routes start, lock and bill nothing, and a read-only key may call them.

### Added

- `lgp sell crm-sync retry-estimate <runId> [--exclude-in-flight]` (`GET /sell/crm-sync/runs/{runId}/retry/estimate?excludeInFlight=`): the leads and credits a retry would confirm (the same numbers as the retry's 409 `details`), the price per lead, the owner's balance, the parts, the CRM assistant, `firstLeadOnly` and `blockers`.
- `lgp workbench runs crm-sync estimate-leads <runId> [--leads <ids>] [--require-email true|false] [--min-score <n>|none]` (`POST /workbench/runs/{runId}/crm-sync/estimate`, body `{ leadIds?, filters? }`): the count a run sync of these leads (all run leads without `--leads`) would confirm, with `total`, `requested`, `excluded`, the credits, the price per lead, the balance, `firstLeadOnly` and `blockers`. Without filter flags the server applies the saved lead CRM filters. With a filter flag `lgp` first reads the GET estimate with the flags, because a `filters` body replaces the saved filters as a whole.
- `lgp company-workbench crm estimate [--companies <ids>]` (`POST /company-workbench/crm/sync/estimate`, body `{ companyIds? }`): the companies a sync would confirm, those given but not scored yet, the tiers, the credits, the price per company, the balance, `firstLeadOnly` and `blockers`. Any member may read it.
- Readable output on stderr (not with `--format json`, which prints the server's answer): the cost and the price per thread, `Company owner's credits left: <n> (enough for this sync | not enough for this sync | the balance could not be checked)` for `remaining`, `insufficient` and `checkUnavailable`, the custom (MCP) CRM first-lead limit, and one `Blocked (<CODE>): <what to do>` line per blocker (`LEADS_IN_FLIGHT`, `CRM_STEP_RUNNING`, `ADMIN_ROLE_REQUIRED`, `PROJECT_NOT_CONNECTED`, `PROJECTS_UNVERIFIED`, `CUSTOM_CRM_FIRST_LEAD_ONLY`, `INSUFFICIENT_CREDITS`; another code is named as is), or the start command when nothing blocks it.
- `test/v350.test.mjs`: the new commands and the paid commands on the new routes against a mock server. `test/contract.test.mjs` checks that the 3.5.0 commands exist with a `read` permission and that they send their routes.

### Changed

- `lgp sell crm-sync retry` reads its estimate from `GET .../retry/estimate` instead of sending a retry confirmed with 0 leads and 0 credits and reading the 409. `--estimate-only` now works with a read key.
- `lgp workbench runs crm-sync start --leads` reads the count of those ids from `POST .../crm-sync/estimate` (with the filters of the GET estimate, as before) instead of a start confirmed with 0 leads, and shows the credits and the balance of that estimate. Without `--leads` the command is unchanged (GET estimate and `GET /credits`).
- `lgp company-workbench crm sync` reads its count from `POST .../crm/sync/estimate` instead of the settings, the balance and a sync confirmed with 0 companies. It shows the same information, plus the credits, the price per company.
- These three commands keep their flags, their questions, their start bodies and the resend on a 409 `*_CONFIRMATION_REQUIRED`. They now also print the first-lead limit and the blockers, and stop before asking (exit 1) when the estimate lists a blocker, because the confirmed start would refuse it. `--estimate-only` prints the estimate and its blockers and exits 0.

### Docs

- README, skill (version 3.5.0) and references (`api_endpoints.md`, `cli_reference.md`, `workflows.md`) describe the three estimates, their fields, the blockers and the paid commands that read them.

## 3.4.0

CRM sync commands for the automation routes of LeadGenius PR #333 (live on app.leadgenius.app): send leads and companies to your CRM through your company's CRM assistant in Epsimo AI Agents. Every new command matches an operation of the route contract (`contract/automation-contract.json`, synced from the LeadGenius repo, 164 operations) with `cliSince: "3.4.0"`, and was checked against its route handler.

### Added

- `lgp sell crm-sync` (Sell > Sync with CRM):
  - `context` (`GET /sell/crm-sync/context`): the clients you can sync, the CRM assistant, your role and the part limits. Free.
  - `estimate -c <client> [selection flags] [--page] [--page-size] [--search] [--no-cost]` (`POST /sell/crm-sync/estimate`, read key): the leads a sync would send, the credits and the owner's balance. Free. The selection flags are those of the app: `--leads`, `--exclude`, `--min-score`, `--qualification`, `--status`, `--crm`, `--created-from`, `--created-to`, `--require-cold-emails`, and `--no-require-email` (leads without a usable email are left out by default, like the app).
  - `preview -c <client> --lead <id>` (`GET /sell/crm-sync/preview`): the message the CRM assistant would get. Free.
  - `start -c <client> [selection flags] [--exclude-in-flight] [--request-id] [--estimate-only] [--wait] [--yes]` (`POST /sell/crm-sync`): reads the estimate, stops when no CRM assistant is set up, no lead matches, leads are already being synced (`--exclude-in-flight`) or the owner cannot pay, asks unless `--yes` (refuses without a terminal), then confirms with `confirmLeads` and `confirmCredits`. On 409 `LEADS_CONFIRMATION_REQUIRED` / `CREDITS_CONFIRMATION_REQUIRED` it asks again on a terminal; with `--yes` it resends once only when the cost is not higher. Each start sends a `requestId` (a new UUID, or `--request-id`); `lgp` prints it so an interrupted start can be repeated without a second sync.
  - `history [--limit] [--cursor]` (`GET /sell/crm-sync/runs`) and `status <runId> [--cursor] [--wait] [--interval]` (`GET /sell/crm-sync/runs/{runId}/status`). `--wait` polls with the cursor until the sync ends or its next part can start, and prints the counts as they change.
  - `next <runId>` (`POST /sell/crm-sync/runs/{runId}/next`): the next part of a sync of more than 1,000 leads, after showing its leads and credits.
  - `retry <runId> [--exclude-in-flight] [--request-id]` (`POST /sell/crm-sync/runs/{runId}/retry`): the failed and needs-check leads again. Its estimate is the server's answer to a retry confirmed with 0 leads and 0 credits, which starts nothing.
- `lgp workbench runs crm-sync estimate|preview|start <runId>` (`/workbench/runs/{runId}/crm-sync/...`): sync the leads of a Workbench run, with `--require-email true|false`, `--min-score <n>|none` and `--leads`. `start` confirms the estimated count (`confirmLeads`) with the estimate's filters and refuses while the run's own CRM step is syncing.
- `lgp company-workbench crm`: `settings get|set`, `lead-settings get|set` (`/company-workbench/crm/settings`, `/company-workbench/crm/lead-settings`; `set` needs a full access key and an owner or admin creator, and asks unless `--yes`), `preview --company <id>` and `sync [--companies <ids>]` (`POST /company-workbench/crm/sync`; the count comes from a sync confirmed with 0 companies, then `confirmCompanies`).
- Readable hints for the new codes: `LEADS_CONFIRMATION_REQUIRED`, `COMPANIES_CONFIRMATION_REQUIRED`, `LEADS_IN_FLIGHT`, `CUSTOM_CRM_FIRST_LEAD_ONLY` (the 1-lead limit of a CRM assistant that reaches the CRM through an MCP server; `sell crm-sync start` prints the command that syncs the first lead), `CRM_TARGET_REQUIRED`, `PROJECT_REQUIRED`, `ASSISTANT_REQUIRED`, `PROJECT_NOT_CONNECTED`, `CRM_STEP_RUNNING`, `REQUEST_IN_PROGRESS`, `SYNC_TOO_LARGE`, `PART_IN_PROGRESS`, `NO_MORE_PARTS`, `PART_ALREADY_STARTED`, `LEADS_INDEX_UNAVAILABLE`, `SELL_QUEUE_UNAVAILABLE`, `SELL_STORE_UNAVAILABLE`, `LEAD_CRM_NOT_ENABLED_FOR_COMPANY`, `SDR_NOT_ENABLED_FOR_COMPANY`. `CREDITS_CONFIRMATION_REQUIRED` and `INSUFFICIENT_CREDITS` also read the Sell details (`credits`, `leads`, `remaining`).
- TUI: the Sell menu reads the CRM sync context, history, status and settings, and starts a sync after its estimate.
- `test/v340.test.mjs`: the new commands against a mock server. `test/contract.test.mjs` also checks that the 3.4.0 commands exist and that they send their routes.

### Changed

- `paid-start.ts` (the estimate-then-confirm flow) takes several "estimate changed" codes and an amount label, and can leave a successful answer to the caller (used by `--wait`).

### Docs

- README, skill and references describe the new commands, the confirmation flow, their cost (one Epsimo AI assistant thread per synced lead or company, billed to the company owner) and the permissions they need. New workflow in `references/workflows.md`: sync a client's leads to the CRM.
- Web-app only: setting up the CRM assistant (CRM token, assistant, connection test) and listing a project's assistants.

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
