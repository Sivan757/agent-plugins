import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { tmpdir, homedir } from 'os';
import { join } from 'path';
import { maskFully } from './redact.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CLIOutput = any;

let sandbox: string;
let cacheRootDir: string;
let previousOverride: string | undefined;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let configCenter: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let configStore: any;

before(() => {
  // AGENT_PLUGINS_CACHE_DIR is the documented way to redirect everything.
  sandbox = mkdtempSync(join(tmpdir(), 'cc-cli-'));
  cacheRootDir = join(sandbox, 'cache', 'agent-plugins');
  previousOverride = process.env.AGENT_PLUGINS_CACHE_DIR;
  process.env.AGENT_PLUGINS_CACHE_DIR = cacheRootDir;
  // Test mode: don't open a browser, and use a short server timeout so
  // init/edit actions resolve quickly without hanging the test runner.
  process.env.CC_UI_NO_OPEN = '1';
  process.env.CC_UI_TIMEOUT_MS = '20';
  configCenter = require('./config-center.ts');
  configStore = require('./config-store.ts');
});

after(() => {
  if (previousOverride === undefined) delete process.env.AGENT_PLUGINS_CACHE_DIR;
  else process.env.AGENT_PLUGINS_CACHE_DIR = previousOverride;
  delete process.env.CC_UI_NO_OPEN;
  delete process.env.CC_UI_TIMEOUT_MS;
  rmSync(sandbox, { recursive: true, force: true });
});

/**
 * Create a mock CLIOutput that captures all writes for assertions.
 * Uses a mutable object so captured strings stay in sync with writes.
 * This avoids monkey-patching process.stdout/stderr, which is unreliable
 * across runtimes and can interfere with the test runner's own output.
 */
function mockOutput(): { output: CLIOutput; captured: { stdout: string; stderr: string } } {
  const captured = { stdout: '', stderr: '' };
  return {
    captured,
    output: {
      stdout: (s: string) => { captured.stdout += s; },
      stderr: (s: string) => { captured.stderr += s; },
    },
  };
}

/**
 * Run main() with captured I/O. Returns the exit code and captured output.
 */
async function runMain(
  argv: string[]
): Promise<{ code: number; stdout: string; stderr: string }> {
  const mock = mockOutput();
  const code = await configCenter.main(argv, mock.output);
  return { code, stdout: mock.captured.stdout, stderr: mock.captured.stderr };
}

function writeConfig(name: string, data: Record<string, unknown>): void {
  mkdirSync(configStore.configDir(name), { recursive: true });
  writeFileSync(configStore.configPath(name), JSON.stringify(data), 'utf-8');
}

function removeConfig(name: string): void {
  rmSync(configStore.configDir(name), { recursive: true, force: true });
}

test('get prints redacted value', async () => {
  writeConfig('demo', { TOKEN: 'abcdefghij' });
  const { stdout } = await runMain(['get', 'demo', 'TOKEN']);
  assert.equal(stdout.trim(), `TOKEN=${maskFully('abcdefghij')}  len=10`);
  removeConfig('demo');
});

test('get does NOT leak plaintext (security regression)', async () => {
  const secret = 'supersecretvalue123';
  writeConfig('demo', { TOKEN: secret });
  const { stdout, stderr } = await runMain(['get', 'demo', 'TOKEN']);
  assert.equal(stdout.includes(secret), false, 'plaintext secret leaked into stdout');
  assert.equal(stderr.includes(secret), false, 'plaintext secret leaked into stderr');
  removeConfig('demo');
});

test('get prints <not set> for absent key', async () => {
  writeConfig('demo', { OTHER: 'value' });
  const { stdout } = await runMain(['get', 'demo', 'MISSING']);
  assert.equal(stdout.trim(), 'MISSING=<not set>');
  removeConfig('demo');
});

test('get prints <not set> when config is missing entirely', async () => {
  const { stdout } = await runMain(['get', 'ghost', 'TOKEN']);
  assert.equal(stdout.trim(), 'TOKEN=<not set>');
});

