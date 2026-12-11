import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import { CONFIG_UI } from './config-ui.js';
import { mysqlDriver } from './drivers/mysql.js';
import { postgresqlDriver } from './drivers/postgresql.js';
import {
  effectiveDatabase,
  resolveContainer,
  type ConnectionConfig,
  type Session,
  type StatementResult,
} from './drivers/types.js';
import {
  extraContextForError,
  fetchColumnsOrDiagnose,
  formatErrorOutput,
  inspectTableData,
} from './helpers.js';

const cli = join(process.cwd(), 'src/database.ts');
const tsx = join(process.cwd(), '../../node_modules/tsx/dist/cli.mjs');

async function withScratchCache<T>(fn: (cache: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 'database-plugin-test-'));
  const cache = join(root, 'cache');
  await mkdir(cache, { recursive: true });
  try {
    return await fn(cache);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function writePluginConfig(cache: string, plugin: string, config: unknown): Promise<string> {
  const file = join(cache, plugin, 'config.json');
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  return file;
}

/**
 * Runs the CLI against a scratch cache. `AGENT_PLUGINS_CACHE_DIR` is the
 * isolation switch the store honours; HOME deliberately is not.
 */
function runCli(cache: string, args: string[], input?: string) {
  return spawnSync(process.execPath, [tsx, cli, ...args], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      AGENT_PLUGINS_CACHE_DIR: cache,
      AGENT_PLUGINS_NO_BROWSER: '1',
      AGENT_PLUGINS_UI_TIMEOUT_MS: '1500',
    },
    input,
    encoding: 'utf8',
  });
}

const MYSQL_CONNECTION = {
  type: 'mysql',
  host: '127.0.0.1',
  port: 1,
  user: 'root',
  password: 'secret-password',
  database: 'orders',
};

const PG_CONNECTION = {
  type: 'postgresql',
  host: '127.0.0.1',
  port: 1,
  user: 'pg',
  password: 'secret-password',
  database: 'reporting',
};

test('query exposes the PostgreSQL database override option', async () => {
  await withScratchCache(async (cache) => {
    const result = runCli(cache, ['query', '--help']);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /--database <database>/);
  });
});

test('setup command is available for manual config-ui launch', async () => {
  await withScratchCache(async (cache) => {
    const result = runCli(cache, ['setup', '--help']);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Open the browser configuration form/);
  });
});

test('list reports the engine of every connection', async () => {
  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'database', {
      connections: {
        orders: MYSQL_CONNECTION,
        // No port stored: the engine default should be the one shown.
        reporting: { ...PG_CONNECTION, port: undefined },
      },
    });

    const result = runCli(cache, ['list']);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /orders \[mysql\]/);
    assert.match(result.stdout, /reporting \[postgresql\]/);
    assert.match(result.stdout, /127\.0\.0\.1:1\b/);
    assert.match(result.stdout, /127\.0\.0\.1:5432/);
  });
});

test('a connection with an unknown engine is refused by name', async () => {
  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'database', {
      connections: { legacy: { host: 'h', user: 'u', password: 'p', database: 'd' } },
    });

    const result = runCli(cache, ['query', 'legacy', 'SELECT 1']);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Connection "legacy" has type missing; expected one of: mysql, postgresql/);
  });
});

test('an unknown connection name lists the stored connections instead of opening the form', async () => {
  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'database', { connections: { orders: MYSQL_CONNECTION } });

    const result = runCli(cache, ['query', 'nope', 'SELECT 1']);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Connection "nope" not found\./);
    assert.match(result.stderr, /Available connections:/);
    assert.match(result.stderr, /orders \[mysql\]/);
    assert.doesNotMatch(result.stderr, /Open the config UI/);
  });
});

test('the write guard refuses data-modifying SQL on both engines', async () => {
  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'database', {
      connections: { orders: MYSQL_CONNECTION, reporting: PG_CONNECTION },
    });

    for (const connection of ['orders', 'reporting']) {
      const result = runCli(cache, ['query', connection, 'DELETE FROM t']);
      assert.notEqual(result.status, 0, connection);
      assert.match(result.stderr, /Refusing write statement without --user-confirmed/, connection);
    }
  });
});

