# LeadGenius CLI

The official command-line interface for [LeadGenius](https://app.leadgenius.app) — B2B lead management, enrichment, AI scoring, and automation.

This repository holds the `leadgenius-cli` agent skill (in [`skills/leadgenius-cli/`](skills/leadgenius-cli/SKILL.md)) and the source of the `leadgenius-cli` npm package that provides the `lgp` command. It is maintained by Epsimo AI.

## Install the agent skill

```bash
npx skills add epsimoai/leadgenius-cli
```

The `skills` CLI needs Node.js 22.20 or later. The skill itself runs the `lgp` command from the `leadgenius-cli` npm package, which needs Node.js 18 or later:

```bash
npm install -g leadgenius-cli
```

### Claude Code

Install it as a plugin from the [Epsimo AI marketplace](https://github.com/epsimoai/marketplace). In a Claude Code session:

```
/plugin marketplace add epsimoai/marketplace
/plugin install leadgenius-cli@epsimoai
```

From a terminal, the same steps are `claude plugin marketplace add epsimoai/marketplace` and `claude plugin install leadgenius-cli@epsimoai`. The plugin's skill runs as `/leadgenius-cli:leadgenius-cli`.

Or install it as a personal skill in `~/.claude/skills/leadgenius-cli/` (drop `-g` for the project folder `.claude/skills/leadgenius-cli/`):

```bash
npx skills add epsimoai/leadgenius-cli -a claude-code -g
```

### Claude.ai and Claude Desktop

Build a ZIP that contains the skill folder, not loose files:

```bash
git clone https://github.com/epsimoai/leadgenius-cli
cd leadgenius-cli/skills && zip -r leadgenius-cli.zip leadgenius-cli
```

In Claude, open Customize > Skills and upload `leadgenius-cli.zip`. Skills need "Code execution and file creation" turned on in Settings > Capabilities. For the skill to call the LeadGenius API, also allow network egress (on Team and Enterprise plans, an owner controls the allowed domains).

### Kiro

```bash
npx skills add epsimoai/leadgenius-cli -a kiro-cli
```

This installs into `.kiro/skills/leadgenius-cli/` (with `-g`, `~/.kiro/skills/leadgenius-cli/`). In the Kiro IDE you can instead open the Agent Steering & Skills panel, choose + > Import a skill > Import skill from a repository URL, and paste `https://github.com/epsimoai/leadgenius-cli/tree/main/skills/leadgenius-cli`.

### Cursor

```bash
npx skills add epsimoai/leadgenius-cli -a cursor
```

This installs into `.agents/skills/leadgenius-cli/` (with `-g`, `~/.cursor/skills/leadgenius-cli/`). Invoke it with `/` in Agent chat.

### OpenAI Codex

```bash
npx skills add epsimoai/leadgenius-cli -a codex
```

This installs into `.agents/skills/leadgenius-cli/` (with `-g`, `~/.agents/skills/leadgenius-cli/`). In Codex you can also ask `$skill-installer` to install `https://github.com/epsimoai/leadgenius-cli/tree/main/skills/leadgenius-cli`. Invoke it with `$leadgenius-cli` or `/skills`.

### Any agent that supports Agent Skills

Run `npx skills add epsimoai/leadgenius-cli` and pick your agent, or copy the `skills/leadgenius-cli/` folder into the agent's skills folder. See the [skills CLI agent list](https://github.com/vercel-labs/skills/blob/main/docs/agents.md) for supported agents and their paths.

### Credentials

| Variable | Status | Where to get it |
| --- | --- | --- |
| `LGP_API_KEY` | Required | Create it in the LeadGenius web app at https://app.leadgenius.app/settings-api-keys |
| `LGP_URL` | Optional | Defaults to `https://app.leadgenius.app`; set it only to target another API base URL |
| `LGP_ADMIN_KEY` | Optional | LeadGenius administrator key, needed only for `cognito`, `admin` and `users provision`. The CLI sends it only on those commands |

To get started:

1. Create your free Epsimo AI account at https://apps.epsimoai.com/?signup=1. It is one account for LeadGenius, ContentGenius and Epsimo AI Agents.
2. Sign in to LeadGenius at https://app.leadgenius.app with that account and open Settings > API keys (https://app.leadgenius.app/settings-api-keys). Only an owner or admin of the company can create keys. Give the key a name and choose its access: Read only, Read and write, or Full access. The key is shown once, so store it right away.
3. Set the key in `LGP_API_KEY` (or run `lgp config set api-key`) and check it with `lgp auth test`.

Credits are bought by the company owner in Epsimo AI Agents, and LeadGenius, ContentGenius and Epsimo AI Agents use the same credits. LeadGenius and `lgp` cannot buy credits.

Keep keys out of chats, prompts and commits.

### Sample prompt

> List my LeadGenius clients, then show the 20 most recent leads for the first client.

[LeadGenius homepage](https://app.leadgenius.app)

## Features

- **27 command groups** for the LeadGenius automation API (`/api/automation`) and the admin API (`/api/admin`), including the Workbench, the Company Workbench, prompt versions and the company credit balance (lgp 3.2.0), and source-lead copy, enrichment catalog and provider services, client-wide enrichment, prompt tests, the territory pipeline and the Sell campaign assistant status (lgp 3.3.0), CRM sync of Sell leads, Workbench runs and Company Workbench companies with the CRM sync settings (lgp 3.4.0), the free estimates of the CRM sync retry, the run sync of chosen leads and the company sync (lgp 3.5.0), Sell Responses, Signal radar, the opt-out list and the Engagement workbench (lgp 3.6.0), your own Sell LinkedIn status and queue (lgp 3.7.0; with the provider, Unipile or gtm-api, from lgp 3.8.0), Epsimo AI labels and suggested replies in Sell Responses (lgp 3.9.0), and your Unipile accounts and the import of known LinkedIn provider ids as lead identities (lgp 3.11.0). A few web-app features have no API access: see [Web-app only features](#web-app-only-features)
- **Interactive TUI** — menu-driven interface, launches with `lgp` (no args)
- **Smart formatting** — tables, progress bars, colored statuses (use `--format json` for raw output)
- **Client picker** — dropdown selection instead of typing client IDs
- **Smart search** — detects an email, a name or a URL and runs the matching exact-match search
- **CSV import** — import leads from CSV files with auto-header mapping
- **Session persistence** — values saved with `lgp config set` go to `~/.leadgenius-cli/session.json` (file mode 0600, folder 0700) and load on the next run. A key from `LGP_API_KEY` is never written to disk.
- **Epsimo AI account** — sign in once (`lgp epsimo activate`); the token is saved to the session
- **Chrome Extension** — Google OAuth + email sign-in, API test from browser
- **Cross-platform binaries** — macOS (Intel + Apple Silicon), Windows, Linux

## Installation

```bash
npm install -g leadgenius-cli
```

Or run without installing:

```bash
npx leadgenius-cli --help
```

## Quick Start

```bash
# Make your API key available: set LGP_API_KEY in your shell profile or from
# your secret manager, or save it once (hidden prompt):
lgp config set api-key

# Check the connection
lgp auth test

# Launch interactive TUI
lgp

# List leads (prompts for client selection)
lgp leads list

# Search leads (exact match on email, first name [+ last name], or URL)
lgp leads search -q "Eric"

# Import from CSV
lgp leads import --file leads.csv
```

## Authentication

The CLI looks for your API key in this order:

1. **CLI flag:** `--api-key`. Kept for backward compatibility; the CLI warns when it is used, because the key ends up in shell history and the process list.
2. **Environment variable:** `LGP_API_KEY`. Recommended. Set it in your shell profile or load it from a secret manager. It is never written to disk.
3. **Saved session:** `lgp config set api-key` with no value asks for the key with hidden input (or reads it from stdin) and saves it to `~/.leadgenius-cli/session.json` with file mode 0600.

```bash
# Verify connection
lgp auth test

# Manage saved credentials
lgp config show       # shows the API key source; secrets masked
lgp config set api-key    # hidden prompt
lgp config reset      # clear all
```

Commands that need a password (`users provision`, `cognito create`, `cognito set-password`, `epsimo activate`) ask for it with hidden input when `--password` is left out. Deletes (`users delete`, `org delete`, `org remove-user`, `tables delete`, `generate schedule delete`, `companies aggregate --force-refresh`, `admin backup delete/restore`, `admin pitr disable`) ask for confirmation, and need `--yes` when there is no terminal. So do the commands that spend credits (`workbench runs start`, `company-workbench run`) and the other hard-to-undo 3.2.0 commands (`workbench definitions delete`, `workbench runs cancel|approve|reject`, `prompts activate|rollback`, `company-workbench settings set`).

## Global Options

| Flag | Default | Description |
|------|---------|-------------|
| `-k, --api-key <key>` | `LGP_API_KEY` env / saved session | API key (lgp_ prefix). Prefer `LGP_API_KEY`. |
| `-u, --url <url>` | `https://app.leadgenius.app` | API base URL |
| `-a, --admin-key <key>` | `LGP_ADMIN_KEY` env / saved session | Admin key for admin commands. Prefer `LGP_ADMIN_KEY`. |
| `-f, --format <fmt>` | smart | `json` for raw JSON output |

## Command Reference

### auth — Authentication

```bash
lgp auth test                    # verify API key (exit code 1 if it is invalid)
```

### leads — Lead Management

```bash
lgp leads list                   # list leads (shows client picker)
lgp leads list -c <client-id>    # list with explicit client
lgp leads list -c <client-id> -t <nextToken> --include-deleted
lgp leads get <id>               # get lead detail
lgp leads update <id> --status new --phone-validity Valid   # PUT /leads/{id} (3.10.0)
lgp leads update <id> --data '{"notes":"Asked for a demo","title":null}'   # null clears a field
lgp leads search -q "Jane Doe"   # smart search: email, "First Last", first name, or URL (exact match)
lgp leads import --file data.csv # import from CSV
lgp leads import --file data.json
lgp leads dedup -c <id> -m email # find duplicates
lgp leads dedup-resolve --keep <id> --merge <id1>,<id2>
lgp leads transfer --from <id> --to <id> --all --dry-run
lgp leads transfer --from <id> --to <id> --lead-ids <id1>,<id2>
lgp leads update-batch --field title --csv updates.csv   # CSV columns: id,title; PUT /leads, 25 per request
lgp leads activity <leadId> -t email_sent --notes "Follow-up"   # `lgp leads activity --help` lists the types
lgp leads activities <leadId>    # engagement history
lgp leads validate-ownership     # scan for orphaned leads
# lgp leads prune-blanks: not available (no API route), exits 1
```

### tasks — Background Jobs

```bash
lgp tasks list                   # list jobs
lgp tasks status <jobId>         # job status
lgp tasks enrich --lead <id>     # trigger enrichment (the company's default services)
lgp tasks enrich --lead <id> --service-id <serviceId>   # or --service-name <name>
lgp tasks copyright --lead <id>  # trigger AI content
lgp tasks score --lead <id>      # trigger scoring
lgp tasks score --lead <id1>,<id2> --overwrite   # re-score fields that have a value
lgp tasks estimate --services <id1>,<id2> --leads 250   # credits, balance and duration before an enrichment (free)
lgp tasks enrich-client -c <client> --services <id1>,<id2> [--limit 100] --estimate-only   # 3.3.0: estimate of a client-wide run (free)
lgp tasks enrich-client -c <client> --services <id1>,<id2> [--limit 100]   # paid: shows the estimate and asks unless --yes
lgp tasks items <jobId>          # status of each lead x field item (AWS batch jobs)
lgp tasks updated-fields <jobId> # the fields an enrichment job wrote, per lead
lgp tasks failures <jobId>       # error codes, counts, hints and affected leads
```

### fsd — Full-Stack Demand Pipeline

```bash
lgp fsd campaigns                # list campaigns
lgp fsd campaign <id>            # campaign detail
lgp fsd create-campaign -c <client> -n "My Campaign" --icp <id>
lgp fsd update-campaign <id> --target 200
lgp fsd deactivate-campaign <id>
lgp fsd run -c <client> --icp <id> --enrich --score
lgp fsd run -c <client> --campaign <campaignId>   # the campaign's settings are the defaults
lgp fsd status <pipelineId>
```

### companies — Territory Intelligence

```bash
lgp companies list -c <client>   # list territory companies (-t <nextToken> for the next page)
lgp companies list -c <client> --territory <territoryId>   # 3.14.0: only the companies of a market territory
lgp companies get <id>
lgp companies leads <id>         # leads for a company
lgp companies content-analysis <id>
lgp companies aggregate -c <client>
lgp companies aggregate -c <client> --company-name "Acme" --force-refresh   # deletes and rebuilds; asks for confirmation
lgp companies run-pipeline <client> [--batch-size 200]   # 3.3.0: Territory Workbench "Run pipeline" (free); from 3.11.1 calls again until the run is done
lgp companies run-pipeline <client> --no-follow          # one call only; prints the cursor when the run is not done
lgp companies run-pipeline <client> --cursor <cursor>    # continue an earlier run
lgp companies events list -c <client>
lgp companies events create --company-id <territoryCompanyId> --type new_lead --title "New lead"
lgp companies events generate -c <client>
lgp companies events radar -c <client>
```

`run-pipeline` groups all of the client's leads by company and creates or updates one territory company per company (at most the 20,000 most recent leads per run). The server stops a call after about 20 seconds and answers `done: false` with a `cursor` when companies are left. From 3.11.1 the command sends the cursor back until `done` is true, prints `Saving companies: N of M` after each call, and adds up the created and updated counts. It stops with an error after 3 calls in a row that save no new company, or on a failed call, and prints how many companies were done and the `--cursor` to continue with. An answer without `done` (older LeadGenius servers) is a finished run. `--batch-size` is the number of leads read per page, not a total.

### territories — Market Territories (3.14.0)

```bash
lgp territories list -c <client>   # the client's market territories: id, name, country, level, areas, counts
```

Read only and free. These are the territories that Market Intelligence's **Create territory** hands off to a client (the ones the Territory Workbench lists), with the ICP filters of the session and aggregate counts (accounts, contacts, with email, with phone). A count under 10 shows as `<10` (`null` in `--format json`, named in `counts.suppressed`); there is no person or company data. `lgp companies list -c <client> --territory <id>` lists the territory companies of one territory. Market Intelligence itself (sessions, sizing, scenarios, the market ICP agent) stays in the app.

### users — User Management

```bash
lgp users list
lgp users get <id>
lgp users create -e user@example.com --role member --group user
lgp users update <id> --role member
lgp users delete <id>            # asks for confirmation (--yes to skip)
lgp users provision -e user@example.com --company-id <id> --role member --group user \
  --menu-access dashboard,enrich-leads   # asks for the password; no API key when joining a company
lgp users menu-config            # available menus per group
```

### org — Organization Management

```bash
lgp org list                     # list companies
lgp org get <id>
lgp org create -n "Acme Corp"
lgp org rename <id> -n "New Name"
lgp org delete <id>              # asks for confirmation (--yes to skip)
lgp org users <companyId>
lgp org add-user <companyId> -e user@example.com --role member
lgp org update-user <userId> --role member
lgp org remove-user <userId>     # asks for confirmation (--yes to skip)
```

### cognito — User Pool (requires admin key)

```bash
lgp cognito list                 # list Cognito users
lgp cognito get -e user@example.com
lgp cognito create -e user@example.com          # asks for the password
lgp cognito enable -e user@example.com
lgp cognito disable -e user@example.com
lgp cognito set-password -e user@example.com    # asks for the password
lgp cognito set-attributes -e user@example.com --attributes '{"custom:allowed_views":"role:sales|focus"}'
```

### epsimo — Epsimo AI

```bash
lgp epsimo activate -e user@example.com   # asks for the password, saves the token
lgp epsimo info                  # profile & plan
lgp epsimo credits               # credit balance
lgp epsimo threads               # thread usage
```

In TUI mode, the Epsimo AI menu signs you in through a Cognito → Epsimo AI token exchange.

Credits cannot be bought through LeadGenius or `lgp`: the server refuses purchases (403 `CREDIT_PURCHASE_DISABLED`). The company owner adds credits in Epsimo AI Agents at https://chat2.epsimoagents.com; LeadGenius, ContentGenius and Epsimo AI Agents use the same credits. `lgp epsimo purchase` was removed in 3.1.0.

### tables — Generic CRUD

```bash
lgp tables list <TableName>      # list records
lgp tables get <TableName> <id>
lgp tables create <TableName> -d '{"name":"test"}'
lgp tables update <TableName> <id> -d '{"status":"active"}'
lgp tables delete <TableName> <id>   # asks for confirmation (--yes to skip)
```

Supported tables: `Company`, `CompanyUser`, `ICP`, `ABMCampaign`, `TargetAccount`, `Agent`, `AgentSettings`, `SdrAiSettings`, `UrlSettings`, `Client`, `Maintenance`, `EnrichmentService`, and [more](skills/leadgenius-cli/references/api_endpoints.md).

### generate — Lead Generation

```bash
lgp generate from-icp --icp <id> -c <client> --max-leads 200
lgp generate direct --provider <name> --config '{}' -c <client>   # Trigger.dev runtime only
lgp generate status <runId>
lgp generate history
lgp generate schedule create --icp <id> -c <client> --frequency weekly
lgp generate schedule list
lgp generate schedule pause <id>
lgp generate schedule resume <id>
lgp generate schedule update <id> --frequency daily --max-leads 50
lgp generate schedule delete <id>
```

Cost and Epsimo AI token depend on how the site runs lead generation (`lgp generate --help` prints the same table):

| Runtime | `from-icp` | `direct` |
|---------|-----------|----------|
| AWS (the response has `"runtime": "aws"`) | No Epsimo AI token needed. The company owner is billed 1 credit per 10 saved leads (minimum 1 per search). Apify ICPs only. | 409 `LEAD_GENERATION_WORKFLOW_NOT_AVAILABLE` |
| Trigger.dev | Needs an Epsimo AI token (`lgp epsimo activate`): 1 credit per saved lead, charged to that account. Without a token: 402 `EPSIMO_TOKEN_REQUIRED`. | Same as `from-icp` |

`lgp` sends the saved Epsimo AI token when there is one, and prints a readable hint for the 409, 402 and `INSUFFICIENT_CREDITS` errors.

### leads agent-search — Find leads with Epsimo AI (3.14.0)

```bash
lgp leads agent-search start --icp <id> [-c <client>] [--target 10|25|50|100] [--wait] [--yes]   # paid: asks first
lgp leads agent-search status <searchId> [--wait]                                               # free
```

An Epsimo AI sourcing assistant searches for people matching the ICP and saves them to Enriched leads. The search opens one Epsimo AI thread billed to the company owner at the assistant's model price (runs 1-20 of the thread are included); Apollo, Hunter or API Bridge calls use your own provider plans. `start` asks first (`--yes` skips the question; without a terminal it refuses). Without `-c` the newest "Lead Search" client is used. `status` prints the status, the counters, the stop reason, the results link and the leads (at most 200). `awaiting_criteria` and `waiting_user` need an answer in the app's chat tab. The ICP must have a country and a job title or seniority level (409 `ICP_NOT_READY`), and the Epsimo AI project owner sets up the sourcing assistant once in the app (409 `AGENT_TARGET_REQUIRED` until then). The chat tab, "Find 25 more" and Stop stay in the app.

### campaigns - ABM Campaigns

Not available: the API has no `/campaigns` route, so `lgp campaigns list/create` exit 1. Use `lgp fsd campaigns` for pipeline campaigns, or the ABMCampaign table:

```bash
lgp tables list ABMCampaign
```

### clients — Client Management

```bash
lgp clients list
lgp clients create -n "Acme Corp" --company-url https://example.com
```

From 3.2.0 these call `GET` / `POST /api/automation/clients` (a read key lists, a read & write key creates). Client names are unique in a company: a taken name answers 409 `CLIENT_NAME_TAKEN`, and `lgp` prints the `client_id` of the existing client.

### workbench — Workflows and Runs (3.2.0)

The saved workflows of the Workbench page and their runs. A key acts as the person who created it, with that person's current role and client access.

```bash
lgp workbench options -c <client>              # clients, connected projects, ICPs, services, copywriting settings, campaigns
lgp workbench definitions list [-c <client>] [--cursor <c>]
lgp workbench definitions get <id>
lgp workbench definitions create --file workflow.json   # adds a formSessionId when the file has none
lgp workbench definitions update <id> --file workflow.json   # reads updatedAt first when the file has none
lgp workbench definitions delete <id>          # asks for confirmation (--yes to skip)
lgp workbench runs list [-c <client>] [-s running] [-d <definitionId>]
lgp workbench runs start <definitionId>        # uses credits: shows the workflow and balance, asks (--yes to skip)
lgp workbench runs get <runId> --watch         # polls for changes until the run ends, pauses or waits for approval
lgp workbench runs leads <runId>
lgp workbench runs changes <runId> --cursor <c>
lgp workbench runs pause|resume <runId>
lgp workbench runs retry <runId> --step enrichment
lgp workbench runs cancel|approve|reject <runId>   # ask for confirmation (--yes to skip)
lgp workbench runs export <runId> --fields firstName,lastName,email --out run.csv
```

A run is billed to the Epsimo AI credits of the company owner, like **Start** in the app. Nothing is charged when the start is accepted; each step bills as it runs: lead search 1 LeadGenius credit per 10 saved leads (at least 1), catalog enrichment each service's own price for every lead it writes data to (for example 4 credits for Company qualification, with no extra charge per lead), and AI steps per Epsimo AI thread. `resume` and `retry` check credits first and continue billed steps. `approve` sends the run's qualified leads to its Woodpecker campaign.

### company-workbench — Account ABM (3.2.0)

One row per company across all your clients, scored A, B or C from fit and intent. Separate from `lgp companies` (the older per-client territory rows).

```bash
lgp company-workbench settings get
lgp company-workbench settings set --file settings.json   # admin key; asks for confirmation
lgp company-workbench import                   # free; repeats until every company is imported
lgp company-workbench companies list --tier A [--cursor <c>]
lgp company-workbench companies get <id>
lgp company-workbench estimate [--count <n>]   # credits of a run (free)
lgp company-workbench run [--companies <id1>,<id2>]   # shows the estimate, asks (--yes to skip), then starts
```

`run` reads the estimate and sends it as `confirmCredits`. When the settings or the company count changed in between, the server answers 409 `CREDITS_CONFIRMATION_REQUIRED` with the new estimate: on a terminal `lgp` asks again; with `--yes` it resends only when the new estimate is not higher. The credits are those of the company owner, charged per successful tool call. Follow the run with `lgp tasks status <jobId>`. `import`, `run` and `settings set` need a key created by a company owner or admin.

### prompts — Scoring and Email Prompts (3.2.0)

```bash
lgp prompts list [--kind score]                # kinds: score, cold_email, cold_email_1, cold_email_2, cold_email_3
lgp prompts get <kind> <versionId>
lgp prompts create <kind> --text-file prompt.txt [--notes "..."] [--based-on <n>]   # saves a draft
lgp prompts activate <kind> <versionId|default>   # admin key; asks for confirmation
lgp prompts rollback <kind>                    # admin key; asks for confirmation
lgp prompts test <kind> <versionId> -c <client> [--leads 5] [--estimate-only] [--wait]   # 3.3.0: A/B test on sample leads (paid)
lgp prompts test-result <testId> [--wait]
```

`prompts test` compares a saved version with the active prompt on sample leads of a client: one AI call per sample lead, variant and changed email slot, charged to the company owner's Epsimo AI credits. It shows the estimate and asks unless `--yes`, and refuses without a terminal. No lead is changed. The other prompt calls are free. Reading one version and every change need a key created by a company owner or admin. Activate and rollback change every later run of the company.

### credits — Company Credit Balance (3.2.0)

```bash
lgp credits                      # remaining Epsimo AI credits of the company owner
```

Needs only the API key (no Epsimo AI token, unlike `lgp epsimo credits`). The company owner pays for every AI or batch run of the company, whoever starts it.

### source-leads - Copy Lead Search Results (3.3.0)

```bash
lgp source-leads copy <id1> <id2> --target b2b       # into B2B leads
lgp source-leads copy <id1>,<id2> --target enrich -c <client>   # into B2B leads and enriched leads
```

Free, 1 to 200 ids per call. A lead that already exists in the target client is not created again: only its empty fields are filled.

### enrichment-services - Catalog and Provider Services (3.3.0)

```bash
lgp enrichment-services catalog list               # Epsimo AI catalog entries, credits, and your enrichment runtime
lgp enrichment-services catalog install <entryId> [--idempotency-key <key>]   # full access key
lgp enrichment-services credentials                # connections saved in the app (metadata only, never a key)
lgp enrichment-services provider create --preset hunter --credential <credentialId> [--operation email-finder]
lgp enrichment-services provider update <id> --active false
lgp enrichment-services provider delete <id>       # asks for confirmation
```

Each lead and catalog service pair that writes data costs that service's price (the entry's `credits`, or `cachedCredits` when the answer comes from the tools.epsimo.org cache; for example 4 for Company qualification, 1 when cached, 2 for Company URL), billed once to the company owner after the fields are written. There is no extra charge per lead. A call that fails, ends with a "no data" warning or finds the field already filled costs nothing. Provider services use a key your company saved in the app (Settings > Enrichment Workbench > Connections) and cost 0 LeadGenius credits. Provider keys are never sent through `lgp`. Catalog install and the provider commands need a full access key; the provider commands and `credentials` also need a key created by a company owner or admin.

### sell - Campaign Assistant Status (3.3.0) and Sync with CRM (3.4.0, retry estimate 3.5.0)

```bash
lgp sell campaigns assistant    # platform, assistant, last connection test (read-only, free)
```

Setting the assistant up stays in the app (Sell > Campaigns).

Sell > Sync with CRM sends the leads of one client to your CRM (HubSpot, Pipedrive, Twenty and the other CRMs of the app) through your company's CRM assistant in Epsimo AI Agents:

```bash
lgp sell crm-sync context                              # clients, CRM assistant, part limits (free)
lgp sell crm-sync estimate -c <client> [--min-score 60] [--status new] [--crm never]   # leads and credits (free)
lgp sell crm-sync preview -c <client> --lead <leadId>  # the message the assistant would get (free)
lgp sell crm-sync start -c <client> [rules] [--wait]   # paid: shows the estimate, asks (--yes to skip)
lgp sell crm-sync start -c <client> --leads <id1>,<id2> --yes   # only these leads (at most 1,000)
lgp sell crm-sync history [--limit 20]
lgp sell crm-sync status <runId> [--wait]              # per-lead states and counts; --wait polls until it ends
lgp sell crm-sync next <runId>                         # paid: next part of a sync of more than 1,000 leads
lgp sell crm-sync retry-estimate <runId> [--exclude-in-flight]   # leads, credits and blockers of a retry (free, read key; 3.5.0)
lgp sell crm-sync retry <runId>                        # paid: the failed and needs-check leads again
```

The selection flags are those of the app: `--leads`, `--exclude`, `--min-score`, `--qualification`, `--status`, `--crm never|synced|failed|changed`, `--created-from`, `--created-to`, `--require-cold-emails`. Leads without a usable email are left out unless `--no-require-email`.

`start` reads the free estimate and sends its numbers back as `confirmLeads` and `confirmCredits`, with a new `requestId` (or `--request-id <id>`; a repeat with the same id returns the same sync instead of a second one). When the count or the cost changed in between, the server answers 409 `LEADS_CONFIRMATION_REQUIRED` or `CREDITS_CONFIRMATION_REQUIRED` with the new numbers: on a terminal `lgp` asks again; with `--yes` it resends only when the cost is not higher. `lgp` stops before asking when no CRM assistant is set up, when no lead matches, when some leads are already being synced (add `--exclude-in-flight`, else 409 `LEADS_IN_FLIGHT`) and when the owner's credits do not cover the estimate (402 `INSUFFICIENT_CREDITS`). `retry` reads its numbers from the retry estimate (`GET .../retry/estimate`, from 3.5.0; 3.4.0 sent a retry confirmed with 0 leads and 0 credits and read the 409).

When the CRM assistant reaches your CRM through an MCP server, the first sync is limited to 1 lead (409 `CUSTOM_CRM_FIRST_LEAD_ONLY`). Sync one lead first (`--leads <one id>`); once it is created, updated or unchanged in your CRM, larger syncs are allowed, also for Workbench runs and companies.

Each synced lead runs one Epsimo AI assistant thread, billed to the company owner at the assistant's thread price (0.5 credit per lead with the Epsimo LLM AI model in the December 2026 test). Nothing is charged when the sync starts: each thread is charged after it runs. Estimates, previews, history and status are free. Setting the CRM assistant up stays in the app (Sell > Sync with CRM, "CRM assistant").

### CRM sync of Workbench runs and Company Workbench companies (3.4.0, estimates 3.5.0)

```bash
lgp workbench runs crm-sync estimate <runId> [--require-email true|false] [--min-score 50|none]   # free
lgp workbench runs crm-sync estimate-leads <runId> [--leads <ids>] [filters]   # leads, credits and blockers for these ids (free, read key; 3.5.0)
lgp workbench runs crm-sync preview <runId> --lead <leadId>          # free
lgp workbench runs crm-sync start <runId> [--leads <ids>] [filters]  # paid: shows the count, asks (--yes to skip)
lgp company-workbench crm settings get                               # company target: project, assistant, tiers, template
lgp company-workbench crm settings set --file crm.json               # admin key, owner or admin; asks
lgp company-workbench crm lead-settings get                          # lead target of runs and Sell, filters, template
lgp company-workbench crm lead-settings set --file lead-crm.json     # admin key, owner or admin; asks
lgp company-workbench crm preview --company <id>                     # free
lgp company-workbench crm estimate [--companies <ids>]               # companies, credits and blockers (free, read key, any member; 3.5.0)
lgp company-workbench crm sync [--companies <ids>]                   # paid; owner or admin; asks (--yes to skip)
```

A run sync confirms the count of the run estimate (`confirmLeads`, 409 `LEADS_CONFIRMATION_REQUIRED` when it changed) and refuses while the run's own CRM step is syncing (409 `CRM_STEP_RUNNING`). A company sync confirms the server's count (`confirmCompanies`, 409 `COMPANIES_CONFIRMATION_REQUIRED`); `lgp` reads that count from the company estimate (from 3.5.0; 3.4.0 sent a sync confirmed with 0 companies). With `--leads`, a run sync reads its count from the estimate for those ids. Both sync at most 1,000 leads or 500 companies, one Epsimo AI assistant thread each, billed to the company owner. Follow them with `lgp tasks status <jobId>`. `lead-settings set` keeps the CRM assistant setup and the custom (MCP) CRM target saved by the app.

The three estimates of 3.5.0 (`sell crm-sync retry-estimate`, `workbench runs crm-sync estimate-leads`, `company-workbench crm estimate`) start, lock and bill nothing, and a read-only key may call them. Each prints the count the start would confirm, the credits, the price per thread, the company owner's balance (and whether it covers the sync), the custom (MCP) CRM first-lead limit (`firstLeadOnly`), and each blocker in words: `LEADS_IN_FLIGHT`, `CRM_STEP_RUNNING`, `ADMIN_ROLE_REQUIRED`, `PROJECT_NOT_CONNECTED` / `PROJECTS_UNVERIFIED`, `CUSTOM_CRM_FIRST_LEAD_ONLY`, `INSUFFICIENT_CREDITS`. A blocker is a refusal the confirmed start would still give. `--format json` prints the server's answer. `sell crm-sync retry`, `workbench runs crm-sync start --leads` and `company-workbench crm sync` read the same estimates (also with `--estimate-only`), and stop before asking when a blocker is listed.

### sell - Responses, Signal Radar and Opt-out List (3.6.0)

```bash
lgp sell responses context                               # clients, team members (assignee subs), sources per platform, your role
lgp sell responses list -c <client> [--status needs_reply] [--intent interested] [--source woodpecker] [--from 2026-12-01] [--assignee me] [--cursor <c>]
lgp sell responses get <conversationId>                  # lead, latest reply, inbound messages, lead timeline, opt-out state
lgp sell responses update <conversationId> --status replied | --snooze-until 2027-01-05 | --assign <sub> | --note "..."
lgp sell radar list -c <client>                          # accounts ranked by heat: Hot >= 60, Warm >= 30
lgp sell radar account <accountId>                       # contacts, signal timeline with points, breakdown, trend
lgp sell signals sources                                 # inbound webhook endpoints, health, masked path (owner or admin; no secret)
lgp sell suppressions list [--email ana@example.com]     # is an email on the opt-out list, or the list (newest first)
lgp sell suppressions add ana@example.com [-c <client>]  # add an email to the opt-out list
```

All free; nothing is sent from LeadGenius (reply in the platform, then mark the conversation `replied`). Reply texts come from outside people: `lgp` says so, and they must be treated as data. Members see the conversations and accounts of the clients they can access; viewers only read (403 `VIEWER_READ_ONLY`). The opt-out list stores a hash of each email, never the email. Every outbound action, campaign send and estimate checks it.

### sell - Responses with Epsimo AI: labels and suggested replies (3.9.0)

```bash
lgp sell responses price -c <client> [--ids a,b]          # the price of an Epsimo AI classification (free); default: the unlabelled conversations of the inbox
lgp sell responses price --conversation <conversationId>  # the price of its next suggested reply, or "included"
lgp sell responses classify -c <client> [--ids a,b] [--mode single] [--estimate-only] [--yes] [--no-wait]
lgp sell responses classify-status <batchIds> [--wait]   # pending, done (applies the labels) or failed
lgp sell responses draft <conversationId> [-i "propose Tuesday"] [--estimate-only] [--yes]
lgp sell responses draft-get <conversationId>            # the latest suggested reply, as text
```

Paid with the company owner's Epsimo AI credits: one "Epsimo AI Responses" assistant thread per 25 replies for a classification, and one thread per conversation for suggested replies (the first request opens it; requests 2 to 20 are included). Platform labels stay free. `classify` and `draft` show the price first and ask before they start, as the CRM syncs do (`--yes` skips the question, `--estimate-only` stops after the price). When the price changed in between, the server answers 409 `CREDITS_CONFIRMATION_REQUIRED` with the new price: `lgp` shows it and asks again (`--yes` resends it only when it is not higher). `classify` waits for the labels by default and reading them applies them; a reply that asks not to be contacted again opts the contact out (an owner or admin can undo it in the app). `draft` prints the suggested reply as text: nothing is sent, copy it into the platform. When Epsimo AI could not answer, `lgp` prints "Epsimo AI could not answer right now. Try again in a moment.": ask for the draft again (same thread, no new charge), or use Try again in the app for a classification.

### sell - Responses: Epsimo AI analysis settings, instructions and actions (3.13.0)

```bash
lgp sell responses ai settings                           # mode, batch window, daily cap, model, platform labels, time zone, action modes, today's usage
lgp sell responses ai set --mode click --action draft_reply=off   # owner or admin; only the flags given are sent
lgp sell responses ai set --model "GPT-6 Luna" [--yes]   # shows the live price per thread and asks first
lgp sell responses ai set --mode auto [--yes]            # shows the model, price, daily cap and a 7-day estimate, and asks first
lgp sell responses ai usage                              # today's Automatic spend against the cap, free tests used
lgp sell responses ai prompts [-c <client>]              # the active instructions (company:v4, client:v2 or default:3) and their versions
lgp sell responses ai prompt-save --file instructions.txt [-c <client>] [--notes "..."]   # or --text "..."; a draft, 4,000 characters at most
lgp sell responses ai test --file reply.txt [--version-id <id> | --instructions-file draft.txt] [--compare]   # free, 30 a day; writes nothing
lgp sell responses ai prompt-activate <versionId> [-c <client>] [--yes]
lgp sell responses ai prompt-reset [-c <client>] [--yes] # the code default, or no client override
lgp sell responses action <conversationId> a1            # apply a suggested action of the last analysis
lgp sell responses action-dismiss <conversationId> a2
lgp sell responses action-undo <conversationId> a1
```

All free; nothing is sent to a prospect. These are the Epsimo AI tab of Sell > Responses: how Epsimo AI reads replies (On click, Automatic or Off, the batch window, the daily cap, the model, whether it may replace platform labels, and per action type off, suggest or auto), the instructions it follows (per company, or per client), a free test on one sample message, and the decisions on the actions it suggested for a conversation. A key acts as its creator: settings changes, instructions and tests need an owner or admin (403 `ADMIN_ROLE_REQUIRED`); members apply, dismiss and undo actions on the clients they can open; viewers read.

A model change or switching to Automatic sets what the company owner's Epsimo AI credits pay later, so `ai set` works like a paid start: the server first answers 409 `MODEL_PRICE_CONFIRMATION_REQUIRED` (the live price per thread of 25 replies) or `AUTO_CONFIRMATION_REQUIRED` (model, price, daily cap, estimate from the last 7 days); `lgp` prints them and asks, then sends the same change with `confirmCredits` or `confirmAutomatic`. `--yes` confirms without asking (a price that went up in between is not accepted), and without a terminal it refuses. While Automatic is not open to your company the server answers 403 `AUTOMATIC_NOT_AVAILABLE`. `--action stage=auto` is refused: Meeting booked is never automatic. `prompt-activate` and `prompt-reset` change every later analysis, so they ask first too (`--yes` skips the question).

Instructions and samples come inline (`--text`, `--instructions`) or from a UTF-8 file (`--file`, `--instructions-file`); line ends are normalised and the 4,000-character limit is checked before anything is sent. The action ids (`a1`, `a2`, ...) are in `ai.actions` of `lgp --format json sell responses get <conversationId>`. A paid action (suggested reply, CRM note or task) answers 409 `PAID_FLOW_REQUIRED`: run its paid flow first (`lgp sell responses draft <conversationId>`, with its price confirmation), then `lgp sell responses action <conversationId> <actionId> --completed`. Paid actions and Meeting booked cannot be undone; an opt-out is undone in the app by an owner or admin. `--format json` prints every answer unchanged.

### sell - Engagement Workbench (3.6.0)

```bash
lgp sell engagement list -c <client> [--stage called,answered] [--status all] [--channel email] [--due overdue] [--sort score] [--page 2]
lgp sell engagement get <leadId>                         # full lead, stage, status, channels, next action, latest activities
lgp sell engagement timeline <leadId> [--cursor <c>]     # all activities, newest first
lgp sell engagement changes -c <client> [--cursor <c>]   # activities written since a cursor (polling)
lgp sell engagement log <leadId> --type call --outcome no_answer      # record an action done elsewhere
lgp sell engagement log <leadId> --type email_sent --step 1 --via gmail --subject "Hello"
lgp sell engagement log <leadId> --type note_added --note "Met at the fair" --append-to-notes
lgp sell engagement set <leadId> --stage meeting_booked | --status nurture | --next-action 2027-01-05
lgp sell engagement set <leadId> --status opted_out      # asks (--yes to skip); only an owner or admin can undo it
lgp sell engagement notes <leadId> --text "..." | --file notes.txt   # with the app's conflict check
lgp sell engagement bulk -c <client> --leads <id1>,<id2> --status nurture   # at most 200 leads per call
```

Stages: `to_contact`, `connection_sent`, `connected`, `dm_sent`, `email_1_sent`, `email_2_sent`, `called`, `answered`, `meeting_booked`. Statuses: `active`, `nurture`, `not_interested`, `opted_out`. A logged action moves the stage; `answered` and `meeting_booked` never go back on their own. `log` sends nothing: it records a call, an email sent from your mailbox, a LinkedIn invitation or message, or a WhatsApp message. On an opted-out lead, outbound types answer 409 `CONTACT_SUPPRESSED`. Any member may opt a lead out; taking it out of `opted_out` needs a key created by an owner or admin (403 `OPT_OUT_UNDO_ADMIN_ONLY`). `set`, `log` and `bulk` send a `requestId` (new each time, or `--request-id`): repeating the same id writes nothing twice. `notes` reads the lead first and sends its `updatedAt` and current notes, so a change someone else made in between answers 409 `NOTES_CONFLICT` with their text instead of being overwritten.

### sell - LinkedIn Status and Queue (3.7.0; provider from 3.8.0)

```bash
lgp sell linkedin status                                 # your LinkedIn: provider (Unipile or gtm-api), health, Premium or Free, caps used today and this week, gtm-api's daily budget, pause, waiting actions
lgp sell linkedin queue list [--status pending|sent|failed|...] [--lead <leadId>] [--limit 20] [--cursor <c>]   # with the provider of each action
lgp sell linkedin queue cancel <actionId>                # cancel one of your own queued actions before it is sent
lgp --format json sell linkedin status                   # the whole answer as JSON (also: lgp sell linkedin status --format json)
```

All free, and only the LinkedIn of the person who created the API key: a teammate's actions never show and cannot be cancelled (404 `ACTION_NOT_FOUND`). Nothing here sends. Queueing LinkedIn invitations and messages (single, bulk, Reply on LinkedIn), connecting and setting up LinkedIn, pausing or resuming sending, and Load LinkedIn history stay in the app. `queue list` covers the last 30 days, newest first; with `--status` or `--lead` a page can hold fewer rows than `--limit`, so go on with `--cursor` while one is given. Each action shows the text preview of the app's queue panel (160 characters at most, only while it waits); no Unipile key, secret, account or provider id is returned. `queue cancel` needs a key with write access and a creator who is not a viewer; an action being sent answers 409 `ACTION_SENDING`.

From 3.8.0 each user sends through one provider, chosen in the app (Settings > LinkedIn automation): their own Unipile key or their own gtm-api account. `status` prints the provider and the webhook state (`on` or `off`); with gtm-api it also prints the gtm-api account and browser status and, per kind (invitations, messages, profile lookups), what is left today: our limit, gtm-api's remaining budget, and the lower of the two, which applies. `queue list` has a Provider column and counts the rows per provider; after a switch of provider the older rows keep theirs, and the queued ones were cancelled with the reason `Provider changed` (plan them again in the app). `queue cancel` names the provider of the action. `--format json` prints the server's answer unchanged (`provider`, `webhooks.state`, `gtm.today`). Choosing or switching the provider, the gtm-api key and the account binding stay in the app; no gtm-api key, account, webhook or member id is returned.

### sell - LinkedIn Accounts and Identities (3.11.0)

```bash
lgp sell linkedin accounts                               # the Unipile accounts under your own key: name, type, status, Sell account, linked by another user, id …last6, LeadGenius webhooks
lgp sell linkedin identities import --client <clientId> --from-notes --dry-run   # count what would be imported, write nothing
lgp sell linkedin identities import --client <clientId> --from-notes             # asks first; --yes to skip the question
```

`accounts` reads `GET /sell/linkedin/accounts`: only the accounts under the Unipile key of the person who created the API key (one key per user, no company key). It returns no Unipile key, full account id, provider id or webhook URL. Choosing which LinkedIn account Sell uses stays in the app: Settings > LinkedIn automation > Run setup shows a picker when your key has more than one LinkedIn account.

`identities import` stores the LinkedIn provider ids written in a client's lead notes (for example `LinkedIn provider_id: ACoAA...`) as lead identities, so inbound LinkedIn messages through Unipile match those leads. It reads every lead of the client (`GET /leads`, fields `id,notes,status`), takes the first id in each lead's notes, skips leads with status `duplicate` and leads without an id, and sends `POST /sell/linkedin/identities` with 100 ids per request. It prints totals only (leads read, with an id, skipped, created, unchanged, conflict, invalid, not found), never a provider id. An identity is never overwritten: a lead that already has another provider id is a conflict. It is a bulk change: it asks first, and without a terminal it refuses unless `--yes`. `--dry-run` asks nothing and writes nothing. Running it again is safe: rows already created answer `unchanged`.

### sell - Engagement Autopilot (3.12.0)

```bash
lgp sell autopilot runs list [--scope company]           # your runs (or the company's): id, name, client, mode, state, leads, active, started
lgp sell autopilot runs get <runId> [--tz Europe/Paris]  # summary, status bar (LinkedIn, emails, credits today, next action), Your actions count, next agenda items
lgp sell autopilot leads list <runId> [--filter turn] [--page 2] [--tz Europe/Paris]   # 50 leads a page: lead id, lead, company, next step and date, state
lgp sell autopilot actions [--tz Europe/Paris]           # what waits for you across your runs: lead, action, why, due, run
lgp sell autopilot runs pause <runId>                    # cancels the run's queued sends; replies are still recorded
lgp sell autopilot runs resume <runId>
lgp sell autopilot leads pause <runId> <leadId>          # one lead (the lead id of `leads list`)
lgp sell autopilot leads resume <runId> <leadId>
```

All free; nothing sends. In Sell > Engagement autopilot an Epsimo AI assistant works the leads of one client through a playbook (profile visit, LinkedIn invitation and message, emails, call) from the person's own LinkedIn account and mailbox, and hands a lead back when it replies or needs a decision. These commands read the runs, their sheet and Your actions, and pause or resume one run or one lead. The answers hold no message text and no email address, phone number or profile link; `hasDraft` says that a draft waits. Read what was sent or received with `lgp sell engagement timeline <leadId>`.

A key acts as its creator: a run they cannot see answers 404 `RUN_NOT_FOUND`. `--scope company` lists every run of the company they can see. The LinkedIn counters of `runs get` show only on their own runs. Pause and resume need a read & write key; only the member who started the run or an owner or admin may use them (403 `NOT_RUN_OWNER`), and viewers never (403 `VIEWER_READ_ONLY`). An ended run answers 409 `RUN_DONE`; resuming while Pause all is on answers 409 `AUTOPILOT_PAUSED_ALL`; a lead that is not active cannot be paused (409 `LEAD_NOT_ACTIVE`) and a stopped one cannot be resumed (409 `LEAD_STOPPED`). Pausing something already paused, or resuming something running, comes back `Not changed`. `--tz` takes an IANA time zone (default UTC) for the days and times. `--format json` prints the server's answer unchanged.

Web only: starting a run (simulation or live) and its preview and estimate, the settings of Playbook and autonomy (Turn on autopilot, pacing, caps, automatic reply intents, booking link, daily credit cap), Pause all and Resume all, the playbook builder and the company default playbook, step assistants and their prompts (Epsimo AI Autopilot instructions, task prompts, Improve with Epsimo AI), Test on one lead, Your actions' Approve, Mark as done and Skip, the lead panel with its message texts, Change date, removing a lead from a run, and the mailbox for the Engagement autopilot.

### shares — Shared Links

```bash
lgp shares list -c <client> -l 20
lgp shares get <id>
lgp shares create -c <client-id> --days 30 --allow-edit
lgp shares extend <id> --days 15
lgp shares set-expiry <id> --date 2026-12-31
lgp shares revoke <id>
lgp shares reactivate <id> --days 30
```

### webhooks — Inbound Events

```bash
lgp webhooks list --platform woodpecker   # metadata only; --include-data for payloads
lgp webhooks list --match-status unmatched
lgp webhooks list --webhook-id <id>       # one inbound webhook, read through its index (3.6.0)
lgp webhooks list --processing-status failed --from 2026-01-01 --to 2026-01-31 -t <nextToken>
lgp webhooks get <id>                     # full event, including the raw payload
lgp webhooks reprocess <id>
```

### maintenance — Bugs & Enhancements

```bash
lgp maintenance bugs list
lgp maintenance bugs report --desc "Description" --email dev@example.com
lgp maintenance enhancements list
lgp maintenance enhancements request --desc "Feature idea" --email dev@example.com
```

### pipeline - Analytics

Not available through the API key: `lgp pipeline` exits 1. Use the LeadGenius web app.

### account-analysis — Account Intelligence

```bash
lgp account-analysis list -c <client>
lgp account-analysis analyze -c <client> --company "Acme"
lgp account-analysis export -c <client> --format csv --output report.csv
# lgp account-analysis cache-clear: not available (no API route), exits 1
```

### admin — System Administration

```bash
lgp admin backup tables          # list DynamoDB tables
lgp admin backup create --table <name>
lgp admin backup create --all
lgp admin backup list
lgp admin backup describe --arn <arn>
lgp admin backup delete --arn <arn>
lgp admin backup restore --arn <arn> --target-table <name>
lgp admin pitr status
lgp admin pitr enable --table <name>
lgp admin pitr disable --table <name>
lgp admin org-tree --company <id>   # add the global --format json for raw JSON
lgp admin companies list
lgp admin companies show --id <id>
lgp admin users list --search "term"
lgp admin views
lgp admin clients
```

### config — Session Management

```bash
lgp config show                  # view saved session (secrets masked) and the API key source
lgp config set api-key           # save a secret (hidden prompt or stdin)
lgp config set url https://app.leadgenius.app
lgp config get api-key           # masked; add --reveal to print it
lgp config reset                 # clear all saved data
```

## Interactive TUI

Launch with no arguments:

```bash
lgp
```

```
🚀 LeadGenius — Interactive Mode

✓ Connected as e42814d8-... (company: company-...)

? Main Menu
❯ 🔑 Auth — Test connection
  👥 Leads — Manage leads
  ⚡ Tasks — Background jobs
  🚀 FSD — Pipeline campaigns
  🏢 Companies — Territory intel
  ...
  🔧 Config — Session & credentials
  ✕ Exit
```

Features:
- Arrow keys to navigate, Enter to select
- Client picker dropdown (no need to type IDs)
- Epsimo AI sign-in via Cognito
- Most commands available through menus

## CSV Import

Import leads from CSV files with automatic header mapping:

```csv
firstName,lastName,email,companyName,title
Jane,Doe,jane@acme.com,Acme Corp,VP Sales
John,Smith,john@example.com,Example Inc,CTO
```

```bash
lgp leads import --file leads.csv
# Prompts for client selection, then imports
```

Supports `,` and `;` delimiters, quoted fields, and any [EnrichLead field](skills/leadgenius-cli/references/api_endpoints.md) as a column header.

## Chrome Extension

The `dist/extension/` folder contains a Manifest V3 Chrome Extension with:

- **Google OAuth sign-in** via Cognito hosted UI
- **Email/password sign-in**
- **API connection test**
- **Quick link** to app.leadgenius.app

### Setup

1. Go to `chrome://extensions` → Enable Developer Mode → Load Unpacked
2. Select the `dist/extension/` folder
3. Add the extension's redirect URI, `https://<extension-id>.chromiumapp.org/` (what `chrome.identity.getRedirectURL()` returns), to the allowed callback URLs of the Cognito app client

## Cross-Platform Binaries

Build standalone binaries (no Node.js required):

```bash
npm run package
```

Outputs to `dist/bin/`:
- `lgp-macos-arm64` (Apple Silicon)
- `lgp-macos-x64` (Intel Mac)
- `lgp-win-x64.exe` (Windows)
- `lgp-linux-x64` (Linux / ChromeOS)

## Development

```bash
git clone https://github.com/epsimoai/leadgenius-cli.git
cd leadgenius-cli
npm install

# Run from source
npx tsx src/cli/index.ts --help

# Build
npm run build          # TypeScript + extension
npm run build:binary   # standalone binaries

# Type check
npx tsc --noEmit

# Tests (builds first): mock-server tests and the contract sync test
npm test
```

`contract/automation-contract.json` is a copy of the route contract that the LeadGenius repo generates from `src/lib/automation/contract.ts`. `test/contract.test.mjs` fails when a contract command (with `cliSince` at most the package version) is missing from `lgp`, or when an `lgp` command calls an `/api/automation` method and path that the contract does not list. Refresh the copy after a server change:

```bash
npm run sync-contract -- ../path/to/leadgenius-repo   # or the path of an automation-contract.json
```

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `LGP_API_KEY` | API key (lgp_ prefix) | — |
| `LGP_URL` | API base URL | `https://app.leadgenius.app` |
| `LGP_ADMIN_KEY` | Admin key for `admin` and `cognito` commands; optional for `users provision` | — |
| `LGP_EPSIMO_TOKEN` | Epsimo AI token (usually saved by `lgp epsimo activate`) | — |

## MCP server

AI assistants can use LeadGenius through its MCP server, with the same API key as `lgp`. Each MCP tool calls the matching `/api/automation` route, so it has the same key permission, company scope, credit checks and error codes.

1. Create an API key in Settings > API keys (https://app.leadgenius.app/settings-api-keys). Read only is enough for look-ups; read & write can also start runs, which use your company owner's Epsimo AI credits.
2. Server URL: `https://app.leadgenius.app/api/mcp` (Streamable HTTP, stateless).
3. Send the key in the `X-API-Key` header (or `Authorization: Bearer`). Never put it in the URL: the server refuses `?apiKey=`.

For clients that support HTTP servers with custom headers, with the key in the `LGP_API_KEY` environment variable:

```json
{
  "mcpServers": {
    "leadgenius": {
      "type": "http",
      "url": "https://app.leadgenius.app/api/mcp",
      "headers": { "X-API-Key": "${LGP_API_KEY}" }
    }
  }
}
```

Clients without header support can use `mcp-remote`:

```bash
npx -y mcp-remote https://app.leadgenius.app/api/mcp --header "X-API-Key:${LGP_API_KEY}"
```

The tool list and error codes are in the MCP guide of the LeadGenius API docs (`docs/MCP_ENDPOINT_GUIDE.md`).

## Web-app only features

These LeadGenius features have no API-key routes, so `lgp` cannot reach them. Use the web app at https://app.leadgenius.app:

- Territory Workbench pipeline schedules (run `lgp companies run-pipeline` on your own schedule instead)
- Enrichment Copilot, the Workbench agent chat and the Prompt Coach chat
- Saving and testing provider keys (connections); `lgp enrichment-services credentials` lists their metadata
- Setting up the Sell > Campaigns campaign assistant; `lgp sell campaigns assistant` reads its status
- Setting up the CRM assistant (CRM token, assistant, connection test) and listing a project's assistants; `lgp sell crm-sync context` and `lgp company-workbench crm lead-settings get` read the saved target
- Sell > Responses sources: creating an inbound endpoint, its URL secret, the v1/v2 switch and the signing secret; `lgp sell signals sources` lists the endpoints without secrets
- The Undo of an opt-out and of a logged action, the Signal radar weights and thresholds, and Try again on a failed Epsimo AI classification batch (`lgp sell responses classify-status` shows the failure)
- Opening a mailbox, LinkedIn or WhatsApp from the Engagement workbench, and Chat with lead (Epsimo AI Engagement). LeadGenius sends no email itself: record what you sent elsewhere with `lgp sell engagement log`
- Sending on LinkedIn through Unipile or gtm-api: planning and queueing invitations and messages (single, bulk, Reply on LinkedIn), choosing or switching the provider, connecting and setting up LinkedIn (Unipile hosted auth, the gtm-api key and account binding), pausing or resuming sending, and Load LinkedIn history. `lgp sell linkedin status` and `lgp sell linkedin queue list` read your own status and queue, and `lgp sell linkedin queue cancel` cancels one of your queued actions. Choosing the Unipile account Sell uses is also web only; `lgp sell linkedin accounts` lists the accounts under your own key
- Market Intelligence: sessions, the market ICP agent, sizing, scenarios, drawing and handing off territories, and the ICP card. `lgp territories list` reads the handed-off territories; a saved ICP card is an ICP (`lgp tables list ICP`)
- Find leads with Epsimo AI: the chat tab, "Find 25 more", Stop and the sourcing assistant setup. `lgp leads agent-search` starts a search from an ICP and reads it
- Engagement autopilot: starting a run, the settings of Playbook and autonomy, Pause all and Resume all, playbooks, step assistants and their prompts, Test on one lead, Your actions' Approve, Mark as done and Skip, Change date, removing a lead from a run, and the mailbox. `lgp sell autopilot` reads the runs, their leads and Your actions, and pauses or resumes one run or one lead

The Workbench, the Company Workbench and prompt versions are available from lgp 3.2.0 (`lgp workbench`, `lgp company-workbench`, `lgp prompts`). Source-lead copy, enrichment catalog and provider services, client-wide enrichment, prompt tests and the territory pipeline are available from lgp 3.3.0. CRM sync (Sell, Workbench runs, Company Workbench) and the CRM sync settings are available from lgp 3.4.0, and their free retry, chosen-leads and company estimates from lgp 3.5.0. Sell Responses, Signal radar, the opt-out list and the Engagement workbench are available from lgp 3.6.0, the Sell LinkedIn status, queue and cancel from lgp 3.7.0 (with the provider, Unipile or gtm-api, and gtm-api's daily budget from lgp 3.8.0), and the Responses Epsimo AI price, classification and suggested replies from lgp 3.9.0. The Unipile accounts list and the LinkedIn identities import are available from lgp 3.11.0, and the Engagement autopilot runs, leads, Your actions and pause and resume from lgp 3.12.0. The Responses Epsimo AI analysis settings, instructions, free test, usage and the apply, dismiss and undo of its actions are available from lgp 3.13.0, and Find leads with Epsimo AI from an ICP and the market territories from lgp 3.14.0. From lgp 3.15.0, `lgp leads import` sends large lists in batches and resends the rows the server did not process.

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## License

MIT. See [LICENSE](LICENSE).