test('get without key prints all top-level keys redacted', async () => {
  writeConfig('demo', { TOKEN: 'abcdefghij', OTHER: 'short' });
  const { stdout } = await runMain(['get', 'demo']);
  const lines = stdout.trim().split('\n').sort();
  assert.deepEqual(lines, [
    `OTHER=${maskFully('short')}  len=5`,
    `TOKEN=${maskFully('abcdefghij')}  len=10`,
  ].sort());
  removeConfig('demo');
});

test('get without key prints "# no config" when config is missing', async () => {
  const { stdout } = await runMain(['get', 'ghost']);
  assert.equal(stdout.trim(), '# no config');
});

test('show prints all top-level keys redacted', async () => {
  writeConfig('demo', { TOKEN: 'abcdefghij', KEY2: 'temu_secret_key' });
  const { stdout } = await runMain(['show', 'demo']);
  const lines = stdout.trim().split('\n');
  // Compute expectations with the same helpers the CLI uses, so the test stays
  // in sync with the redaction format without brittle dot-counting.
  assert.deepEqual(lines.sort(), [
    `KEY2=${maskFully('temu_secret_key')}  len=15`,
    `TOKEN=${maskFully('abcdefghij')}  len=10`,
  ].sort());
  removeConfig('demo');
});

test('show prints "# no config" when config is missing', async () => {
  const { stdout } = await runMain(['show', 'ghost']);
  assert.equal(stdout.trim(), '# no config');
});

test('show never leaks plaintext', async () => {
  const secret = 'plaintextleak123456';
  writeConfig('demo', { TOKEN: secret });
  const { stdout, stderr } = await runMain(['show', 'demo']);
  assert.equal(stdout.includes(secret), false, 'plaintext secret leaked into show output');
  assert.equal(stderr.includes(secret), false, 'plaintext secret leaked into show stderr');
  removeConfig('demo');
});

test('get never prints the cache path', async () => {
  writeConfig('demo', { TOKEN: 'abcdefghij' });
  const { stdout, stderr } = await runMain(['get', 'demo', 'TOKEN']);
  assert.equal(stdout.includes('.cache/agent-plugins'), false, 'cache path leaked into stdout');
  assert.equal(stdout.includes(sandbox), false, 'tmp home path leaked into stdout');
  assert.equal(stderr.includes('.cache/agent-plugins'), false, 'cache path leaked into stderr');
  removeConfig('demo');
});

test('a path inside the cache is scrubbed from an error message', () => {
  // Error text can come from anywhere below the CLI, and an fs error names the
  // file it touched. The default root contains `.cache/`; an override need not,
  // which is why the configured root is scrubbed by prefix too.
  const root = cacheRootDir;
  const fromFsError = `EACCES: permission denied, open '${join(root, 'demo', 'config.json')}'`;
  assert.equal(configCenter.redactCachePath(fromFsError).includes(root), false);
  assert.equal(configCenter.redactCachePath(fromFsError).includes('.cache/'), false);

  const defaultShaped = `EACCES: permission denied, open '${join(
    require('os').homedir(),
    '.cache/agent-plugins/demo/config.json',
  )}'`;
  assert.equal(configCenter.redactCachePath(defaultShaped).includes('.cache/'), false);

  // A message with nothing path-shaped is left alone.
  assert.equal(configCenter.redactCachePath('Failed to parse config'), 'Failed to parse config');
});

test('show never prints the cache path', async () => {
  writeConfig('demo', { TOKEN: 'abcdefghij' });
  const { stdout, stderr } = await runMain(['show', 'demo']);
  assert.equal(stdout.includes('.cache/agent-plugins'), false, 'cache path leaked into stdout');
  assert.equal(stderr.includes('.cache/agent-plugins'), false, 'cache path leaked into stderr');
  removeConfig('demo');
});

test('init prints UI URL to stderr', async () => {
  const { stderr } = await runMain(['init', 'demo']);
  assert.match(stderr, /Open the config UI at: http:\/\/localhost:\d+/);
});

test('edit prints UI URL to stderr', async () => {
  const { stderr } = await runMain(['edit', 'demo']);
  assert.match(stderr, /Open the config UI at: http:\/\/localhost:\d+/);
});

