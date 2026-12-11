# Database

Query and inspect MySQL and PostgreSQL through one CLI. Each stored connection carries its `type` (`mysql` or `postgresql`), and `database` is optional so one server connection can target any database per command.

## Setup

Open the browser configuration form to add or edit connections:

```bash
node plugins/database/dist/database.mjs config --ui
```

Credentials are stored in `~/.cache/agent-plugins/database/config.json` (0600). Agent-facing config reads are masked, and upstream error messages are scrubbed of stored passwords.

## Usage

```bash
DB="node plugins/database/dist/database.mjs"

# Connections
$DB list [--json]
$DB test [name] [--database <db>] [--json]
$DB copy-connection <source> <target> --database <db>

# Discovery & inspection (both MySQL and PostgreSQL)
$DB databases <conn> [--json]
$DB schemas <conn> [--json]                  # PostgreSQL only
$DB find-table <conn> <table|%pat%> [--database <db>] [--json]
$DB search-columns <conn> <%pat%> [--database <db>] [--json]
$DB columns <conn> [namespace] <table> [--database <db>] [--json]
$DB relationships <conn> <table> [--database <db>] [--json]
$DB profile <conn> <table> [--database <db>] [--json]
$DB inspect-table <conn> <table> [--database <db>] [--json]

# Queries (default output: compact tab-delimited, limit 20)
$DB query <conn> "SELECT id, status FROM orders"
$DB query <conn> --file query.sql --format=table
cat query.sql | $DB query <conn> - --json
$DB --user-confirmed query <conn> "UPDATE orders SET status = ? WHERE id = ?" --params='["done",1]'
```

## Features

- Single config for MySQL and PostgreSQL connections
- Optional `database` per connection, overrideable per command with `--database`
- Coarse-grained `inspect-table` combining columns, foreign keys, row estimates, and date ranges on both engines
- Ultra-compact plain-text output by default, with `--json` across query and discovery/status commands
- SQL input via inline argument, `--file <path>`, or `-` (stdin)
- Actionable error context (nearby tables/columns on errors) with automatic secret scrubbing
- Write-operation guard requiring explicit `--user-confirmed`

## Layout

```
plugins/database/
├── plugin.config.ts
├── src/
│   ├── database.ts        CLI entrypoint and command wiring
│   ├── helpers.ts         table suggestions, error context, inspect-table aggregation
│   ├── config-ui.ts       browser config form definition
│   ├── legacy-config.ts   one-time adoption of former mysql/postgresql configs
│   └── drivers/           engine seam + mysql and postgresql drivers
├── skills/database/       SKILL.md and references
└── dist/database.mjs      shipped CLI bundle
```
