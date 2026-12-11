import pg from 'pg';
import { scrubSecrets } from '@agent-plugins/config-center';

import {
  asEngineError,
  extractTableFromSql,
  resolveContainer,
  type Capability,
  type ColumnInfo,
  type ColumnLocation,
  type ConnectionConfig,
  type ContainerTarget,
  type Driver,
  type Session,
  type StatementResult,
  type TableLocation,
  type TableProfile,
  type TableRelationships,
} from './types.js';

const { Client } = pg;

const CAPABILITIES: ReadonlySet<Capability> = new Set<Capability>([
  'schemas',
  'search-columns',
  'relationships',
  'profile',
]);

/**
 * PostgreSQL has no concept of a connection without a database, so a connection
 * that stores none is pointed at the conventional maintenance database; any
 * command can retarget it with `--database`.
 */
const FALLBACK_DATABASE = 'postgres';

const SYSTEM_DATABASES = new Set(['postgres', 'template0', 'template1']);
const SYSTEM_SCHEMAS = `'pg_catalog', 'information_schema'`;
const DEFAULT_SCHEMA = 'public';

interface PgResult {
  fields?: Array<unknown>;
  rows: Record<string, unknown>[];
  rowCount: number | null;
  command: string;
}

interface PgError {
  code?: string;
  schema?: string;
  table?: string;
}

function quoteIdentifier(name: string): string {
  return name
    .split('.')
    .map((part) => `"${part.replace(/"/g, '""')}"`)
    .join('.');
}

function createClient(conn: ConnectionConfig): InstanceType<typeof Client> {
  const needsSSL =
    conn.host !== 'localhost' && conn.host !== '127.0.0.1' && conn.host !== '::1';

  const clientConfig: Record<string, unknown> = {
    host: conn.host,
    port: conn.port || 5432,
    user: conn.user,
    password: conn.password,
    database: conn.database || FALLBACK_DATABASE,
    connectionTimeoutMillis: 10000,
  };

  // Preserve explicit ssl options; enable verified TLS on non-local hosts by default
  // without silently disabling certificate verification.
  if (conn.ssl !== undefined) {
    if (conn.ssl === false) {
      clientConfig['ssl'] = false;
    } else if (conn.ssl === true) {
      clientConfig['ssl'] = true;
    } else if (typeof conn.ssl === 'object' && conn.ssl !== null) {
      clientConfig['ssl'] = conn.ssl;
    }
  } else if (needsSSL) {
    clientConfig['ssl'] = true;
  }

  return new Client(clientConfig);
}

function toSession(client: InstanceType<typeof Client>, conn: ConnectionConfig): Session {
  return {
    connection: conn,
    async query(sql: string, params: unknown[] = []): Promise<StatementResult> {
      const result = (await (
        client.query as (query: Record<string, unknown>) => Promise<unknown>
      )({ text: sql, values: params, rowMode: 'object' })) as PgResult;

      // DDL/DML statements come back without a field list.
      if (result.fields === undefined || result.fields.length === 0) {
        return { kind: 'summary', summary: { rowCount: result.rowCount, command: result.command } };
      }

      return { kind: 'rows', rows: result.rows };
    },
    async close(): Promise<void> {
      await client.end().catch(() => {});
    },
  };
}

