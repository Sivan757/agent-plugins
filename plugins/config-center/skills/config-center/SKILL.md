---
name: config-center
description: >-
  Manage plugin credentials and environment configuration safely without exposing
  plaintext. Use when checking, setting up, or editing credentials for any
  plugin (such as database), when a plugin reports missing credentials, or when
  an external CLI needs structured form input and env-var injection.
---

# Config Center

Redacted credential inspection, human-only browser UI editing, and `--spec` env injection for external CLIs.

## Setup

```bash
PLUGIN_ROOT="${CLAUDE_PLUGIN_ROOT:?CLAUDE_PLUGIN_ROOT is not set}"
CC_BIN="$PLUGIN_ROOT/dist/config-center.mjs"
```

## Security & UI Rules

- **Never** read or list files under `~/.cache/agent-plugins/`, echo the cache path, ask users to paste secrets in chat, or pass secrets via CLI flags / `export` / interactive login prompts.
- **Reads are always redacted** (`get`, `check`) — you see key existence, masked length, and verification status, never plaintext.
- **Edits are human-only via the browser form**: whenever configuration is missing, incomplete, or needs viewing/changing, launch `edit` (or `<plugin> config --ui`) yourself as a **background task** (`AGENT_PLUGINS_NO_BROWSER=1` disables browser launch; `AGENT_PLUGINS_UI_TIMEOUT_MS` overrides the 5-minute timeout), then re-check after the user saves.

## Commands

### `check <plugin> [--spec <file>] [--json]`
Non-blocking readiness check (never launches the UI). Reports `status` (`ready` | `missing_keys` | `no_config`), present/missing keys, verification summary, and next command; exits `0` only when ready.

```bash
node "$CC_BIN" check database
node "$CC_BIN" check <plugin> --spec <spec-file> --json
```

### `get <plugin> [key] [--json]`
Prints redacted values (`KEY=••••  len=N` or `<not set>`), or `# no config` if absent. Pass `--json` for structured output.

```bash
node "$CC_BIN" get database
node "$CC_BIN" get database connections
```

### `edit [plugin] [--spec <file>]`
Opens the browser config form pre-filled with stored values (run in the background). Prints `Open the config UI at: http://localhost:<port>` to stderr and waits for save or timeout.

### `run --spec <file> <plugin> [args...]`
Injects stored values as env vars into the child process and executes the spec's command. On first run with missing required keys, opens the form automatically and continues after save.

## Spec Files & Workflows

- **Plugin reports missing config**: run `check <plugin>` (or `get <plugin> <key>`) to confirm, launch `edit <plugin>` in the background telling the user what is missing, then re-run `check` before retrying.
- **External CLI with `--spec`**: run `check <plugin> --spec <file>` or `run --spec <file> <plugin> [args...]`.
- **Authoring a spec file**: copy `${CLAUDE_PLUGIN_ROOT}/examples/toolx.spec.json` (at the plugin root, not beside this `SKILL.md`) next to your skill's `SKILL.md`; see `${CLAUDE_PLUGIN_ROOT}/examples/README.md` for the full schema (`plugin`, `reason`, `command`, `env`, `requiredKeys`, `requiredAny`, `form`).
