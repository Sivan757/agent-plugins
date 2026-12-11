import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_COL_WIDTH,
  DEFAULT_ROW_LIMIT,
  assertWriteAllowed,
  WRITE_STATEMENT_PATTERN,
  formatCSV,
  formatTable,
  renderRows,
  resolveQueryOptions,
  truncate,
} from './sql-output.ts';

test('truncate renders null as NULL and elides long values', () => {
  assert.equal(truncate(null, 40), 'NULL');
  assert.equal(truncate(undefined, 40), 'NULL');
  assert.equal(truncate('short', 40), 'short');
  assert.equal(truncate('x'.repeat(50), 10), `${'x'.repeat(7)}...`);
});

test('formatCSV escapes separators and quotes', () => {
  const rows = [{ a: 'plain', b: 'has,comma', c: 'has"quote' }];
  assert.equal(formatCSV(rows, DEFAULT_COL_WIDTH), 'a,b,c\nplain,"has,comma","has""quote"');
});

test('formatTable pads every column to the widest cell', () => {
  const rows = [
    { id: 1, name: 'ab' },
    { id: 2, name: 'cdef' },
  ];
  const lines = formatTable(rows, DEFAULT_COL_WIDTH).split('\n');
  assert.equal(lines.length, 6);
  assert.equal(lines[0], '+----+------+');
  assert.equal(lines[1], '| id | name |');
  assert.equal(lines[3], '| 1  | ab   |');
  assert.equal(lines[4], '| 2  | cdef |');
});

test('formatTable clamps a wide column to --col-width', () => {
  const rows = [{ long: 'x'.repeat(30) }];
  const header = formatTable(rows, 10).split('\n')[1];
  assert.equal(header, `| ${'long'.padEnd(10)} |`);
});

test('resolveQueryOptions parses params, limit and width', () => {
  const resolved = resolveQueryOptions({
    format: 'json',
    params: '[1,"two"]',
    limit: '5',
    colWidth: '12',
  });
  assert.deepEqual(resolved, { format: 'json', params: [1, 'two'], rowLimit: 5, colWidth: 12 });
});

test('resolveQueryOptions defaults to no params', () => {
  const resolved = resolveQueryOptions({
    format: 'csv',
    limit: String(DEFAULT_ROW_LIMIT),
    colWidth: String(DEFAULT_COL_WIDTH),
  });
  assert.deepEqual(resolved.params, []);
});

test('renderRows prints the summary line and truncates at the row limit', () => {
  const printed: string[] = [];
  const original = console.log;
  console.log = (line?: unknown) => {
    printed.push(String(line));
  };
  try {
    renderRows([{ a: 1 }, { a: 2 }, { a: 3 }], { format: 'csv', rowLimit: 2, colWidth: DEFAULT_COL_WIDTH });
  } finally {
    console.log = original;
  }

  assert.equal(printed[0], 'a\n1\n2');
  assert.equal(printed[1], '(2 of 3 rows shown, use --limit=0 for all)');
});

test('renderRows reports an empty result set', () => {
  const printed: string[] = [];
  const original = console.log;
  console.log = (line?: unknown) => {
    printed.push(String(line));
  };
  try {
    renderRows([], { format: 'csv', rowLimit: DEFAULT_ROW_LIMIT, colWidth: DEFAULT_COL_WIDTH });
  } finally {
    console.log = original;
  }

  assert.deepEqual(printed, ['(empty result set)']);
});

test('DEFAULT_ROW_LIMIT is 20', () => {
  assert.equal(DEFAULT_ROW_LIMIT, 20);
});

test('renderRows outputs pure valid JSON without trailing prose', () => {
  const capture = (rows: Record<string, unknown>[], rowLimit = DEFAULT_ROW_LIMIT): string[] => {
    const printed: string[] = [];
    const original = console.log;
    console.log = (line?: unknown) => {
      printed.push(String(line));
    };
    try {
      renderRows(rows, { format: 'json', rowLimit, colWidth: DEFAULT_COL_WIDTH });
    } finally {
      console.log = original;
    }
    return printed;
  };

  const empty = capture([]);
  assert.equal(empty.length, 1);
  assert.deepEqual(JSON.parse(empty[0]), { rows: [], totalRows: 0, truncated: false });

  const truncated = capture([{ id: 1 }, { id: 2 }, { id: 3 }], 2);
  assert.equal(truncated.length, 1);
  assert.deepEqual(JSON.parse(truncated[0]), {
    rows: [{ id: 1 }, { id: 2 }],
    totalRows: 3,
    truncated: true,
  });
});