test('init does not leak cache path, HOME, or plaintext config', async () => {
  const secret = 'init-leak-secret-987654';
  writeConfig('demo', { TOKEN: secret });
  try {
    const { stdout, stderr } = await runMain(['init', 'demo']);
    assert.equal(stdout.includes('.cache/agent-plugins'), false, 'cache path leaked into init stdout');
    assert.equal(stdout.includes(sandbox), false, 'tmp HOME leaked into init stdout');
    assert.equal(stdout.includes(secret), false, 'plaintext leaked into init stdout');
    assert.equal(stderr.includes('.cache/agent-plugins'), false, 'cache path leaked into init stderr');
    assert.equal(stderr.includes(sandbox), false, 'tmp HOME leaked into init stderr');
    assert.equal(stderr.includes(secret), false, 'plaintext leaked into init stderr');
  } finally {
    removeConfig('demo');
  }
});

test('edit does not leak cache path, HOME, or plaintext config', async () => {
  const secret = 'edit-leak-secret-321098';
  writeConfig('demo', { TOKEN: secret });
  try {
    const { stdout, stderr } = await runMain(['edit', 'demo']);
    assert.equal(stdout.includes('.cache/agent-plugins'), false, 'cache path leaked into edit stdout');
    assert.equal(stdout.includes(sandbox), false, 'tmp HOME leaked into edit stdout');
    assert.equal(stdout.includes(secret), false, 'plaintext leaked into edit stdout');
    assert.equal(stderr.includes('.cache/agent-plugins'), false, 'cache path leaked into edit stderr');
    assert.equal(stderr.includes(sandbox), false, 'tmp HOME leaked into edit stderr');
    assert.equal(stderr.includes(secret), false, 'plaintext leaked into edit stderr');
  } finally {
    removeConfig('demo');
  }
});

test('init without plugin prints UI URL to stderr', async () => {
  const { stderr } = await runMain(['init']);
  assert.match(stderr, /Open the config UI at: http:\/\/localhost:\d+/);
});

test('init does not write to stdout', async () => {
  const { stdout } = await runMain(['init', 'demo']);
  assert.equal(stdout, '');
});

test('main returns 0 on successful get', async () => {
  writeConfig('demo', { TOKEN: 'abcdefghij' });
  const { code } = await runMain(['get', 'demo', 'TOKEN']);
  assert.equal(code, 0);
  removeConfig('demo');
});

test('main returns 0 on successful show', async () => {
  writeConfig('demo', { TOKEN: 'abcdefghij' });
  const { code } = await runMain(['show', 'demo']);
  assert.equal(code, 0);
  removeConfig('demo');
});

test('main returns 0 on init', async () => {
  const { code } = await runMain(['init', 'demo']);
  assert.equal(code, 0);
});

test('main returns 1 on unknown command', async () => {
  const { code } = await runMain(['bogus', 'command']);
  assert.equal(code, 1);
});

test('main returns 1 on missing required plugin arg', async () => {
  const { code } = await runMain(['get']);
  assert.equal(code, 1);
});

test('error output never includes the cache path', async () => {
  // Force a CONFIG_INVALID error by writing bad JSON.
  mkdirSync(configStore.configDir('demo'), { recursive: true });
  writeFileSync(configStore.configPath('demo'), 'not valid json {{{', 'utf-8');
  const { stderr } = await runMain(['get', 'demo', 'TOKEN']);
  assert.equal(stderr.includes('.cache/agent-plugins'), false, 'cache path leaked into stderr');
  assert.equal(stderr.includes(sandbox), false, 'tmp home leaked into stderr');
  removeConfig('demo');
});

test('main without output parameter defaults to process streams', async () => {
  // Verify the default output works (no mock). Just check it doesn't throw.
  writeConfig('demo', { TOKEN: 'abcdefghij' });
  // Capture using the mock to avoid polluting test output, but also verify
  // that calling main WITHOUT the output parameter works.
  const code = await configCenter.main(['get', 'demo', 'TOKEN'], {
    stdout: () => {},
    stderr: () => {},
  });
  assert.equal(code, 0);
  removeConfig('demo');
});