test('--user-confirmed lets the statement through to the connection', async () => {
  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'database', { connections: { orders: MYSQL_CONNECTION } });

    const refused = runCli(cache, ['query', 'orders', 'DELETE FROM t']);
    const allowed = runCli(cache, ['--user-confirmed', 'query', 'orders', 'DELETE FROM t']);

    assert.match(refused.stderr, /Refusing write statement/);
    // Past the guard, the failure is the unreachable server rather than a refusal.
    assert.doesNotMatch(allowed.stderr, /Refusing write statement/);
    assert.match(allowed.stderr, /ECONNREFUSED/);
  });
});

test('a read-only statement is never blocked by the guard', async () => {
  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'database', { connections: { orders: MYSQL_CONNECTION } });

    const result = runCli(cache, ['query', 'orders', 'SELECT 1']);

    assert.doesNotMatch(result.stderr, /Refusing write statement/);
    assert.match(result.stderr, /ECONNREFUSED/);
  });
});

test('an engine-specific command is gated and names the engines that support it', async () => {
  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'database', { connections: { orders: MYSQL_CONNECTION } });

    const result = runCli(cache, ['schemas', 'orders']);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /`schemas` is not available for mysql connections/);
    assert.match(result.stderr, /Engines that support it: postgresql/);
  });
});

test('--database retargets a command for either engine', async () => {
  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'database', {
      connections: { orders: MYSQL_CONNECTION, reporting: PG_CONNECTION },
    });

    for (const connection of ['orders', 'reporting']) {
      const result = runCli(cache, ['query', connection, 'SELECT 1', '--database', 'other']);
      assert.doesNotMatch(result.stderr, /not supported/, connection);
      // Past the option handling, the failure is the unreachable server.
      assert.match(result.stderr, /ECONNREFUSED/, connection);
    }
  });
});

test('a connection with no database is listed and still usable', async () => {
  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'database', {
      connections: {
        // Describes a server only: the database is chosen per command.
        server: { type: 'mysql', host: '127.0.0.1', port: 1, user: 'root', password: 'p' },
      },
    });

    const listed = runCli(cache, ['list']);
    assert.equal(listed.status, 0, listed.stderr);
    assert.match(listed.stdout, /server \[mysql\] → \(no default database\)/);

    const queried = runCli(cache, ['query', 'server', 'SELECT 1']);
    // A statement that qualifies its own tables needs no default database.
    assert.doesNotMatch(queried.stderr, /no default database/);
    assert.match(queried.stderr, /ECONNREFUSED/);
  });
});

test('copy-connection clones a connection without printing credentials', async () => {
  await withScratchCache(async (cache) => {
    const configFile = await writePluginConfig(cache, 'database', { connections: { orders: MYSQL_CONNECTION } });

    const result = runCli(cache, ['copy-connection', 'orders', 'orders_archive', '--database', 'orders_archive']);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Copied connection "orders" to "orders_archive"/);
    assert.doesNotMatch(result.stdout + result.stderr, /secret-password|root@|127\.0\.0\.1/);

    const config = JSON.parse(await readFile(configFile, 'utf8'));
    assert.equal(config.connections.orders_archive.database, 'orders_archive');
    assert.equal(config.connections.orders_archive.type, 'mysql');
  });
});

test('copy-connection refuses to overwrite an existing connection without --overwrite', async () => {
  await withScratchCache(async (cache) => {
    const configFile = await writePluginConfig(cache, 'database', {
      connections: {
        orders: MYSQL_CONNECTION,
        orders_archive: { ...MYSQL_CONNECTION, database: 'other' },
      },
    });

    const result = runCli(cache, ['copy-connection', 'orders', 'orders_archive', '--database', 'target_db']);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /already exists/);
    const config = JSON.parse(await readFile(configFile, 'utf8'));
    assert.equal(config.connections.orders_archive.database, 'other');
  });
});

