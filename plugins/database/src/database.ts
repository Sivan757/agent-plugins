#!/usr/bin/env node

/**
 * database.ts — query executor for MySQL and PostgreSQL.
 *
 * Connections live in ~/.cache/agent-plugins/database/config.json.
 * Default output is ultra-compact plain text; pass --json for pure JSON.
 */

import { readFile } from 'node:fs/promises';
import { Command, CommanderError } from 'commander';

import {
  DEFAULT_COL_WIDTH,
  DEFAULT_ROW_LIMIT,
  PluginError,
  assertWriteAllowed,
  loadConfig as readStoredConfig,
  openConfigUI,
  redactCachePath,
  renderRows,
  resolveQueryOptions,
  saveConfig,
  scrubSecrets,
  summarizeConfig,
} from '@agent-plugins/config-center';

import { CONFIG_UI as DATABASE_CONFIG_UI } from './config-ui.js';
import { adoptLegacyConnections } from './legacy-config.js';
import {
  driverForType,
  enginesWith,
  knownTypes,
  type Driver,
  type DriverType,
} from './drivers/index.js';
import {
  asEngineError,
  effectiveDatabase,
  type Capability,
  type ConnectionConfig,
  type DatabaseConfig,
  type Session,
} from './drivers/types.js';
import {
  extraContextForError,
  fetchColumnsOrDiagnose,
  formatErrorOutput,
  inspectTableData,
} from './helpers.js';

const PLUGIN = 'database';
const REASON_NEEDS_CONFIG = DATABASE_CONFIG_UI.reason ?? '';
const VALID_FORMATS = new Set(['compact', 'csv', 'table', 'json']);

class ExitCodeError extends Error {
  constructor(public readonly exitCode: number = 1) {
    super();
  }
}

class CliError extends Error {
  constructor(
    message: string,
    public readonly code: string = 'ERROR',
    public readonly details?: { extraLines?: string[]; hints?: string[] },
  ) {
    super(message);
  }
}

function die(msg: string, code = 'ERROR', details?: { extraLines?: string[]; hints?: string[] }): never {
  throw new CliError(msg, code, details);
}

// ── Configuration ────────────────────────────────────────────────────────────

