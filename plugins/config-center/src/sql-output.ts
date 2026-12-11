/**
 * Shared presentation layer for the SQL CLI plugins (`mysql`, `postgresql`).
 *
 * Both plugins run a statement and then render the result set the same way:
 * the same four formatters, the same truncation rule, the same summary line.
 * Keeping that here means the two CLIs cannot drift in how they display a
 * result, and a formatting fix lands once.
 *
 * Dialect specifics stay in each plugin: how a connection is created, which
 * catalog queries back `columns`/`databases`/`find-table`, and what a
 * non-row result looks like.
 */

export const DEFAULT_ROW_LIMIT = 20;
export const DEFAULT_COL_WIDTH = 40;

export type RowFormat = 'table' | 'json' | 'csv' | 'compact';

export function truncate(value: unknown, maxLen: number): string {
  const s = value == null ? 'NULL' : String(value);
  if (s.length <= maxLen) return s;
  return s.slice(0, maxLen - 3) + '...';
}

export function formatCompact(rows: Record<string, unknown>[], colWidth: number): string {
  if (!rows || rows.length === 0) return '(empty)';
  const headers = Object.keys(rows[0]);
  const lines = [headers.join('\t')];
  for (const row of rows) {
    lines.push(headers.map((h) => truncate(row[h], colWidth)).join('\t'));
  }
  return lines.join('\n');
}

export function formatCSV(rows: Record<string, unknown>[], colWidth: number): string {
  if (!rows || rows.length === 0) return '(empty result set)';
  const headers = Object.keys(rows[0]);
  const escape = (v: unknown): string => {
    const s = truncate(v, colWidth);
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escape(row[h])).join(','));
  }
  return lines.join('\n');
}

export function formatTable(rows: Record<string, unknown>[], colWidth: number): string {
  if (!rows || rows.length === 0) return '(empty result set)';
  const headers = Object.keys(rows[0]);
  const cells = rows.map((r) => headers.map((h) => truncate(r[h], colWidth)));
  const widths = headers.map((h, i) =>
    Math.min(colWidth, Math.max(h.length, ...cells.map((c) => c[i].length)))
  );
  const sep = '+' + widths.map((w) => '-'.repeat(w + 2)).join('+') + '+';
  const fmt = (vals: string[]): string =>
    '|' + vals.map((v, i) => ' ' + v.padEnd(widths[i]) + ' ').join('|') + '|';

  return [sep, fmt(headers), sep, ...cells.map((c) => fmt(c)), sep].join('\n');
}

/** The option shape every `query` command declares. */
export interface RawQueryOptions {
  format: string;
  params?: string;
  limit: string;
  colWidth: string;
}

export interface QueryOptions {
  format: RowFormat;
  params: unknown[];
  rowLimit: number;
  colWidth: number;
}

/**
 * Parse and validate the options the `query` command shares across both
 * plugins. Invalid input exits with the message the caller prints; there is no
 * partial-parse fallback.
 */
function defaultSqlError(msg: string): never {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

export function resolveQueryOptions(
  opts: RawQueryOptions,
  onError: (msg: string, code: string) => never = defaultSqlError,
): QueryOptions {
  let params: unknown[] = [];
  if (opts.params) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(opts.params);
    } catch (e) {
      return onError(`Invalid --params JSON: ${(e as Error).message}`, 'INVALID_PARAMS');
    }
    if (!Array.isArray(parsed)) {
      return onError('Invalid --params value: expected a JSON array (e.g. ["a", 1]).', 'INVALID_PARAMS');
    }
    params = parsed;
  }

  const rowLimit = parseInt(opts.limit, 10);
  if (isNaN(rowLimit) || rowLimit < 0 || String(rowLimit) !== String(opts.limit).trim()) {
    return onError('Invalid --limit value. Must be a non-negative integer.', 'INVALID_LIMIT');
  }

  const colWidth = parseInt(opts.colWidth, 10);
  if (isNaN(colWidth) || colWidth <= 0 || String(colWidth) !== String(opts.colWidth).trim()) {
    return onError('Invalid --col-width value. Must be a positive integer.', 'INVALID_COL_WIDTH');
  }

  return { format: opts.format as RowFormat, params, rowLimit, colWidth };
}

/**
 * Print a result set in the requested format, followed by the row-count line.
 * Callers handle the non-row case (DDL/DML) themselves, because what a driver
 * reports for it is dialect-specific.
 */
export function renderRows(
  rows: Record<string, unknown>[],
  options: Pick<QueryOptions, 'format' | 'rowLimit' | 'colWidth'>
): void {
  const { format, rowLimit, colWidth } = options;
  const totalRows = rows.length;
  const truncated = rowLimit > 0 && totalRows > rowLimit;
  const displayRows = truncated ? rows.slice(0, rowLimit) : rows;

  if (format === 'json') {
    console.log(JSON.stringify({ rows: displayRows, totalRows, truncated }));
    return;
  }

  if (totalRows === 0) {
    console.log(format === 'compact' ? '(empty)' : '(empty result set)');
    return;
  }

  switch (format) {
    case 'compact':
      console.log(formatCompact(displayRows, colWidth));
      break;
    case 'csv':
      console.log(formatCSV(displayRows, colWidth));
      break;
    case 'table':
    default:
      console.log(formatTable(displayRows, colWidth));
      break;
  }

  if (truncated) {
    console.log(`(${rowLimit} of ${totalRows} rows shown, use --limit=0 for all)`);
  } else {
    console.log(`(${totalRows} rows)`);
  }
}

// Write-protection guard: refuse data-modifying SQL unless the user has
// explicitly confirmed and the caller passed --user-confirmed.
export const WRITE_STATEMENT_PATTERN =
  /^\s*(?:(?:--[^\r\n]*(?:\r?\n|$)|\/\*[\s\S]*?\*\/)\s*)*(?:(?:INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|RENAME|REPLACE|MERGE|CALL|GRANT|REVOKE)\b|WITH\b[\s\S]*\b(?:INSERT|UPDATE|DELETE|MERGE)\b)/i;

function stripSqlLiteralsAndComments(sql: string): string {
  // Preserve leading comments via WRITE_STATEMENT_PATTERN behavior only when not inside quotes;
  // stripping single-quoted literals prevents false positives like WHERE action = 'delete'.
  return sql.replace(/'(?:''|\\.|[^'\\])*'/g, "''");
}

export function assertWriteAllowed(
  sql: string,
  userConfirmed: boolean,
  onError: (msg: string, code: string) => never = defaultSqlError,
): void {
  if (userConfirmed || !WRITE_STATEMENT_PATTERN.test(stripSqlLiteralsAndComments(sql))) {
    return;
  }
  onError(
    'Refusing write statement without --user-confirmed. ' +
      'Show the exact SQL to the user, get explicit confirmation, then re-run with --user-confirmed.',
    'WRITE_REFUSED',
  );
}