test('adopts the former per-engine configs once, tagging each connection', async () => {
  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'mysql', { connections: { orders: { ...MYSQL_CONNECTION } } });
    await writePluginConfig(cache, 'postgresql', { connections: { reporting: { ...PG_CONNECTION } } });

    const first = runCli(cache, ['list']);
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /Adopted 2 connection\(s\) from the former mysql and postgresql plugin config\./);
    assert.match(first.stdout, /orders \[mysql\]/);
    assert.match(first.stdout, /reporting \[postgresql\]/);

    const adopted = JSON.parse(await readFile(join(cache, 'database', 'config.json'), 'utf8'));
    assert.equal(adopted.connections.orders.type, 'mysql');
    assert.equal(adopted.connections.reporting.type, 'postgresql');
    // The connection's own fields survive the move.
    assert.equal(adopted.connections.orders.password, 'secret-password');

    const second = runCli(cache, ['list']);
    assert.doesNotMatch(second.stdout, /Adopted/);
  });
});

test('a name held by both former configs keeps both connections', async () => {
  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'mysql', { connections: { main: { ...MYSQL_CONNECTION } } });
    await writePluginConfig(cache, 'postgresql', { connections: { main: { ...PG_CONNECTION } } });

    const result = runCli(cache, ['list']);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /"main" \(postgresql\) is now "main-postgresql"/);
    assert.match(result.stdout, /main \[mysql\]/);
    assert.match(result.stdout, /main-postgresql \[postgresql\]/);
  });
});

test('adoption is skipped when this plugin already has its own config', async () => {
  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'mysql', { connections: { orders: { ...MYSQL_CONNECTION } } });
    await writePluginConfig(cache, 'database', { connections: { mine: PG_CONNECTION } });

    const result = runCli(cache, ['list']);

    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /Adopted/);
    assert.match(result.stdout, /mine \[postgresql\]/);
    assert.doesNotMatch(result.stdout, /orders/);
  });
});

// ── Unit coverage that needs no server ───────────────────────────────────────

const SERVER_ONLY: ConnectionConfig = { type: 'mysql', host: 'h', user: 'u', password: 'p' };
const WITH_DEFAULT: ConnectionConfig = { ...SERVER_ONLY, database: 'shop' };

test('namespace resolution prefers the explicit container', () => {
  assert.deepEqual(resolveContainer(mysqlDriver, WITH_DEFAULT, { container: 'billing', table: 'invoices' }), {
    container: 'billing',
    table: 'invoices',
  });
});

test('namespace resolution reads a dotted table name', () => {
  assert.deepEqual(resolveContainer(mysqlDriver, SERVER_ONLY, { table: 'billing.invoices' }), {
    container: 'billing',
    table: 'invoices',
  });
});

test("namespace resolution falls back to the connection's database", () => {
  assert.deepEqual(resolveContainer(mysqlDriver, WITH_DEFAULT, { table: 'orders' }), {
    container: 'shop',
    table: 'orders',
  });
});

test('a server-only connection says how to name a database instead of guessing', () => {
  assert.throws(
    () => resolveContainer(mysqlDriver, SERVER_ONLY, { table: 'orders' }),
    /Cannot tell which database "orders" is in: this connection has no default database/,
  );
});

test('only an engine that cannot connect without a database supplies a fallback', () => {
  assert.equal(effectiveDatabase(mysqlDriver, SERVER_ONLY), undefined);
  assert.equal(effectiveDatabase(mysqlDriver, WITH_DEFAULT), 'shop');

  const pgServerOnly: ConnectionConfig = { type: 'postgresql', host: 'h', user: 'u', password: 'p' };
  assert.equal(effectiveDatabase(postgresqlDriver, pgServerOnly), 'postgres');
  // An explicit choice always wins over the engine fallback.
  assert.equal(effectiveDatabase(postgresqlDriver, { ...pgServerOnly, database: 'analytics' }), 'analytics');
});

test('the config form accepts a connection that describes only a server', () => {
  const validate = CONFIG_UI.validate!;
  assert.equal(validate({ connections: { server: { type: 'mysql', host: 'h', user: 'u' } } }), false);
});

