# Troubleshooting

- **`Connection "x" not found`** — CLI prints valid connections to stderr; use one from `list`.
- **`Connection "x" has type ...`** — run `config --ui` to set `type` to `mysql` or `postgresql`.
- **`schemas` is not available for mysql** — `schemas` is PostgreSQL-only; MySQL uses `databases`.
- **`Cannot tell which database "t" is in`** — qualify as `db.t`, pass `--database <db>`, or set a default in `config --ui`.
- **`Table "..." not found or has no columns` / `42P01` / `ER_NO_SUCH_TABLE`** — check the suggested matching tables in stderr or run `find-table <conn> "%pat%"`.
- **`Unknown column` / `42703`** — check the suggested columns in stderr or run `columns <conn> <table>` / `search-columns <conn> "%pat%"`.
- **`FATAL: database "x" does not exist` (`3D000`)** — run `databases <conn>` and pass `--database <db>`, or update the default via `config --ui`.
- **`Refusing write statement without --user-confirmed`** — show the SQL to the user, obtain explicit confirmation, then re-run with `--user-confirmed`.
- **`syntax error at or near "<pid>"` on PostgreSQL `$$`** — single-quote the SQL or pass it via `--file` / `-`.
- **Self-signed PostgreSQL TLS error** — set `"ssl": { "rejectUnauthorized": false }` (or `"ssl": false` for trusted private networks) on that connection.