/** The browser form writes numbers as strings, and an empty field as ''. */
function toPort(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/** An empty database field means "describe this server", not "database named ''". */
function toDatabase(value: unknown): string | undefined {
  const text = String(value ?? '').trim();
  return text === '' ? undefined : text;
}

interface Resolved {
  name: string;
  driver: Driver;
  connection: ConnectionConfig;
}

function resolveConnection(name: string, raw: Record<string, unknown>): Resolved {
  const driver = driverForType(raw['type']);
  if (!driver) {
    const actual = raw['type'] === undefined ? 'missing' : JSON.stringify(raw['type']);
    const msg = `Connection "${name}" has type ${actual}; expected one of: ${knownTypes().join(', ')}.`;
    const hint = 'Fix it with: database config --ui';
    die(msg, 'CONFIG_INVALID', { extraLines: [`Error: ${msg}`, hint], hints: [hint] });
  }

  const port = toPort(raw['port']);
  const database = toDatabase(raw['database']);
  return {
    name,
    driver,
    connection: {
      type: driver.type,
      host: String(raw['host'] ?? ''),
      ...(port === undefined ? {} : { port }),
      user: String(raw['user'] ?? ''),
      password: String(raw['password'] ?? ''),
      ...(database === undefined ? {} : { database }),
      ...(raw['ssl'] === undefined ? {} : { ssl: raw['ssl'] as boolean | Record<string, unknown> }),
    },
  };
}

function reachableDatabase(resolved: Resolved): string | undefined {
  return effectiveDatabase(resolved.driver, resolved.connection);
}

function reportAdoption(report: {
  sources: string[];
  adopted: number;
  renamed: Array<{ from: string; to: string; type: DriverType }>;
}): void {
  console.log(
    `Adopted ${report.adopted} connection(s) from the former ${report.sources.join(' and ')} plugin config.`,
  );
  for (const rename of report.renamed) {
    console.log(`  "${rename.from}" (${rename.type}) is now "${rename.to}" — the name was already taken.`);
  }
}

function validateConfigShape(config: DatabaseConfig): void {
  if (
    config.connections !== undefined &&
    (typeof config.connections !== 'object' || config.connections === null || Array.isArray(config.connections))
  ) {
    die(
      'Invalid database config: "connections" must be an object keyed by connection name.',
      'CONFIG_INVALID',
      { hints: ['Fix it with: database config --ui'] },
    );
  }
}

async function loadConfig(quiet = false): Promise<DatabaseConfig> {
  const stored = await readStoredConfig<DatabaseConfig>(PLUGIN);
  if (stored) {
    validateConfigShape(stored);
    return stored;
  }

  const adoption = await adoptLegacyConnections();
  if (adoption) {
    if (!quiet) reportAdoption(adoption);
    const adopted = (await readStoredConfig<DatabaseConfig>(PLUGIN)) ?? { connections: {} };
    validateConfigShape(adopted);
    return adopted;
  }

  die(
    'No database connections configured yet.',
    'CONFIG_MISSING',
    { hints: ['Run in background: node "${CLAUDE_PLUGIN_ROOT}/dist/database.mjs" config --ui'] },
  );
}

async function resolveByName(name: string, quiet = false): Promise<Resolved> {
  const config = await loadConfig(quiet);
  const raw = (config.connections ?? {})[name];
  if (!raw) {
    const listLines: string[] = [];
    printConnectionList(config, (line) => listLines.push(line), true);
    const msg = `Connection "${name}" not found.`;
    die(msg, 'CONNECTION_NOT_FOUND', {
      extraLines: [`Error: ${msg}`, ...listLines],
      hints: listLines,
    });
  }
  return resolveConnection(name, raw as unknown as Record<string, unknown>);
}

function formatConnectionRows(config: DatabaseConfig): Array<{
  name: string;
  type: string;
  host: string;
  port: number | string;
  database: string | null;
}> {
  return Object.entries(config.connections ?? {}).map(([name, value]) => {
    const raw = value as unknown as Record<string, unknown>;
    const driver = driverForType(raw['type']);
    const port = toPort(raw['port']) ?? driver?.defaultPort ?? '?';
    const database = toDatabase(raw['database']) ?? null;
    return {
      name,
      type: driver ? driver.type : `unknown:${String(raw['type'])}`,
      host: String(raw['host'] ?? ''),
      port,
      database,
    };
  });
}

function printConnectionList(
  config: DatabaseConfig,
  write: (line: string) => void,
  withHeader = false,
): void {
  const rows = formatConnectionRows(config);
  if (rows.length === 0) {
    write('No connections defined.');
    return;
  }
  if (withHeader) write('Available connections:');
  for (const row of rows) {
    const db = row.database ?? '(no default database)';
    write(`  ${row.name} [${row.type}] → ${db} (${row.host}:${row.port})`);
  }
}

// ── Capability gating & session lifecycle ────────────────────────────────────

function requireCapability(driver: Driver, command: string, capability: Capability): void {
  if (driver.capabilities.has(capability)) return;
  const supported = enginesWith(capability);
  const msg = `\`${command}\` is not available for ${driver.type} connections.`;
  const hints = [`This connection is ${driver.type} (${driver.label}).`];
  if (supported.length > 0) hints.push(`Engines that support it: ${supported.join(', ')}.`);
  die(msg, 'UNSUPPORTED_CAPABILITY', { extraLines: [`Error: ${msg}`, ...hints], hints });
}

function applyDatabaseOverride(resolved: Resolved, database?: string): Resolved {
  const target = toDatabase(database);
  if (!target) return resolved;
  return { ...resolved, connection: { ...resolved.connection, database: target } };
}

async function withConnection<T>(
  resolved: Resolved,
  context: { sql?: string },
  fn: (session: Session) => Promise<T>,
): Promise<T> {
  let session: Session | undefined;
  try {
    session = await resolved.driver.open(resolved.connection);
    return await fn(session);
  } catch (err) {
    const extra = await extraContextForError(resolved.driver, session, err, context.sql);
    const lines = formatErrorOutput(
      resolved.driver,
      err,
      { connection: resolved.name, sql: context.sql, password: resolved.connection.password },
      extra,
    );
    const engineCode = asEngineError(err).code || 'QUERY_ERROR';
    const msg = lines[0]?.replace(/^Error:\s*/, '') || 'Database operation failed.';
    return die(msg, engineCode, { extraLines: lines, hints: lines.slice(1) });
  } finally {
    if (session) await session.close();
  }
}

// ── SQL input & formatting helpers ───────────────────────────────────────────

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function resolveSqlInput(sqlArg: string | undefined, filePath: string | undefined): Promise<string> {
  if (filePath && sqlArg !== undefined) {
    die('Pass SQL as an argument, "-", or --file <path>, not both.');
  }
  let raw: string;
  if (filePath) {
    try {
      raw = await readFile(filePath, 'utf8');
    } catch (err) {
      die(`Cannot read SQL file "${filePath}": ${(err as Error).message}`);
    }
  } else if (sqlArg === '-') {
    raw = await readStdin();
  } else if (sqlArg !== undefined) {
    raw = sqlArg;
  } else {
    die('Missing SQL statement. Pass "<sql>", "-", or --file <path>.');
  }
  if (!raw.trim()) {
    die('SQL statement is empty.');
  }
  return raw;
}

function formatRowEstimate(estimatedRows: number | null): string {
  return estimatedRows == null ? '? rows' : `~${estimatedRows.toLocaleString()} rows`;
}

function stripMidnight(value: unknown): string {
  return String(value).replace(/ 00:00:00$/, '');
}

// ── Main ─────────────────────────────────────────────────────────────────────

const program = new Command();

program
  .name('database')
  .description('Query executor for MySQL and PostgreSQL')
  .version('0.2.0')
  .option('--user-confirmed', 'Bypass the write-operation guard (after user approval)');

// query command
program
  .command('query')
  .description('Execute a statement against a named connection')
  .argument('<connection>', 'Connection name')
  .argument('[sql]', 'SQL statement to execute, or "-" to read from stdin')
  .option('--file <path>', 'Read SQL statement from a file')
  .option('--database <database>', 'Temporarily connect to this database without changing saved config')
  .option('--format <fmt>', 'Output format: compact|csv|table|json', 'compact')
  .option('--json', 'Output pure JSON (alias for --format json)')
  .option('--params <json>', 'Parameterized query values as JSON array')
  .option('--limit <n>', 'Max rows to display (0 = unlimited)', String(DEFAULT_ROW_LIMIT))
  .option('--col-width <n>', 'Max column display width', String(DEFAULT_COL_WIDTH))
  .action(
    async (
      connection: string,
      sqlArg: string | undefined,
      opts: {
        file?: string;
        database?: string;
        format: string;
        json?: boolean;
        params?: string;
        limit: string;
        colWidth: string;
      },
      command: Command,
    ) => {
      const formatName = opts.json ? 'json' : opts.format;
      if (!VALID_FORMATS.has(formatName)) {
        die(`Invalid --format "${formatName}". Expected one of: compact, csv, table, json.`, 'INVALID_FORMAT');
      }
      const { format, params, rowLimit, colWidth } = resolveQueryOptions(
        { ...opts, format: formatName },
        (msg, code) => die(msg, code),
      );
      const sql = await resolveSqlInput(sqlArg, opts.file);
      assertWriteAllowed(
        sql,
        Boolean(command.optsWithGlobals()['userConfirmed']),
        (msg, code) => die(msg, code),
      );

      const resolved = applyDatabaseOverride(await resolveByName(connection, formatName === 'json'), opts.database);

      await withConnection(resolved, { sql }, async (session) => {
        const result = await session.query(sql, params);
        if (result.kind === 'summary') {
          console.log(JSON.stringify(result.summary));
          return;
        }
        renderRows(result.rows, { format, rowLimit, colWidth });
      });
    },
  );

// config command: print the stored connections, or open the form to change them
program
  .command('config')
  .description('Show the configured connections (passwords masked)')
  .option('--ui', 'open the configuration form, pre-filled, instead of only printing')
  .action(async (options: { ui?: boolean }) => {
    let config = await readStoredConfig<DatabaseConfig>(PLUGIN);

    if (options.ui) {
      const result = await openConfigUI(PLUGIN, {
        ...DATABASE_CONFIG_UI,
        intent: config ? 'edit' : 'create',
        reason: REASON_NEEDS_CONFIG,
      });
      if (!result.opened) {
        console.error('Could not serve the configuration form; printing the stored configuration instead.');
      } else if (!result.saved) {
        console.error('No changes were saved.');
      }
      config = await readStoredConfig<DatabaseConfig>(PLUGIN);
    }

    if (!config) {
      die('No configuration yet. Run: database config --ui', 'CONFIG_MISSING');
    }
    for (const line of summarizeConfig(config, { spec: DATABASE_CONFIG_UI.spec })) console.log(line);
  });

// Hidden alias kept for backward compatibility and config-UI contract tests.
program
  .command('setup', { hidden: true })
  .description('Open the browser configuration form (alias for `config --ui`)')
  .action(async () => {
    const existing = await readStoredConfig<DatabaseConfig>(PLUGIN);
    const { saved } = await openConfigUI(PLUGIN, {
      ...DATABASE_CONFIG_UI,
      intent: existing ? 'edit' : 'create',
    });
    if (!saved) {
      die('Configuration was not saved.', 'CONFIG_NOT_SAVED');
    }
    console.log('Configuration saved.');
  });

// list command
program
  .command('list')
  .description('List available connections')
  .option('--json', 'Output JSON')
  .action(async (opts: { json?: boolean }) => {
    const config = await loadConfig(Boolean(opts.json));
    if (opts.json) {
      console.log(JSON.stringify({ connections: formatConnectionRows(config) }));
      return;
    }
    printConnectionList(config, console.log);
  });

// test command
program
  .command('test')
  .description('Test connection(s)')
  .argument('[name]', 'Connection name to test (omit to test all)')
  .option('--database <database>', 'Temporarily connect to this database without changing saved config')
  .option('--json', 'Output JSON')
  .action(async (name: string | undefined, opts: { database?: string; json?: boolean }) => {
    const config = await loadConfig(Boolean(opts.json));
    const entries = Object.entries(config.connections ?? {});
    if (entries.length === 0) {
      if (opts.json) console.log(JSON.stringify({ results: [] }));
      else console.log('No connections defined.');
      return;
    }

    const selected = name ? entries.filter(([entryName]) => entryName === name) : entries;
    if (name && selected.length === 0) {
      const listLines: string[] = [];
      printConnectionList(config, (line) => listLines.push(line), true);
      const msg = `Connection "${name}" not found.`;
      die(msg, 'CONNECTION_NOT_FOUND', { extraLines: [`Error: ${msg}`, ...listLines], hints: listLines });
    }

    const results: Array<{
      name: string;
      type: string;
      ok: boolean;
      database: string | null;
      error?: string;
    }> = [];

    for (const [entryName, raw] of selected) {
      const resolved = applyDatabaseOverride(
        resolveConnection(entryName, raw as unknown as Record<string, unknown>),
        opts.database,
      );
      const db = reachableDatabase(resolved) ?? null;
      let session: Session | undefined;
      try {
        session = await resolved.driver.open(resolved.connection);
        await session.query(resolved.driver.healthCheck());
        results.push({ name: entryName, type: resolved.driver.type, ok: true, database: db });
        if (!opts.json) {
          console.log(`${entryName} [${resolved.driver.type}] → OK (${db ?? 'no default database'})`);
        }
      } catch (err) {
        const msg = scrubSecrets(asEngineError(err).message, [resolved.connection.password]);
        results.push({ name: entryName, type: resolved.driver.type, ok: false, database: db, error: msg });
        if (!opts.json) {
          console.log(`${entryName} [${resolved.driver.type}] → FAILED: ${msg}`);
        }
      } finally {
        if (session) await session.close();
      }
    }

    if (opts.json) {
      console.log(JSON.stringify({ results }));
    }
    if (results.some((r) => !r.ok)) {
      throw new ExitCodeError(1);
    }
  });

// columns command — accepts both `columns <conn> <table>` and `columns <conn> <schema> <table>`
program
  .command('columns')
  .description('List the columns of a table')
  .argument('<connection>', 'Connection name')
  .argument('<schema_or_table>', 'Schema/database name, or table name if it is omitted')
  .argument('[table]', 'Table name (when the schema was given as the second argument)')
  .option('--database <database>', 'Temporarily connect to this database without changing saved config')
  .option('--json', 'Output JSON')
  .action(
    async (
      connection: string,
      schemaOrTable: string,
      table: string | undefined,
      opts: { database?: string; json?: boolean },
    ) => {
      const resolved = applyDatabaseOverride(await resolveByName(connection, Boolean(opts.json)), opts.database);
      const rawTarget = table === undefined ? { table: schemaOrTable } : { container: schemaOrTable, table };

      await withConnection(resolved, {}, async (session) => {
        const outcome = await fetchColumnsOrDiagnose(resolved.driver, session, resolved.name, rawTarget);
        if (!outcome.ok) {
          const msg = outcome.errorLines[0]?.replace(/^Error:\s*/, '') || 'Table not found.';
          die(msg, 'TABLE_NOT_FOUND', { extraLines: outcome.errorLines, hints: outcome.errorLines.slice(1) });
        }
        if (opts.json) {
          console.log(
            JSON.stringify({ container: outcome.container, table: outcome.table, columns: outcome.columns }),
          );
          return;
        }
        for (const column of outcome.columns) {
          const detail = column.type ? ` (${column.type}${column.nullable ? ', nullable' : ''})` : '';
          console.log(`${column.name}${detail}`);
        }
      });
    },
  );

// inspect-table command — coarse-grained golden path combining columns + relationships + profile
program
  .command('inspect-table')
  .description('Inspect a table: columns, foreign keys, row estimate, and date ranges')
  .argument('<connection>', 'Connection name')
  .argument('<table>', 'Table name (or database.table / schema.table)')
  .option('--database <database>', 'Temporarily connect to this database without changing saved config')
  .option('--json', 'Output JSON')
  .action(async (connection: string, tableArg: string, opts: { database?: string; json?: boolean }) => {
    const resolved = applyDatabaseOverride(await resolveByName(connection, Boolean(opts.json)), opts.database);
    await withConnection(resolved, {}, async (session) => {
      const outcome = await inspectTableData(resolved.driver, session, resolved.name, tableArg);
      if (!outcome.ok) {
        const msg = outcome.errorLines[0]?.replace(/^Error:\s*/, '') || 'Table not found.';
        die(msg, 'TABLE_NOT_FOUND', { extraLines: outcome.errorLines, hints: outcome.errorLines.slice(1) });
      }
      const { inspection } = outcome;
      if (opts.json) {
        console.log(JSON.stringify(inspection));
        return;
      }

      console.log(`${inspection.container}.${inspection.table} (${formatRowEstimate(inspection.estimatedRows)})`);
      console.log('columns:');
      for (const column of inspection.columns) {
        const detail = column.type ? ` (${column.type}${column.nullable ? ', nullable' : ''})` : '';
        console.log(`  ${column.name}${detail}`);
      }
      if (inspection.relationships.outgoing.length > 0) {
        console.log('fk_out:');
        for (const entry of inspection.relationships.outgoing) console.log(`  ${entry}`);
      }
      if (inspection.relationships.incoming.length > 0) {
        console.log('fk_in:');
        for (const entry of inspection.relationships.incoming) console.log(`  ${entry}`);
      }
      if (inspection.relationships.joinCandidates.length > 0) {
        console.log(`join_candidates: ${inspection.relationships.joinCandidates.join(', ')}`);
      }
      if (inspection.dateRanges.length > 0) {
        console.log('dates:');
        for (const range of inspection.dateRanges) {
          if (range.min == null && range.max == null) {
            console.log(`  ${range.column}: (all NULL)`);
          } else {
            console.log(`  ${range.column}: ${stripMidnight(range.min)} → ${stripMidnight(range.max)}`);
          }
        }
      }
    });
  });

// databases command
program
  .command('databases')
  .description('List all databases on the connection')
  .argument('<connection>', 'Connection name')
  .option('--database <database>', 'Temporarily connect to this database without changing saved config')
  .option('--json', 'Output JSON')
  .action(async (connection: string, opts: { database?: string; json?: boolean }) => {
    const resolved = applyDatabaseOverride(await resolveByName(connection, Boolean(opts.json)), opts.database);
    await withConnection(resolved, {}, async (session) => {
      const names = await resolved.driver.listDatabases(session);
      const def = reachableDatabase(resolved) ?? null;
      if (opts.json) {
        console.log(JSON.stringify({ databases: names, default: def }));
        return;
      }
      for (const name of names) {
        console.log(`${name}${name === def ? ' (default)' : ''}`);
      }
    });
  });

// schemas command
program
  .command('schemas')
  .description("List all schemas in the connection's database")
  .argument('<connection>', 'Connection name')
  .option('--database <database>', 'Temporarily connect to this database without changing saved config')
  .option('--json', 'Output JSON')
  .action(async (connection: string, opts: { database?: string; json?: boolean }) => {
    const resolved = applyDatabaseOverride(await resolveByName(connection, Boolean(opts.json)), opts.database);
    requireCapability(resolved.driver, 'schemas', 'schemas');
    await withConnection(resolved, {}, async (session) => {
      const schemas = await resolved.driver.listSchemas!(session);
      if (opts.json) {
        console.log(JSON.stringify({ schemas }));
        return;
      }
      for (const schema of schemas) console.log(schema);
    });
  });

// find-table command
program
  .command('find-table')
  .description('Find which database or schema a table belongs to')
  .argument('<connection>', 'Connection name')
  .argument('<table>', 'Table name or pattern (e.g. %user%)')
  .option('--database <database>', 'Temporarily connect to this database without changing saved config')
  .option('--json', 'Output JSON')
  .action(async (connection: string, table: string, opts: { database?: string; json?: boolean }) => {
    const resolved = applyDatabaseOverride(await resolveByName(connection, Boolean(opts.json)), opts.database);
    await withConnection(resolved, {}, async (session) => {
      const locations = await resolved.driver.findTable(session, table);
      if (locations.length === 0) {
        const msg = `Table "${table}" not found in any ${resolved.driver.containerLabel} on this connection.`;
        const hints = table.includes('%') ? [] : [`Hint: Try fuzzy search: database find-table ${connection} "%${table}%"`];
        die(msg, 'TABLE_NOT_FOUND', { extraLines: [`Error: ${msg}`, ...hints], hints });
      }
      if (opts.json) {
        console.log(JSON.stringify({ locations }));
        return;
      }
      for (const location of locations) {
        console.log(`${location.container}.${location.table} (${formatRowEstimate(location.estimatedRows)})`);
      }
    });
  });

// search-columns command
program
  .command('search-columns')
  .description('Search for columns by name pattern across every database/schema')
  .argument('<connection>', 'Connection name')
  .argument('<pattern>', 'Column name pattern (SQL LIKE, e.g. %price%)')
  .option('--database <database>', 'Limit search to this database')
  .option('--json', 'Output JSON')
  .action(async (connection: string, pattern: string, opts: { database?: string; json?: boolean }) => {
    const resolved = applyDatabaseOverride(await resolveByName(connection, Boolean(opts.json)), opts.database);
    requireCapability(resolved.driver, 'search-columns', 'search-columns');
    await withConnection(resolved, {}, async (session) => {
      // On MySQL, a database is a table container so --database narrows the schema filter.
      // On PostgreSQL, applyDatabaseOverride already connected to the target database.
      const containerFilter = resolved.driver.type === 'mysql' ? toDatabase(opts.database) : undefined;
      const matches = await resolved.driver.searchColumns!(session, pattern, {
        ...(containerFilter ? { container: containerFilter } : {}),
      });
      if (matches.length === 0) {
        die(`No columns matching "${pattern}" found.`, 'COLUMNS_NOT_FOUND');
      }
      if (opts.json) {
        console.log(JSON.stringify({ matches }));
        return;
      }
      const grouped = new Map<string, string[]>();
      for (const match of matches) {
        const key = `${match.container}.${match.table}`;
        const existing = grouped.get(key) ?? [];
        existing.push(`${match.column} (${match.type})`);
        grouped.set(key, existing);
      }
      for (const [tbl, columns] of grouped) {
        console.log(`${tbl}: ${columns.join(', ')}`);
      }
    });
  });

// relationships command
program
  .command('relationships')
  .description('Show foreign keys and potential join columns for a table')
  .argument('<connection>', 'Connection name')
  .argument('<table>', 'Table name (or database.table / schema.table)')
  .option('--database <database>', 'Resolve an unqualified table against this database')
  .option('--json', 'Output JSON')
  .action(async (connection: string, table: string, opts: { database?: string; json?: boolean }) => {
    const resolved = applyDatabaseOverride(await resolveByName(connection, Boolean(opts.json)), opts.database);
    requireCapability(resolved.driver, 'relationships', 'relationships');
    await withConnection(resolved, {}, async (session) => {
      const found = await resolved.driver.relationships!(session, { table });
      if (opts.json) {
        console.log(JSON.stringify(found));
        return;
      }
      console.log(`table: ${found.container}.${found.table}`);
      console.log('fk_out:');
      if (found.outgoing.length === 0) console.log('  (none)');
      else for (const entry of found.outgoing) console.log(`  ${entry}`);
      console.log('fk_in:');
      if (found.incoming.length === 0) console.log('  (none)');
      else for (const entry of found.incoming) console.log(`  ${entry}`);
      console.log(
        `join_candidates: ${found.joinCandidates.length === 0 ? '(none)' : found.joinCandidates.join(', ')}`,
      );
    });
  });

// profile command
program
  .command('profile')
  .description('Show a table profile: row estimate and date ranges')
  .argument('<connection>', 'Connection name')
  .argument('<table>', 'Table name (or database.table / schema.table)')
  .option('--database <database>', 'Resolve an unqualified table against this database')
  .option('--json', 'Output JSON')
  .action(async (connection: string, table: string, opts: { database?: string; json?: boolean }) => {
    const resolved = applyDatabaseOverride(await resolveByName(connection, Boolean(opts.json)), opts.database);
    requireCapability(resolved.driver, 'profile', 'profile');
    await withConnection(resolved, {}, async (session) => {
      const profile = await resolved.driver.profile!(session, { table });
      if (opts.json) {
        console.log(JSON.stringify(profile));
        return;
      }
      console.log(`table: ${profile.container}.${profile.table}`);
      console.log(`rows: ${formatRowEstimate(profile.estimatedRows)}`);
      if (profile.dateRanges.length > 0) {
        console.log('dates:');
        for (const range of profile.dateRanges) {
          if (range.min == null && range.max == null) {
            console.log(`  ${range.column}: (all NULL)`);
          } else {
            console.log(`  ${range.column}: ${stripMidnight(range.min)} → ${stripMidnight(range.max)}`);
          }
        }
      }
    });
  });

// copy-connection command
program
  .command('copy-connection')
  .description('Copy a saved connection under a new name and database')
  .argument('<source>', 'Existing connection name')
  .argument('<target>', 'New connection name')
  .requiredOption('--database <database>', 'Database name for the copied connection')
  .option('--overwrite', 'Replace the target connection if it already exists')
  .action(async (source: string, target: string, opts: { database: string; overwrite?: boolean }) => {
    const config = await loadConfig();
    const connectionSource = (config.connections ?? {})[source];
    if (!connectionSource) {
      const listLines: string[] = [];
      printConnectionList(config, (line) => listLines.push(line), true);
      const msg = `Source connection "${source}" not found.`;
      die(msg, 'CONNECTION_NOT_FOUND', { extraLines: [`Error: ${msg}`, ...listLines], hints: listLines });
    }

    const resolved = resolveConnection(source, connectionSource as unknown as Record<string, unknown>);

    if ((config.connections ?? {})[target] && !opts.overwrite) {
      die(`Connection "${target}" already exists. Re-run with --overwrite to replace it.`, 'CONNECTION_EXISTS');
    }

    await saveConfig(PLUGIN, {
      ...config,
      connections: {
        ...(config.connections ?? {}),
        [target]: { ...resolved.connection, database: opts.database },
      },
    });
    console.log(`Copied connection "${source}" to "${target}" with database "${opts.database}".`);
  });

function hasJsonOutputFlag(argv: string[]): boolean {
  if (argv.includes('--json')) return true;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--format' && argv[i + 1] === 'json') return true;
    if (argv[i] === '--format=json') return true;
  }
  return false;
}

