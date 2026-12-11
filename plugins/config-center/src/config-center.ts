#!/usr/bin/env node
/**
 * config-center CLI entry point.
 *
 * Security boundary: NEVER print plaintext config values or the cache path.
 * - `get`/`show` always print redacted output, with each value's length so a
 *   truncated paste is visible without the value ever being printed.
 * - `check` performs a non-blocking readiness & credential check without launching UI.
 * - `edit`/`init`/`form` launch the HTML UI (local HTTP server + React app).
 * - `run` executes a CLI with credentials injected as environment variables,
 *   as declared by a plugin spec file.
 * - No `set` command. No `--plaintext` flag. No `--debug` flag.
 */

import { Command, CommanderError } from 'commander';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { loadConfig, redactCachePath } from './config-store.js';
export { redactCachePath } from './config-store.js';
import { maskFully, redactStructure } from './redact.js';
import { launchUI } from './launch-ui.js';
import { openConfigUI } from './config-flow.js';
import { loadPluginSpec } from './plugin-spec.js';
import { checkEnvReadiness, runWithEnv, ChildExitError } from './bridge.js';
import { assessCredentials } from './verification.js';
import { PluginError } from './errors.js';

// Re-export CLIOutput so existing importers (and tests) keep compiling.
export type { CLIOutput } from './launch-ui.js';
import type { CLIOutput } from './launch-ui.js';

const defaultOutput: CLIOutput = {
  stdout: (s: string) => process.stdout.write(s),
  stderr: (s: string) => process.stderr.write(s),
};

/** Signals a non-zero exit code after output has already been written. */
class ExitCodeError extends Error {
  constructor(public readonly exitCode: number = 1) {
    super();
  }
}

const MAX_JSON_REDACT_DEPTH = 3;

function redactJsonValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return [];
    if (depth >= MAX_JSON_REDACT_DEPTH) {
      return `<array: ${value.length} item${value.length === 1 ? '' : 's'}>`;
    }
    return value.map((item) => redactJsonValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return {};
    if (depth >= MAX_JSON_REDACT_DEPTH) {
      return `<object: ${entries.length} key${entries.length === 1 ? '' : 's'}>`;
    }
    return Object.fromEntries(
      entries.map(([k, v]) => [k, redactJsonValue(v, depth + 1)]),
    );
  }
  return maskFully(String(value));
}

interface KeySummary {
  setKeys: string[];
  unsetKeys: string[];
  secretValues: string[];
}

function collectKeySummary(config: Record<string, unknown> | null): KeySummary {
  const setKeys: string[] = [];
  const unsetKeys: string[] = [];
  const secretPairs: Array<[string, string]> = [];

  if (!config) {
    return { setKeys, unsetKeys, secretValues: [] };
  }

  const walk = (path: string, current: unknown, depth: number): void => {
    if (current === null || current === undefined || current === '') {
      unsetKeys.push(path);
      return;
    }
    if (typeof current === 'number' || typeof current === 'boolean') {
      setKeys.push(path);
      return;
    }
    if (Array.isArray(current)) {
      if (current.length === 0) {
        unsetKeys.push(path);
        return;
      }
      if (depth >= MAX_JSON_REDACT_DEPTH) {
        setKeys.push(path);
        return;
      }
      current.forEach((item, index) => walk(`${path}[${index}]`, item, depth + 1));
      return;
    }
    if (typeof current === 'object') {
      const entries = Object.entries(current as Record<string, unknown>);
      if (entries.length === 0) {
        unsetKeys.push(path);
        return;
      }
      if (depth >= MAX_JSON_REDACT_DEPTH) {
        setKeys.push(path);
        return;
      }
      for (const [k, v] of entries) {
        walk(`${path}.${k}`, v, depth + 1);
      }
      return;
    }
    const text = String(current);
    setKeys.push(path);
    secretPairs.push([path, text]);
  };

  for (const [k, v] of Object.entries(config)) {
    walk(k, v, 0);
  }

  secretPairs.sort((a, b) => a[0].localeCompare(b[0]));
  return {
    setKeys,
    unsetKeys,
    secretValues: secretPairs.map(([, val]) => val),
  };
}

async function runGet(
  plugin: string,
  key: string | undefined,
  json: boolean,
  output: CLIOutput,
): Promise<void> {
  let config: Record<string, unknown> | null;
  try {
    config = await loadConfig<Record<string, unknown>>(plugin);
  } catch (err) {
    if (err instanceof PluginError && err.code === 'CONFIG_INVALID') {
      throw new PluginError(
        `Stored config for "${plugin}" is invalid JSON. Repair it via: config-center edit ${plugin}`,
        'CONFIG_INVALID',
      );
    }
    throw err;
  }

  if (json) {
    if (key === undefined) {
      output.stdout(
        `${JSON.stringify({
          plugin,
          configured: Boolean(config),
          values: config ? redactJsonValue(config) : {},
        })}\n`,
      );
      return;
    }
    const raw = config?.[key];
    const set = raw !== null && raw !== undefined && raw !== '';
    const payload: Record<string, unknown> = {
      plugin,
      key,
      set,
      value: redactJsonValue(raw),
    };
    if (typeof raw === 'string' && raw !== '') {
      payload.length = raw.length;
    }
    output.stdout(`${JSON.stringify(payload)}\n`);
    return;
  }

  if (key === undefined) {
    if (!config) {
      output.stdout('# no config\n');
      return;
    }
    for (const [k, v] of Object.entries(config)) {
      for (const line of redactStructure(k, v, { lengths: true })) {
        output.stdout(`${line}\n`);
      }
    }
    return;
  }

  for (const line of redactStructure(key, config?.[key], { lengths: true })) {
    output.stdout(`${line}\n`);
  }
}

