---
name: database
description: >-
  Execute SQL and inspect schemas across MySQL and PostgreSQL through one CLI.
  Use when querying databases, listing tables or columns, tracing foreign keys,
  profiling tables, comparing environments, or running user-confirmed writes.
---

# Database

Run SQL and schema discovery against MySQL and PostgreSQL via:

```bash
node "${CLAUDE_PLUGIN_ROOT}/dist/database.mjs" <command> ...
```

## Golden Path

1. **Select connection** — run `list` (add `--json` for structured output). Ask the user which connection to use only if multiple exist and the target is ambiguous; once chosen, run read-only queries directly.
2. **Locate tables or metrics** (when unknown) — `find-table <conn> "%pat%"`, `search-columns <conn> "%pat%" [--database <db>]`, `databases <conn>`, or `schemas <conn>` (PostgreSQL).
3. **Inspect schema first** — run `inspect-table <conn> <table>` (columns, foreign keys, row estimate, and date ranges in one call) or `columns <conn> [namespace] <table>`. Never guess column names or use `SELECT *`.
4. **Query** — `query <conn> "<sql>"` (accepts inline SQL, `--file <path>`, or `-` for stdin).
   - Aggregate server-side (`COUNT`, `SUM`, `GROUP BY`) and filter with `WHERE`.
   - Flags: `--database <db>`, `--params '<json>'`, `--limit <n>` (default 20, `0` = all), `--format compact|csv|table|json` (default `compact`), `--json` (available on `query` and all discovery/status commands).

```bash
DB="${CLAUDE_PLUGIN_ROOT}/dist/database.mjs"
node "$DB" list
node "$DB" inspect-table app orders
node "$DB" query app "SELECT status, COUNT(*) AS n FROM orders GROUP BY status"
```

## Engine & Namespace Rules

| | MySQL | PostgreSQL |
|---|---|---|
| Table namespace | `database` (`db.table`) | `schema` (`schema.table`, default `public`) |
| Server visibility | One connection sees all databases | One connection sees one database (default `postgres`) |
| Discovery parity | `databases`, `find-table`, `columns`, `search-columns`, `relationships`, `profile`, `inspect-table` | Same + `schemas` |
| Parameter syntax | `?` | `$1, $2` |

- Pass `--database <db>` to retarget a command without editing config; never create duplicate connections for the same host.
- On PostgreSQL, cross-database SQL is unsupported in one query; switch databases with `--database <db>`.
- Single-quote PostgreSQL `$$` blocks in bash, or pass SQL via `--file` / `-`.

## Credentials, Config UI & Write Guard

- **Never read `~/.cache/agent-plugins/database/config.json` directly** — use `config` (masked), `list`, `test`, or `copy-connection <src> <dst> --database <db>`.
- **Open `config --ui` yourself** in the background when setup or credential changes are required.
- **Write/DDL guard** — `INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `TRUNCATE`, `CREATE`, `RENAME` are refused without `--user-confirmed`. Show the exact SQL, get explicit user approval, then re-run with `--user-confirmed`.

## References

- [query-examples.md](references/query-examples.md) — SQL, parameterized, `--file`/stdin, and cross-environment examples
- [config-schema.md](references/config-schema.md) — Connection fields, SSL behavior, and legacy config adoption
- [troubleshooting.md](references/troubleshooting.md) — Common errors and recovery commands
