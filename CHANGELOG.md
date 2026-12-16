# Changelog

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