async function runLaunchUI(
  plugin: string | undefined,
  specPath: string | undefined,
  output: CLIOutput,
): Promise<void> {
  const spec = specPath ? loadPluginSpec(resolve(specPath)) : undefined;
  if (spec && plugin && spec.plugin !== plugin) {
    throw new PluginError(
      `The spec file "${specPath}" stores its configuration under "${spec.plugin}", ` +
        `which does not match the plugin named on the command line ("${plugin}").`,
      'CONFIG_INVALID',
    );
  }
  const handle = launchUI(plugin, {
    spec: spec?.form,
    output,
    open: !process.env.CC_UI_NO_OPEN,
    timeoutMs: process.env.CC_UI_TIMEOUT_MS ? Number(process.env.CC_UI_TIMEOUT_MS) : undefined,
  });
  await handle.ready;
  await handle.done;
}

function buildProgram(
  output: CLIOutput,
  jsonMode = false,
  onCommanderErr?: (str: string) => void,
): Command {
  const program = new Command();

  program
    .name('config-center')
    .description(
      'Manage plugin credentials and env config. ' +
        'Reads are always redacted; edits require the HTML UI.',
    );

  // Route ALL commander output (errors, help, usage) through the I/O object
  // so tests can capture it without monkey-patching process.stdout/stderr.
  const configureCmd = (cmd: Command) => {
    cmd.configureOutput({
      writeOut: (str: string) => output.stdout(str),
      writeErr: (str: string) => {
        if (jsonMode && onCommanderErr) {
          onCommanderErr(str);
        } else {
          output.stderr(str);
        }
      },
    });
    // exitOverride must be applied to EACH subcommand, not just the parent.
    cmd.exitOverride();
  };

  configureCmd(program);

  program
    .command('get <plugin> [key]')
    .description('Print redacted config values (or KEY=<not set> if absent).')
    .option('--json', 'Output pure JSON with redacted values')
    .action(async (plugin: string, key?: string, options?: { json?: boolean }) => {
      await runGet(plugin, key, Boolean(options?.json), output);
    });

  program
    .command('check <plugin>')
    .description('Non-blocking check of stored config and required keys (exits non-zero if incomplete).')
    .option('--spec <file>', 'Plugin spec JSON declaring required keys')
    .option('--json', 'Output pure JSON status')
    .action(async (plugin: string, options: { spec?: string; json?: boolean }) => {
      const spec = options.spec ? loadPluginSpec(resolve(options.spec)) : undefined;
      if (spec && spec.plugin !== plugin) {
        throw new PluginError(
          `The spec file "${options.spec}" stores its configuration under "${spec.plugin}", ` +
            `which does not match the plugin named on the command line ("${plugin}").`,
          'CONFIG_INVALID',
        );
      }

      const config = await loadConfig<Record<string, unknown>>(plugin);
      const missingKeys = spec ? checkEnvReadiness(spec, config) : [];
      const { setKeys, unsetKeys, secretValues } = collectKeySummary(config);
      const assessment = assessCredentials(plugin, secretValues);

      let status: 'ready' | 'missing_keys' | 'no_config';
      if (!config) {
        status = 'no_config';
      } else if (spec) {
        status = missingKeys.length === 0 ? 'ready' : 'missing_keys';
      } else {
        status = setKeys.length > 0 ? 'ready' : 'missing_keys';
      }

      const next =
        status === 'ready'
          ? null
          : options.spec
            ? `config-center edit --spec ${options.spec} ${plugin}`
            : `config-center edit ${plugin}`;

      if (options.json) {
        output.stdout(
          `${JSON.stringify({
            plugin,
            status,
            configured: Boolean(config),
            keys: setKeys,
            unsetKeys,
            missingKeys,
            changedSinceVerification: assessment.changedSinceVerification,
            verifiedAt: assessment.verification?.verifiedAt ?? null,
            verificationSummary: status === 'no_config' ? null : assessment.summary,
            next,
          })}\n`,
        );
      } else {
        const lines = [`status: ${status}`];
        if (missingKeys.length > 0) {
          lines.push(`missing: ${missingKeys.join(', ')}`);
        }
        if (setKeys.length > 0) {
          lines.push(`keys: ${setKeys.join(', ')}`);
        }
        if (unsetKeys.length > 0 && missingKeys.length === 0) {
          lines.push(`unset: ${unsetKeys.join(', ')}`);
        }
        if (assessment.verification || status === 'ready') {
          lines.push(`verification: ${assessment.summary}`);
        }
        if (next) {
          lines.push(`next: ${next}`);
        }
        output.stdout(`${lines.join('\n')}\n`);
      }

      if (status !== 'ready') {
        throw new ExitCodeError(1);
      }
    });

  program
    .command('edit [plugin]')
    .description('Open the HTML UI to edit a plugin config. The sole modification path.')
    .option('--spec <file>', 'Plugin spec JSON declaring the structured form to render')
    .action(async (plugin?: string, options?: { spec?: string }) => {
      await runLaunchUI(plugin, options?.spec, output);
    });

  program
    .command('run <plugin> [args...]')
    .description('Run a spec command with stored credentials injected as env vars.')
    .requiredOption('--spec <file>', 'Plugin spec JSON declaring form, command and env mapping')
    .allowUnknownOption()
    .action(async (plugin: string, args: string[], options: { spec: string }) => {
      const spec = loadPluginSpec(resolve(options.spec));
      if (spec.plugin !== plugin) {
        throw new PluginError(
          `The spec file "${options.spec}" stores its configuration under "${spec.plugin}", ` +
            `which does not match the plugin named on the command line ("${plugin}").`,
          'CONFIG_INVALID',
        );
      }
      const { exitCode } = await runWithEnv(spec, { args, output });
      if (exitCode !== 0) {
        throw new ChildExitError(exitCode, spec.command as string);
      }
    });

  // Hidden backward-compatibility commands / aliases.
  program
    .command('show <plugin>', { hidden: true })
    .description('Print all top-level keys redacted.')
    .option('--json', 'Output pure JSON with redacted values')
    .action(async (plugin: string, options?: { json?: boolean }) => {
      await runGet(plugin, undefined, Boolean(options?.json), output);
    });

  program
    .command('init [plugin]', { hidden: true })
    .description('Bootstrap a plugin config directory and open the HTML UI.')
    .option('--spec <file>', 'Plugin spec JSON declaring the structured form to render')
    .action(async (plugin?: string, options?: { spec?: string }) => {
      await runLaunchUI(plugin, options?.spec, output);
    });

  program
    .command('form <plugin>', { hidden: true })
    .description('Open the structured form a spec file declares and wait for the user to save.')
    .option('--spec <file>', 'Plugin spec JSON declaring the structured form to render')
    .action(async (plugin: string, options: { spec?: string }) => {
      const spec = options.spec ? loadPluginSpec(resolve(options.spec)) : undefined;
      if (spec && spec.plugin !== plugin) {
        throw new PluginError(
          `The spec file "${options.spec}" stores its configuration under "${spec.plugin}", ` +
            `which does not match the plugin named on the command line ("${plugin}").`,
          'CONFIG_INVALID',
        );
      }
      const { saved } = await openConfigUI(plugin, {
        spec: spec?.form,
        intent: spec ? 'create' : 'edit',
        reason: spec?.reason,
        output,
      });
      output.stderr(
        saved
          ? `[${plugin}] Configuration saved.\n`
          : `[${plugin}] Nothing was saved; the form closed without a save.\n`,
      );
    });

  // Apply configureOutput + exitOverride to each subcommand so their errors
  // go through the I/O object and throw instead of calling process.exit.
  for (const cmd of program.commands) {
    configureCmd(cmd);
  }

  return program;
}