test('the config form still asks for what a connection cannot work without', () => {
  const validate = CONFIG_UI.validate!;
  assert.equal(validate({ connections: {} }), true);
  assert.equal(validate({ connections: { c: { type: 'mysql', user: 'u' } } }), true);
  assert.equal(validate({ connections: { c: { host: 'h', user: 'u' } } }), true);
});

// ── Upgraded CLI, PostgreSQL parity, and error-path tests ────────────────────

function mockSession(
  conn: ConnectionConfig,
  handler: (sql: string, params?: unknown[]) => StatementResult | Promise<StatementResult>,
): Session {
  return {
    connection: conn,
    async query(sql: string, params?: unknown[]) {
      return await handler(sql, params);
    },
    async close() {},
  };
}

test('PostgreSQL schema.table resolution uses defaultContainer public and splits dotted names', async () => {
  const pgConn: ConnectionConfig = { type: 'postgresql', host: 'h', user: 'u', password: 'p', database: 'reporting' };
  assert.deepEqual(resolveContainer(postgresqlDriver, pgConn, { table: 'events' }), {
    container: 'public',
    table: 'events',
  });
  assert.deepEqual(resolveContainer(postgresqlDriver, pgConn, { table: 'analytics.events' }), {
    container: 'analytics',
    table: 'events',
  });

  const calls: Array<{ sql: string; params?: unknown[] }> = [];
  const session = mockSession(pgConn, (sql, params) => {
    calls.push({ sql, params });
    return { kind: 'rows', rows: [{ column_name: 'id', data_type: 'integer', is_nullable: 'NO' }] };
  });
  const cols = await postgresqlDriver.listColumns(session, { table: 'analytics.events' });
  assert.deepEqual(cols, [{ name: 'id', type: 'integer', nullable: false }]);
  assert.deepEqual(calls[0].params, ['analytics', 'events']);
});

test('PostgreSQL supports search-columns, relationships, and profile', async () => {
  for (const cap of ['schemas', 'search-columns', 'relationships', 'profile'] as const) {
    assert.equal(postgresqlDriver.capabilities.has(cap), true, `missing capability ${cap}`);
  }

  const pgConn: ConnectionConfig = { type: 'postgresql', host: 'h', user: 'u', password: 'p', database: 'reporting' };
  const session = mockSession(pgConn, (sql, params) => {
    if (sql.includes('column_name ILIKE')) {
      return {
        kind: 'rows',
        rows: [{ table_schema: 'analytics', table_name: 'orders', column_name: 'total_price', data_type: 'numeric' }],
      };
    }
    if (sql.includes('referenced_table_schema')) {
      return {
        kind: 'rows',
        rows: [
          {
            column_name: 'user_id',
            referenced_table_schema: 'public',
            referenced_table_name: 'users',
            referenced_column_name: 'id',
          },
        ],
      };
    }
    if (sql.includes('ccu.table_schema = $1')) {
      return {
        kind: 'rows',
        rows: [{ table_schema: 'public', table_name: 'order_items', column_name: 'order_id', referenced_column_name: 'id' }],
      };
    }
    if (sql.includes("LIKE '%\\_id'")) {
      return { kind: 'rows', rows: [{ column_name: 'user_id' }] };
    }
    if (sql.includes('pg_class c')) {
      return { kind: 'rows', rows: [{ estimated_rows: -1 }] };
    }
    if (sql.includes("data_type IN ('date'")) {
      return { kind: 'rows', rows: [{ column_name: 'created_at' }] };
    }
    if (sql.includes('MIN(')) {
      return { kind: 'rows', rows: [{ c0_min: '2025-01-01', c0_max: '2025-12-31' }] };
    }
    assert.fail(`Unexpected SQL: ${sql} (${JSON.stringify(params)})`);
  });

  const matches = await postgresqlDriver.searchColumns!(session, '%price%');
  assert.deepEqual(matches, [
    { container: 'analytics', table: 'orders', column: 'total_price', type: 'numeric' },
  ]);

  const rels = await postgresqlDriver.relationships!(session, { table: 'analytics.orders' });
  assert.equal(rels.container, 'analytics');
  assert.deepEqual(rels.outgoing, ['orders.user_id → public.users.id']);
  assert.deepEqual(rels.incoming, ['public.order_items.order_id → orders.id']);
  assert.deepEqual(rels.joinCandidates, ['user_id']);

  const prof = await postgresqlDriver.profile!(session, { table: 'analytics.orders' });
  assert.equal(prof.estimatedRows, null);
  assert.deepEqual(prof.dateRanges, [{ column: 'created_at', min: '2025-01-01', max: '2025-12-31' }]);
});