test('renderRows prints (empty) for empty compact output', () => {
  const printed: string[] = [];
  const original = console.log;
  console.log = (line?: unknown) => {
    printed.push(String(line));
  };
  try {
    renderRows([], { format: 'compact', rowLimit: DEFAULT_ROW_LIMIT, colWidth: DEFAULT_COL_WIDTH });
  } finally {
    console.log = original;
  }
  assert.deepEqual(printed, ['(empty)']);
});

test('WRITE_STATEMENT_PATTERN matches data-modifying statements, comments, and write CTEs only', () => {
  for (const sql of [
    'INSERT INTO t VALUES (1)',
    '  delete from t',
    'DROP TABLE t',
    'ALTER TABLE t ADD c int',
    'truncate t',
    'REPLACE INTO t VALUES (1)',
    'MERGE INTO t USING s ON t.id = s.id WHEN MATCHED THEN UPDATE SET a = 1',
    'CALL my_proc()',
    'GRANT SELECT ON t TO reader',
    'REVOKE SELECT ON t FROM reader',
    '-- leading comment\nINSERT INTO t VALUES (1)',
    '/* block\n   comment */ UPDATE t SET a = 1',
    '/* c1 */ -- c2\nDELETE FROM t',
    'WITH cte AS (SELECT 1) INSERT INTO t SELECT * FROM cte',
    'WITH cte AS (SELECT 1) UPDATE t SET a = 1',
    'WITH cte AS (SELECT 1) DELETE FROM t',
    'WITH cte AS (SELECT 1) MERGE INTO t USING s ON t.id = s.id WHEN NOT MATCHED THEN INSERT (id) VALUES (s.id)',
    'WITH deleted AS (DELETE FROM t RETURNING *) SELECT * FROM deleted',
  ]) {
    assert.ok(WRITE_STATEMENT_PATTERN.test(sql), `expected a match: ${sql}`);
  }
  for (const sql of [
    'SELECT * FROM t',
    '-- comment\nSELECT * FROM t',
    '/* block */ WITH x AS (SELECT 1) SELECT * FROM x',
    'WITH x AS (SELECT updated_at, is_deleted FROM t) SELECT * FROM x',
    'SHOW TABLES',
  ]) {
    assert.equal(WRITE_STATEMENT_PATTERN.test(sql), false, `expected no match: ${sql}`);
  }
});

test('resolveQueryOptions rejects non-array --params and invalid --col-width', () => {
  const errors: Array<{ msg: string; code: string }> = [];
  const fail = (msg: string, code: string): never => {
    errors.push({ msg, code });
    throw new Error(msg);
  };
  assert.throws(() =>
    resolveQueryOptions({ format: 'compact', params: '{"a":1}', limit: '20', colWidth: '40' }, fail),
    /JSON array/,
  );
  assert.throws(() =>
    resolveQueryOptions({ format: 'compact', limit: '20', colWidth: '0' }, fail),
    /positive integer/,
  );
  assert.throws(() =>
    resolveQueryOptions({ format: 'compact', limit: '20', colWidth: 'abc' }, fail),
    /positive integer/,
  );
  assert.equal(errors[0]?.code, 'INVALID_PARAMS');
  assert.equal(errors[1]?.code, 'INVALID_COL_WIDTH');
});

test('assertWriteAllowed ignores SQL write keywords inside single-quoted string literals', () => {
  const sql = "WITH cte AS (SELECT * FROM logs) SELECT * FROM cte WHERE action = 'delete'";
  assert.doesNotThrow(() =>
    assertWriteAllowed(sql, false, (msg) => {
      throw new Error(msg);
    }),
  );
});