/**
 * Entry point for programmatic invocation and tests.
 * Returns the exit code (0 on success, 1 on error) without calling process.exit.
 */
export async function main(argv: string[], output: CLIOutput = defaultOutput): Promise<number> {
  const jsonMode = argv.includes('--json');
  let commanderErr = '';
  const program = buildProgram(output, jsonMode, (s) => {
    commanderErr += s;
  });

  try {
    await program.parseAsync(argv, { from: 'user' });
    return 0;
  } catch (err) {
    if (err instanceof ExitCodeError) {
      return err.exitCode;
    }
    if (err instanceof ChildExitError) {
      return err.exitCode;
    }
    if (err instanceof CommanderError) {
      const exitCode = typeof err.exitCode === 'number' ? err.exitCode : 1;
      if (exitCode === 0) return 0;
      if (jsonMode) {
        const msg = (commanderErr || err.message).replace(/^error:\s*/i, '').trim();
        output.stdout(`${JSON.stringify({ ok: false, code: 'INVALID_ARGS', error: redactCachePath(msg) })}\n`);
      }
      return exitCode;
    }
    const raw = String((err as Error)?.message ?? err);
    const safe = redactCachePath(raw);
    const code = err instanceof PluginError ? err.code : 'ERROR';
    if (jsonMode) {
      output.stdout(`${JSON.stringify({ ok: false, code, error: safe })}\n`);
    } else {
      output.stderr(`${safe}\n`);
    }
    return 1;
  }
}

// Run when invoked directly (not when imported by tests or other modules).
try {
  if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main(process.argv.slice(2))
      .then((code) => process.exit(code))
      .catch(() => process.exit(1));
  }
} catch {
  // Not invoked directly (e.g. imported by a test or another module).
}