test('PostgreSQL describeError detects 42703 column errors without misclassifying as missing table', () => {
  const err = Object.assign(new Error('column "bad_col" does not exist'), { code: '42703' });
  const lines = postgresqlDriver.describeError(err, {
    connection: 'reporting',
    sql: 'SELECT bad_col FROM analytics.orders',
  });
  const joined = lines.join('\n');
  assert.match(joined, /database columns reporting analytics\.orders/);
  assert.match(joined, /database search-columns reporting %bad_col%/);
  assert.doesNotMatch(joined, /find-table/);

  const relErr = Object.assign(new Error('relation "orders" does not exist'), { code: '42P01' });
  const relLines = postgresqlDriver.describeError(relErr, { connection: 'reporting' }).join('\n');
  assert.match(relLines, /database find-table reporting orders/);
});

test('secret scrubbing redacts configured passwords on all driver and CLI error paths', async () => {
  const secret = 'EXAMPLE_PLACEHOLDER_SECRET_99';
  const err = new Error(`password authentication failed for user "pg" with token ${secret}`);

  for (const driver of [mysqlDriver, postgresqlDriver]) {
    const lines = formatErrorOutput(driver, err, { connection: 'prod', password: secret });
    const output = lines.join('\n');
    assert.doesNotMatch(output, /EXAMPLE_PLACEHOLDER_SECRET_99/);
    assert.match(output, /\[REDACTED\]/);
  }

  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'database', {
      connections: {
        orders: { ...MYSQL_CONNECTION, password: secret },
      },
    });
    const tested = runCli(cache, ['test', 'orders']);
    assert.notEqual(tested.status, 0);
    assert.doesNotMatch(tested.stdout + tested.stderr, /EXAMPLE_PLACEHOLDER_SECRET_99/);
  });
});

test('driver error output redacts echoed one-to-three-character passwords', () => {
  for (const secret of ['x', 'xy', 'xyz', 'R', 'ED']) {
    const err = new Error(`authentication failed; submitted password: ${secret}`);
    for (const driver of [mysqlDriver, postgresqlDriver]) {
      const lines = formatErrorOutput(driver, err, { connection: 'prod', password: secret });
      assert.equal(lines[0], 'Error: authentication failed; submitted password: [REDACTED]');
      assert.deepEqual(lines, ['Error: authentication failed; submitted password: [REDACTED]']);
    }
  }
});

test('inspectTableData and fetchColumnsOrDiagnose combine metadata and diagnose missing tables', async () => {
  const pgConn: ConnectionConfig = { type: 'postgresql', host: 'h', user: 'u', password: 'p', database: 'reporting' };
  const presentSession = mockSession(pgConn, (sql) => {
    if (sql.includes('FROM information_schema.columns') && sql.includes('ordinal_position')) {
      return { kind: 'rows', rows: [{ column_name: 'id', data_type: 'integer', is_nullable: 'NO' }] };
    }
    if (sql.includes('pg_class c')) return { kind: 'rows', rows: [{ estimated_rows: 42 }] };
    return { kind: 'rows', rows: [] };
  });

  const inspected = await inspectTableData(postgresqlDriver, presentSession, 'reporting', 'analytics.orders');
  assert.equal(inspected.ok, true);
  if (inspected.ok) {
    assert.equal(inspected.inspection.container, 'analytics');
    assert.equal(inspected.inspection.table, 'orders');
    assert.equal(inspected.inspection.estimatedRows, 42);
    assert.equal(inspected.inspection.columns[0].name, 'id');
  }

  const missingSession = mockSession(pgConn, (sql) => {
    if (sql.includes('FROM information_schema.tables')) {
      return { kind: 'rows', rows: [{ table_schema: 'public', table_name: 'orders', estimated_rows: 10 }] };
    }
    return { kind: 'rows', rows: [] };
  });
  const missing = await fetchColumnsOrDiagnose(postgresqlDriver, missingSession, 'reporting', { table: 'order' });
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.match(missing.errorLines.join('\n'), /not found or has no columns/);
    assert.match(missing.errorLines.join('\n'), /Matching tables: public\.orders/);
  }

  const colErr = Object.assign(new Error('column "bad" does not exist'), { code: '42703' });
  const extra = await extraContextForError(postgresqlDriver, presentSession, colErr, 'SELECT bad FROM analytics.orders');
  assert.deepEqual(extra, ['Available columns in analytics.orders: id']);
});