export const postgresqlDriver: Driver = {
  type: 'postgresql',
  label: 'PostgreSQL',
  containerLabel: 'schema',
  defaultPort: 5432,
  defaultContainer: DEFAULT_SCHEMA,
  fallbackDatabase: FALLBACK_DATABASE,
  capabilities: CAPABILITIES,

  async open(conn: ConnectionConfig): Promise<Session> {
    const client = createClient(conn);
    await client.connect();
    return toSession(client, conn);
  },

  healthCheck(): string {
    return 'SELECT 1';
  },

  describeError(
    err: unknown,
    context: { connection: string; sql?: string; secrets?: Array<string | undefined | null> },
  ): string[] {
    const engineError = asEngineError(err);
    const message = scrubSecrets(engineError.message, context.secrets ?? []);
    const detail = err as PgError;
    const lines = [`Error: ${message}`];
    if (engineError.code) lines.push(`Code: ${engineError.code}`);
    if (detail?.schema) lines.push(`Schema: ${detail.schema}`);
    if (detail?.table) lines.push(`Table: ${detail.table}`);

    const isMissingColumn =
      engineError.code === '42703' || /\bcolumn\s+"?[^"]+"?\s+does not exist/i.test(message);
    const isMissingRelation =
      !isMissingColumn &&
      (engineError.code === '42P01' || /\brelation\s+"([^"]+)"\s+does not exist/i.test(message));

    if (isMissingRelation) {
      const match = message.match(/\brelation\s+"([^"]+)"/i);
      const rawTable = match ? match[1] : extractTableFromSql(context.sql);
      const badTable = rawTable ? rawTable.split('.').pop() || '<table>' : '<table>';
      if (badTable && !badTable.includes(' ')) {
        lines.push('');
        lines.push('Hint: The table may exist in a different schema or database. Find it with:');
        lines.push(`  database find-table ${context.connection} ${badTable}`);
        lines.push(`  database schemas ${context.connection}`);
        lines.push(`  database databases ${context.connection}`);
      }
    }

    if (isMissingColumn) {
      const match = message.match(/\bcolumn\s+"?([^"\s]+)"?\s+does not exist/i);
      const tableHint =
        (detail?.schema && detail?.table ? `${detail.schema}.${detail.table}` : detail?.table) ||
        extractTableFromSql(context.sql);
      lines.push('');
      lines.push('Hint: Check column names with:');
      lines.push(`  database columns ${context.connection} ${tableHint || '<table>'}`);
      if (match) {
        const col = match[1].split('.').pop() || match[1];
        lines.push(`  database search-columns ${context.connection} %${col}%`);
      }
    }

    if (engineError.code === '3D000') {
      lines.push('');
      lines.push(
        'Hint: That database does not exist on this server. Set a default on the connection with ' +
          `\`database config --ui\`, or target another one with \`--database <name>\`.`,
      );
    }

    return lines;
  },

  async listDatabases(session: Session): Promise<string[]> {
    const result = await session.query(
      'SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname',
    );
    if (result.kind !== 'rows') return [];
    return result.rows
      .map((row) => String(row['datname']))
      .filter((name) => !SYSTEM_DATABASES.has(name));
  },

  async listSchemas(session: Session): Promise<string[]> {
    const result = await session.query(
      `SELECT schema_name FROM information_schema.schemata
       WHERE schema_name NOT IN (${SYSTEM_SCHEMAS}) AND schema_name NOT LIKE 'pg_toast%'
       ORDER BY schema_name`,
    );
    if (result.kind !== 'rows') return [];
    return result.rows.map((row) => String(row['schema_name']));
  },

  async listColumns(session: Session, target: ContainerTarget): Promise<ColumnInfo[]> {
    const { container, table } = resolveContainer(postgresqlDriver, session.connection, target);
    const result = await session.query(
      `SELECT column_name, data_type, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = $2
       ORDER BY ordinal_position`,
      [container, table],
    );
    if (result.kind !== 'rows') return [];
    return result.rows.map((row) => ({
      name: String(row['column_name']),
      type: String(row['data_type'] ?? ''),
      nullable: row['is_nullable'] === 'YES',
    }));
  },

  async findTable(session: Session, table: string): Promise<TableLocation[]> {
    const isPattern = table.includes('%');
    const result = await session.query(
      `SELECT t.table_schema, t.table_name,
         (
           SELECT c.reltuples
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = t.table_schema AND c.relname = t.table_name AND c.relkind IN ('r', 'p')
           LIMIT 1
         ) AS estimated_rows
       FROM information_schema.tables t
       WHERE t.table_name ${isPattern ? 'LIKE' : '='} $1
         AND t.table_schema NOT IN (${SYSTEM_SCHEMAS})
         AND t.table_schema NOT LIKE 'pg_toast%'
         AND t.table_type = 'BASE TABLE'
       ORDER BY t.table_schema, t.table_name`,
      [table],
    );
    if (result.kind !== 'rows') return [];
    return result.rows.map((row) => {
      const rawRows = row['estimated_rows'] == null ? null : Number(row['estimated_rows']);
      return {
        container: String(row['table_schema']),
        table: String(row['table_name']),
        estimatedRows: rawRows == null || rawRows < 0 ? null : Math.round(rawRows),
      };
    });
  },

  async searchColumns(
    session: Session,
    pattern: string,
    options?: { container?: string },
  ): Promise<ColumnLocation[]> {
    const sql = options?.container
      ? `SELECT table_schema, table_name, column_name, data_type
         FROM information_schema.columns
         WHERE table_schema = $1 AND column_name ILIKE $2
         ORDER BY table_schema, table_name, ordinal_position`
      : `SELECT table_schema, table_name, column_name, data_type
         FROM information_schema.columns
         WHERE column_name ILIKE $1
           AND table_schema NOT IN (${SYSTEM_SCHEMAS})
           AND table_schema NOT LIKE 'pg_toast%'
         ORDER BY table_schema, table_name, ordinal_position`;
    const params = options?.container ? [options.container, pattern] : [pattern];
    const result = await session.query(sql, params);
    if (result.kind !== 'rows') return [];
    return result.rows.map((row) => ({
      container: String(row['table_schema']),
      table: String(row['table_name']),
      column: String(row['column_name']),
      type: String(row['data_type'] ?? ''),
    }));
  },

  async relationships(session: Session, target: ContainerTarget): Promise<TableRelationships> {
    const { container, table } = resolveContainer(postgresqlDriver, session.connection, target);

    const outgoing = await session.query(
      `SELECT DISTINCT
         kcu.column_name,
         ccu.table_schema AS referenced_table_schema,
         ccu.table_name AS referenced_table_name,
         ccu.column_name AS referenced_column_name
       FROM information_schema.table_constraints AS tc
       JOIN information_schema.key_column_usage AS kcu
         ON tc.constraint_name = kcu.constraint_name
         AND tc.table_schema = kcu.table_schema
       JOIN information_schema.constraint_column_usage AS ccu
         ON ccu.constraint_name = tc.constraint_name
         AND ccu.constraint_schema = tc.constraint_schema
       WHERE tc.constraint_type = 'FOREIGN KEY'
         AND tc.table_schema = $1
         AND tc.table_name = $2
       ORDER BY kcu.column_name`,
      [container, table],
    );

    const incoming = await session.query(
      `SELECT DISTINCT
         kcu.table_schema,
         kcu.table_name,
         kcu.column_name,
         ccu.column_name AS referenced_column_name
       FROM information_schema.table_constraints AS tc
       JOIN information_schema.key_column_usage AS kcu
         ON tc.constraint_name = kcu.constraint_name
         AND tc.table_schema = kcu.table_schema
       JOIN information_schema.constraint_column_usage AS ccu
         ON ccu.constraint_name = tc.constraint_name
         AND ccu.constraint_schema = tc.constraint_schema
       WHERE tc.constraint_type = 'FOREIGN KEY'
         AND ccu.table_schema = $1
         AND ccu.table_name = $2
       ORDER BY kcu.table_schema, kcu.table_name, kcu.column_name`,
      [container, table],
    );

    const byConvention = await session.query(
      `SELECT c.column_name
       FROM information_schema.columns c
       WHERE c.table_schema = $1
         AND c.table_name = $2
         AND c.column_name LIKE '%\\_id' ESCAPE '\\'
         AND NOT EXISTS (
           SELECT 1
           FROM information_schema.table_constraints tc
           JOIN information_schema.key_column_usage kcu
             ON tc.constraint_name = kcu.constraint_name
             AND tc.table_schema = kcu.table_schema
           WHERE tc.constraint_type = 'PRIMARY KEY'
             AND tc.table_schema = c.table_schema
             AND tc.table_name = c.table_name
             AND kcu.column_name = c.column_name
         )
       ORDER BY c.ordinal_position`,
      [container, table],
    );

    return {
      container,
      table,
      outgoing:
        outgoing.kind === 'rows'
          ? outgoing.rows.map(
              (row) =>
                `${table}.${String(row['column_name'])} → ${String(row['referenced_table_schema'])}.${String(row['referenced_table_name'])}.${String(row['referenced_column_name'])}`,
            )
          : [],
      incoming:
        incoming.kind === 'rows'
          ? incoming.rows.map(
              (row) =>
                `${String(row['table_schema'])}.${String(row['table_name'])}.${String(row['column_name'])} → ${table}.${String(row['referenced_column_name'])}`,
            )
          : [],
      joinCandidates:
        byConvention.kind === 'rows' ? byConvention.rows.map((row) => String(row['column_name'])) : [],
    };
  },

  async profile(session: Session, target: ContainerTarget): Promise<TableProfile> {
    const { container, table } = resolveContainer(postgresqlDriver, session.connection, target);

    const tableInfo = await session.query(
      `SELECT c.reltuples AS estimated_rows
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r', 'p')`,
      [container, table],
    );
    if (tableInfo.kind !== 'rows' || tableInfo.rows.length === 0) {
      throw Object.assign(new Error(`relation "${container}.${table}" does not exist`), {
        code: '42P01',
        schema: container,
        table,
      });
    }

    const rawRows = tableInfo.rows[0]['estimated_rows'] == null ? null : Number(tableInfo.rows[0]['estimated_rows']);
    const estimatedRows = rawRows == null || rawRows < 0 ? null : Math.round(rawRows);

    const dateColumnsResult = await session.query(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = $1
         AND table_name = $2
         AND data_type IN ('date', 'timestamp without time zone', 'timestamp with time zone')
       ORDER BY ordinal_position`,
      [container, table],
    );
    const dateColumns =
      dateColumnsResult.kind === 'rows'
        ? dateColumnsResult.rows.map((row) => String(row['column_name']))
        : [];

    let dateRanges: TableProfile['dateRanges'] = [];
    if (dateColumns.length > 0) {
      const selects = dateColumns.map((column, idx) => {
        const quoted = quoteIdentifier(column);
        return `MIN(${quoted}) AS c${idx}_min, MAX(${quoted}) AS c${idx}_max`;
      });
      const ranges = await session.query(
        `SELECT ${selects.join(', ')} FROM ${quoteIdentifier(container)}.${quoteIdentifier(table)}`,
      );
      const row = ranges.kind === 'rows' ? ranges.rows[0] : undefined;
      dateRanges = dateColumns.map((column, idx) => ({
        column,
        min: row?.[`c${idx}_min`],
        max: row?.[`c${idx}_max`],
      }));
    }

    return {
      container,
      table,
      estimatedRows,
      dateRanges,
    };
  },
};