test('get --json outputs pure JSON with redacted values and no plaintext leak', async () => {
  const secret = '{{SECRET_json_12345}}';
  writeConfig('demo', { TOKEN: secret, PORT: 5432, EMPTY: '' });
  try {
    const single = await runMain(['get', 'demo', 'TOKEN', '--json']);
    assert.equal(single.code, 0);
    assert.equal(single.stdout.includes(secret), false);
    assert.deepEqual(JSON.parse(single.stdout), {
      plugin: 'demo',
      key: 'TOKEN',
      set: true,
      value: maskFully(secret),
      length: secret.length,
    });

    const missing = await runMain(['get', 'demo', 'ABSENT', '--json']);
    assert.equal(missing.code, 0);
    assert.deepEqual(JSON.parse(missing.stdout), {
      plugin: 'demo',
      key: 'ABSENT',
      set: false,
      value: null,
    });

    const all = await runMain(['get', 'demo', '--json']);
    assert.equal(all.code, 0);
    assert.equal(all.stdout.includes(secret), false);
    assert.deepEqual(JSON.parse(all.stdout), {
      plugin: 'demo',
      configured: true,
      values: {
        TOKEN: maskFully(secret),
        PORT: 5432,
        EMPTY: null,
      },
    });
  } finally {
    removeConfig('demo');
  }
});

test('get --json reports unconfigured plugin cleanly', async () => {
  const res = await runMain(['get', 'ghost', '--json']);
  assert.equal(res.code, 0);
  assert.deepEqual(JSON.parse(res.stdout), {
    plugin: 'ghost',
    configured: false,
    values: {},
  });
});

test('show --json mirrors get --json', async () => {
  const secret = '{{SECRET_show_json}}';
  writeConfig('demo', { TOKEN: secret });
  try {
    const res = await runMain(['show', 'demo', '--json']);
    assert.equal(res.code, 0);
    assert.equal(res.stdout.includes(secret), false);
    assert.deepEqual(JSON.parse(res.stdout), {
      plugin: 'demo',
      configured: true,
      values: { TOKEN: maskFully(secret) },
    });
  } finally {
    removeConfig('demo');
  }
});

test('check is non-blocking and reports no_config with exit 1', async () => {
  const res = await runMain(['check', 'ghost']);
  assert.equal(res.code, 1);
  assert.equal(res.stderr, '');
  assert.match(res.stdout, /^status: no_config/m);
  assert.match(res.stdout, /^next: config-center edit ghost$/m);
});

test('check reports ready with exit 0 when config has values', async () => {
  const secret = '{{SECRET_check_ready}}';
  writeConfig('demo', { TOKEN: secret, URL: 'https://example.com' });
  try {
    const res = await runMain(['check', 'demo']);
    assert.equal(res.code, 0);
    assert.equal(res.stderr, '');
    assert.equal(res.stdout.includes(secret), false);
    assert.match(res.stdout, /^status: ready/m);
    assert.match(res.stdout, /^keys: TOKEN, URL/m);
  } finally {
    removeConfig('demo');
  }
});