test('list --json, test --json, and discovery command --json flags work cleanly', async () => {
  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'database', {
      connections: { orders: MYSQL_CONNECTION, reporting: PG_CONNECTION },
    });

    const listRes = runCli(cache, ['list', '--json']);
    assert.equal(listRes.status, 0, listRes.stderr);
    const listJson = JSON.parse(listRes.stdout) as { connections: Array<Record<string, unknown>> };
    assert.equal(listJson.connections.length, 2);
    assert.equal(listJson.connections[0].password, undefined);

    const testRes = runCli(cache, ['test', '--json']);
    assert.notEqual(testRes.status, 0);
    const testJson = JSON.parse(testRes.stdout) as { results: Array<{ ok: boolean }> };
    assert.equal(testJson.results.length, 2);
    assert.equal(testJson.results.every((r) => r.ok === false), true);

    for (const cmd of [
      'databases',
      'schemas',
      'columns',
      'find-table',
      'search-columns',
      'relationships',
      'profile',
      'inspect-table',
      'query',
    ]) {
      const help = runCli(cache, [cmd, '--help']);
      assert.equal(help.status, 0, cmd);
      assert.match(help.stdout, /--json/, cmd);
    }
    const scHelp = runCli(cache, ['search-columns', '--help']);
    assert.match(scHelp.stdout, /--database <database>/);
  });
});

test('query defaults to compact format and supports --file and stdin (-)', async () => {
  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'database', { connections: { orders: MYSQL_CONNECTION } });

    const qHelp = runCli(cache, ['query', '--help']);
    assert.match(qHelp.stdout, /default:\s+"compact"/);

    const sqlDir = dirname(join(cache, 'x'));
    const writeSqlFile = join(sqlDir, 'write.sql');
    const readSqlFile = join(sqlDir, 'read.sql');
    await writeFile(writeSqlFile, 'DELETE FROM orders WHERE id = 1', 'utf8');
    await writeFile(readSqlFile, 'SELECT 1', 'utf8');

    const fileBlocked = runCli(cache, ['query', 'orders', '--file', writeSqlFile]);
    assert.notEqual(fileBlocked.status, 0);
    assert.match(fileBlocked.stderr, /Refusing write statement/);

    const stdinBlocked = runCli(cache, ['query', 'orders', '-'], 'UPDATE orders SET status = 1');
    assert.notEqual(stdinBlocked.status, 0);
    assert.match(stdinBlocked.stderr, /Refusing write statement/);

    const fileRead = runCli(cache, ['query', 'orders', '--file', readSqlFile]);
    assert.doesNotMatch(fileRead.stderr, /Refusing write statement/);
    assert.match(fileRead.stderr, /ECONNREFUSED/);

    const stdinRead = runCli(cache, ['query', 'orders', '-'], 'SELECT 1');
    assert.doesNotMatch(stdinRead.stderr, /Refusing write statement/);
    assert.match(stdinRead.stderr, /ECONNREFUSED/);

    const bothArgs = runCli(cache, ['query', 'orders', 'SELECT 1', '--file', readSqlFile]);
    assert.notEqual(bothArgs.status, 0);
    assert.match(bothArgs.stderr, /not both/);
  });
});

