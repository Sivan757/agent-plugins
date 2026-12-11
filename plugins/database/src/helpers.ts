import { scrubSecrets } from '@agent-plugins/config-center';

import {
  asEngineError,
  extractTableFromSql,
  resolveContainer,
  type ColumnInfo,
  type ContainerTarget,
  type Driver,
  type Session,
  type TableProfile,
  type TableRelationships,
} from './drivers/types.js';

export async function suggestTables(
  driver: Driver,
  session: Session,
  container: string | undefined,
  table: string,
): Promise<string[]> {
  const shortName = table.split('.').pop() || table;
  const fuzzy = shortName ? await driver.findTable(session, `%${shortName}%`).catch(() => []) : [];
  const candidates = fuzzy.length > 0 ? fuzzy : await driver.findTable(session, '%').catch(() => []);
  if (candidates.length === 0) return [];

  const sameContainer = container ? candidates.filter((c) => c.container === container) : [];
  const ordered = sameContainer.length > 0 ? sameContainer : candidates;
  return ordered.slice(0, 15).map((c) => `${c.container}.${c.table}`);
}

export async function extraContextForError(
  driver: Driver,
  session: Session | undefined,
  err: unknown,
  sql?: string,
): Promise<string[]> {
  if (!session) return [];
  const { code, message } = asEngineError(err);
  const detail = err as { schema?: string; table?: string };

  if (code === '42703' || code === 'ER_BAD_FIELD_ERROR') {
    const tableRef =
      (detail?.schema && detail?.table ? `${detail.schema}.${detail.table}` : detail?.table) ||
      extractTableFromSql(sql);
    if (!tableRef) return [];
    try {
      const cols = await driver.listColumns(session, { table: tableRef });
      if (cols.length > 0) {
        return [`Available columns in ${tableRef}: ${cols.map((c) => c.name).join(', ')}`];
      }
    } catch {
      // Ignore lookup failure; static error hints still apply.
    }
  }

  if (code === '42P01' || code === 'ER_NO_SUCH_TABLE') {
    const match = message.match(/Table '([^']+)'|\brelation\s+"([^"]+)"/i);
    const rawTable = match?.[1] || match?.[2] || extractTableFromSql(sql);
    if (rawTable) {
      try {
        const parts = rawTable.split('.');
        const container = parts.length === 2 ? parts[0] : undefined;
        const tbl = parts[parts.length - 1];
        const suggestions = await suggestTables(driver, session, container, tbl);
        if (suggestions.length > 0) {
          return [`Matching tables: ${suggestions.join(', ')}`];
        }
      } catch {
        // Ignore lookup failure.
      }
    }
  }

  return [];
}

export function formatErrorOutput(
  driver: Driver,
  err: unknown,
  context: { connection: string; sql?: string; password?: string },
  extra: string[] = [],
): string[] {
  const secrets = [context.password];
  const lines = driver.describeError(err, {
    connection: context.connection,
    sql: context.sql,
    secrets,
  });
  return [...lines, ...extra].map((line) => scrubSecrets(line, secrets));
}

export interface MissingTableDiagnostic {
  ok: false;
  container: string;
  table: string;
  errorLines: string[];
}

export interface ColumnsResult {
  ok: true;
  container: string;
  table: string;
  columns: ColumnInfo[];
}

export async function fetchColumnsOrDiagnose(
  driver: Driver,
  session: Session,
  connectionName: string,
  rawTarget: ContainerTarget,
): Promise<ColumnsResult | MissingTableDiagnostic> {
  const target = resolveContainer(driver, session.connection, rawTarget);
  const columns = await driver.listColumns(session, rawTarget);
  if (columns.length > 0) {
    return { ok: true, container: target.container, table: target.table, columns };
  }
  const suggestions = await suggestTables(driver, session, target.container, target.table);
  const errorLines = [`Error: Table "${target.container}.${target.table}" not found or has no columns.`];
  if (suggestions.length > 0) {
    errorLines.push(`Matching tables: ${suggestions.join(', ')}`);
  } else if (driver.capabilities.has('schemas')) {
    errorLines.push(`Hint: Check schemas with: database schemas ${connectionName}`);
  } else {
    errorLines.push(`Hint: Check databases with: database databases ${connectionName}`);
  }
  return { ok: false, container: target.container, table: target.table, errorLines };
}

export interface TableInspection {
  container: string;
  table: string;
  estimatedRows: number | null;
  columns: ColumnInfo[];
  relationships: {
    outgoing: string[];
    incoming: string[];
    joinCandidates: string[];
  };
  dateRanges: TableProfile['dateRanges'];
}

export async function inspectTableData(
  driver: Driver,
  session: Session,
  connectionName: string,
  tableArg: string,
): Promise<{ ok: true; inspection: TableInspection } | MissingTableDiagnostic> {
  const colResult = await fetchColumnsOrDiagnose(driver, session, connectionName, { table: tableArg });
  if (!colResult.ok) return colResult;

  const target = { container: colResult.container, table: colResult.table };
  const rels: TableRelationships = driver.relationships
    ? await driver.relationships(session, target)
    : { container: target.container, table: target.table, outgoing: [], incoming: [], joinCandidates: [] };
  const prof: TableProfile = driver.profile
    ? await driver.profile(session, target)
    : { container: target.container, table: target.table, estimatedRows: null, dateRanges: [] };

  return {
    ok: true,
    inspection: {
      container: target.container,
      table: target.table,
      estimatedRows: prof.estimatedRows,
      columns: colResult.columns,
      relationships: {
        outgoing: rels.outgoing,
        incoming: rels.incoming,
        joinCandidates: rels.joinCandidates,
      },
      dateRanges: prof.dateRanges,
    },
  };
}