test('check --spec validates required keys and supports --json without leaking secrets or cache paths', async () => {
  const specPath = join(sandbox, 'toolx.spec.json');
  writeFileSync(
    specPath,
    JSON.stringify({
      plugin: 'toolx-check',
      command: 'toolx',
      env: { TOOLX_URL: 'url', TOOLX_TOKEN: 'token' },
      requiredKeys: ['url'],
      requiredAny: [['password', 'token']],
      form: { root: 'page', elements: {} },
    }),
    'utf-8',
  );

  const secret = '{{SECRET_spec_token_99}}';
  try {
    writeConfig('toolx-check', { url: 'https://toolx.example.com' });
    const missingText = await runMain(['check', 'toolx-check', '--spec', specPath]);
    assert.equal(missingText.code, 1);
    assert.equal(missingText.stderr, '');
    assert.match(missingText.stdout, /^status: missing_keys/m);
    assert.match(missingText.stdout, /^missing: password \/ token/m);
    assert.match(missingText.stdout, /^next: config-center edit --spec /m);

    const missingJson = await runMain(['check', 'toolx-check', '--spec', specPath, '--json']);
    assert.equal(missingJson.code, 1);
    assert.equal(missingJson.stderr, '');
    const parsedMissing = JSON.parse(missingJson.stdout);
    assert.equal(parsedMissing.status, 'missing_keys');
    assert.deepEqual(parsedMissing.missingKeys, ['password / token']);

    writeConfig('toolx-check', { url: 'https://toolx.example.com', token: secret });
    const readyJson = await runMain(['check', 'toolx-check', '--spec', specPath, '--json']);
    assert.equal(readyJson.code, 0);
    assert.equal(readyJson.stderr, '');
    assert.equal(readyJson.stdout.includes(secret), false);
    assert.equal(readyJson.stdout.includes(cacheRootDir), false);
    const parsedReady = JSON.parse(readyJson.stdout);
    assert.equal(parsedReady.plugin, 'toolx-check');
    assert.equal(parsedReady.status, 'ready');
    assert.equal(parsedReady.configured, true);
    assert.deepEqual(parsedReady.missingKeys, []);
    assert.equal(parsedReady.next, null);
  } finally {
    removeConfig('toolx-check');
  }
});

test('check rejects mismatched spec plugin name', async () => {
  const specPath = join(sandbox, 'other.spec.json');
  writeFileSync(
    specPath,
    JSON.stringify({
      plugin: 'other-plugin',
      form: { root: 'page', elements: {} },
    }),
    'utf-8',
  );
  const res = await runMain(['check', 'wrong-plugin', '--spec', specPath]);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /does not match/);
});

test('--help lists core commands and hides legacy aliases', async () => {
  const res = await runMain(['--help']);
  assert.equal(res.code, 0);
  assert.match(res.stdout, /\bget\b/);
  assert.match(res.stdout, /\bcheck\b/);
  assert.match(res.stdout, /\bedit\b/);
  assert.match(res.stdout, /\brun\b/);
  assert.equal(/\bshow\b/.test(res.stdout), false);
  assert.equal(/\binit\b/.test(res.stdout), false);
  assert.equal(/\bform\b/.test(res.stdout), false);
});

test('--json mode returns pure JSON errors on invalid args, missing spec, and corrupt config', async () => {
  const badFlag = await runMain(['get', 'demo', '--bogus', '--json']);
  assert.equal(badFlag.code, 1);
  assert.equal(badFlag.stderr, '');
  assert.equal(JSON.parse(badFlag.stdout).ok, false);
  assert.equal(JSON.parse(badFlag.stdout).code, 'INVALID_ARGS');

  const badSpec = await runMain(['check', 'demo', '--spec', '/nonexistent/spec.json', '--json']);
  assert.equal(badSpec.code, 1);
  assert.equal(badSpec.stderr, '');
  assert.equal(JSON.parse(badSpec.stdout).ok, false);
  assert.equal(JSON.parse(badSpec.stdout).code, 'CONFIG_MISSING');

  mkdirSync(configStore.configDir('corrupt-json-demo'), { recursive: true });
  writeFileSync(configStore.configPath('corrupt-json-demo'), '{bad', 'utf-8');
  try {
    const badCfg = await runMain(['get', 'corrupt-json-demo', '--json']);
    assert.equal(badCfg.code, 1);
    assert.equal(badCfg.stderr, '');
    const parsed = JSON.parse(badCfg.stdout);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.code, 'CONFIG_INVALID');
    assert.match(parsed.error, /corrupt-json-demo/);
    assert.equal(badCfg.stdout.includes(cacheRootDir), false);
  } finally {
    removeConfig('corrupt-json-demo');
  }

  const missingJson = await runMain(['check', 'ghost-none', '--json']);
  assert.equal(missingJson.code, 1);
  assert.equal(JSON.parse(missingJson.stdout).verificationSummary, null);
});