test('init is removed and setup is hidden from top-level help', async () => {
  await withScratchCache(async (cache) => {
    const topHelp = runCli(cache, ['--help']);
    assert.equal(topHelp.status, 0);
    assert.doesNotMatch(topHelp.stdout, /\binit\b/);
    assert.doesNotMatch(topHelp.stdout, /\n\s+setup\s/);
    assert.match(topHelp.stdout, /inspect-table/);
  });
});

test('unconfigured list/query fail fast without opening browser, and corrupt config prints no stack trace', async () => {
  await withScratchCache(async (cache) => {
    const unconfiguredList = runCli(cache, ['list']);
    assert.notEqual(unconfiguredList.status, 0);
    assert.doesNotMatch(unconfiguredList.stderr, /Open the config UI/);
    assert.match(unconfiguredList.stderr, /No database connections configured yet/);

    const cleanErr = (s: string) => s.replace(/^.*(?:UNDICI-EHPA|trace-warnings).*$\n?/gm, '').trim();
    const unconfiguredJson = runCli(cache, ['list', '--json']);
    assert.notEqual(unconfiguredJson.status, 0);
    assert.equal(cleanErr(unconfiguredJson.stderr), '');
    const parsedUnconf = JSON.parse(unconfiguredJson.stdout);
    assert.equal(parsedUnconf.ok, false);
    assert.equal(parsedUnconf.code, 'CONFIG_MISSING');

    await mkdir(join(cache, 'database'), { recursive: true });
    await writeFile(join(cache, 'database', 'config.json'), '{bad json', 'utf8');
    const corrupt = runCli(cache, ['list']);
    assert.notEqual(corrupt.status, 0);
    assert.doesNotMatch(cleanErr(corrupt.stderr), /\s+at\s+/);
    assert.match(cleanErr(corrupt.stderr), /invalid JSON/i);
  });
});

test('--json error contract, unknown subcommands, param validation, and config path hiding', async () => {
  await withScratchCache(async (cache) => {
    await writePluginConfig(cache, 'database', { connections: { orders: MYSQL_CONNECTION } });

    const unknownSub = runCli(cache, ['bogus']);
    assert.notEqual(unknownSub.status, 0);
    assert.match(unknownSub.stderr, /unknown command/i);
    assert.doesNotMatch(unknownSub.stderr, /Missing SQL statement/);

    const cleanErr = (s: string) => s.replace(/^.*(?:UNDICI-EHPA|trace-warnings).*$\n?/gm, '').trim();
    const badJsonWrite = runCli(cache, ['query', 'orders', 'DELETE FROM orders', '--json']);
    assert.notEqual(badJsonWrite.status, 0);
    assert.equal(cleanErr(badJsonWrite.stderr), '');
    const parsedWrite = JSON.parse(badJsonWrite.stdout);
    assert.equal(parsedWrite.ok, false);
    assert.equal(parsedWrite.code, 'WRITE_REFUSED');

    const badJsonParams = runCli(cache, ['query', 'orders', 'SELECT ?', '--params', '{"a":1}', '--json']);
    assert.notEqual(badJsonParams.status, 0);
    assert.equal(cleanErr(badJsonParams.stderr), '');
    assert.equal(JSON.parse(badJsonParams.stdout).code, 'INVALID_PARAMS');

    const badJsonFlag = runCli(cache, ['query', 'orders', 'SELECT 1', '--bogus', '--json']);
    assert.notEqual(badJsonFlag.status, 0);
    assert.equal(cleanErr(badJsonFlag.stderr), '');
    assert.equal(JSON.parse(badJsonFlag.stdout).code, 'INVALID_ARGS');

    const cfgOut = runCli(cache, ['config']);
    assert.equal(cfgOut.status, 0, cfgOut.stderr);
    assert.doesNotMatch(cfgOut.stdout, /configPath=/);
    assert.doesNotMatch(cfgOut.stdout, /\.cache/);
  });
});
