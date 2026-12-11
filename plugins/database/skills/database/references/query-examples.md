# Query Examples

All examples assume `DB="${CLAUDE_PLUGIN_ROOT}/dist/database.mjs"`.

## Inspect Before Querying

```bash
# Columns, FKs, row estimate, and date ranges in one call
node "$DB" inspect-table app orders
node "$DB" inspect-table analytics public.orders --json

# Columns only (MySQL or PostgreSQL)
node "$DB" columns app orders
node "$DB" columns analytics public.orders
```

## SELECT & Parameterized Queries

```bash
# Default compact (tab-delimited) output, default limit 20
node "$DB" query app "SELECT id, status FROM orders WHERE user_id = ?" --params='[42]'

# PostgreSQL numbered placeholders and pure JSON output
node "$DB" query analytics "SELECT id, status FROM public.orders WHERE status = \$1" --params='["paid"]' --json

# Multi-line SQL from a file or stdin
node "$DB" query analytics --file report.sql --limit=0 --format=csv
cat report.sql | node "$DB" query analytics - --json
```

## Server-Only & Cross-Namespace Queries

```bash
node "$DB" databases server
node "$DB" find-table server "%order%"
node "$DB" search-columns server "%total%" --database billing
node "$DB" query server "SELECT COUNT(*) AS n FROM billing.invoices" --database billing
```

## User-Confirmed Writes

```bash
node "$DB" --user-confirmed query app "UPDATE orders SET status = ? WHERE id = ?" --params='["shipped",101]'
```

## Comparing Two Environments

```bash
node "$DB" query staging "SELECT COUNT(*) AS n FROM users" --json
node "$DB" query production "SELECT COUNT(*) AS n FROM users" --json
```