async function main(argv: string[]): Promise<number> {
  const jsonMode = hasJsonOutputFlag(argv);
  let commanderErr = '';
  const configureCmd = (cmd: Command): void => {
    cmd.configureOutput({
      writeOut: (str: string) => process.stdout.write(str),
      writeErr: (str: string) => {
        if (jsonMode) {
          commanderErr += str;
        } else {
          process.stderr.write(str);
        }
      },
    });
    cmd.exitOverride();
  };
  configureCmd(program);
  for (const cmd of program.commands) configureCmd(cmd);

  try {
    await program.parseAsync(argv, { from: 'user' });
    return 0;
  } catch (err) {
    if (err instanceof ExitCodeError) {
      return err.exitCode;
    }
    if (err instanceof CommanderError) {
      const exitCode = typeof err.exitCode === "number" ? err.exitCode : 1;
      if (exitCode === 0) return 0;
      if (jsonMode) {
        const msg = (commanderErr || err.message).replace(/^error:\s*/i, '').trim();
        console.log(JSON.stringify({ ok: false, code: 'INVALID_ARGS', error: redactCachePath(msg) }));
      }
      return exitCode;
    }
    if (err instanceof CliError) {
      const safeMsg = redactCachePath(err.message);
      const safeHints = err.details?.hints?.map((h) => redactCachePath(h));
      if (jsonMode) {
        console.log(
          JSON.stringify({
            ok: false,
            code: err.code,
            error: safeMsg,
            ...(safeHints && safeHints.length > 0 ? { hints: safeHints } : {}),
          }),
        );
      } else if (err.details?.extraLines && err.details.extraLines.length > 0) {
        for (const line of err.details.extraLines) console.error(redactCachePath(line));
      } else {
        console.error(`Error: ${safeMsg}`);
        if (safeHints) for (const hint of safeHints) console.error(hint);
      }
      return 1;
    }
    if (err instanceof PluginError) {
      const rawMsg =
        err.code === 'CONFIG_INVALID'
          ? 'Database config is invalid JSON. Repair it with: database config --ui'
          : err.message;
      const safeMsg = redactCachePath(rawMsg);
      if (jsonMode) {
        console.log(
          JSON.stringify({
            ok: false,
            code: err.code,
            error: safeMsg,
            ...(err.code === 'CONFIG_INVALID' ? { hints: ['Fix it with: database config --ui'] } : {}),
          }),
        );
      } else {
        console.error(`Error: ${safeMsg}`);
      }
      return 1;
    }
    const safeMsg = redactCachePath(asEngineError(err).message || 'Unexpected error.');
    if (jsonMode) {
      console.log(JSON.stringify({ ok: false, code: 'ERROR', error: safeMsg }));
    } else {
      console.error(`Error: ${safeMsg}`);
    }
    return 1;
  }
}

main(process.argv.slice(2)).then((code) => process.exit(code));
