---
name: ticktick
description: >-
  Manage TickTick (Dida365 / 滴答清单) tasks, projects, tags, habits, focus
  records, and countdowns via the official `dida` CLI. Use for viewing due or
  overdue tasks, creating/updating/completing tasks, tracking habits, or
  querying focus logs.
---

# TickTick (`dida` CLI)

Operate a TickTick (Dida365) account through `dida` (`@suibiji/dida-cli`, official DIDA Open API). This plugin ships instructions only.

## Setup & Auth

```bash
npm install -g @suibiji/dida-cli     # requires Node.js >= 20
dida auth status                     # prints 已登录 / 未登录 — always exits 0
dida auth login                      # run as a BACKGROUND task (callback on :8766, 3m timeout)
```

- **Read `auth status` text**, not its exit code (exits `0` even when `未登录`).
- **Never run `dida auth token <token>`** — it leaks credentials into argv, process list, and shell history.
- **Never quote 401/403 stderr bodies**: `DIDA API 错误 401` echoes the live access token in plaintext on stderr; report only the status and ask the user to re-run `dida auth login`.

## Core Workflow & Golden Paths

Add `--json` whenever filtering, counting, or chaining IDs (returns raw camelCase API objects). Resolve IDs from the account first — never invent IDs:

```bash
dida preference get --json                    # account time zone (needed for date windows)
dida project list --json                      # all lists (omits inbox)
dida project data <projectId> --json          # open tasks + kanban columns for one list
```

Only `task filter`, `task search`, `task completed`, and `task complete-batch` (falls back to inbox) work without a project ID. Inbox tasks returned by `task filter` carry a `projectId` shaped like `inbox<digits>` — keep it verbatim for later commands.

### Tasks

```bash
# Due today / overdue (build window in ACCOUNT's zone from `preference get`)
dida task filter --status 0 \
  --start-date "2026-03-10T00:00:00+0800" --end-date "2026-03-10T23:59:59+0800" --json
dida task filter --status 0 --end-date "2026-03-10T23:59:59+0800" --json

# Create (--title and --project are both required; no inbox default)
dida task create --title "Buy groceries" --project <projectId> --priority 3 \
  --due-date "2026-03-15T09:00:00+0800" --tags shopping,errands --content "Milk and eggs"

# Update (positional <taskId> AND --id AND --project are all required; clear via null)
dida task update <taskId> --id <taskId> --project <projectId> --title "New title" --due-date null

# Complete, batch-complete (max 50), move, delete
dida task complete <projectId> <taskId>       # projectId comes FIRST
dida task complete-batch --project <projectId> --tasks id1,id2,id3
dida task move --from <srcProjectId> --to <dstProjectId> --task <taskId>
dida task delete <projectId> <taskId>         # projectId FIRST; confirm via filter/project data

# Completed history (per-list avoids the 200-row cap)
dida task completed --projects <projectId> \
  --start-date "2026-03-01T00:00:00+0800" --end-date "2026-03-09T23:59:59+0800" --json
```

### Habits & Focus

```bash
dida habit list --json
dida habit checkin <habitId> --stamp 20260315 --value 1
dida habit checkins --habits <habitId> --from 20260301 --to 20260331 --json
dida focus list --type pomodoro --from "2026-04-01T00:00:00+0800" --to "2026-04-07T23:59:59+0800" --json
```

## Critical CLI Traps

- **UTC vs instant windows**: `dueDate` returns `+0000`; build `--start-date`/`--end-date` in the zone from `preference get --json`.
- **Silent 200-row cap**: `task filter` & account-wide `task completed` stop at 200 rows; enumerate per list (`project data` / `--projects`).
- **Unreliable commands**: `task search` misses live tasks (use `task filter --status 0 --json`); `task get` still shows deleted tasks.
- **Flag quirks**: `complete`/`delete` take `<projectId> <taskId>`; `update` needs `<taskId> --id --project`; use `--status=-1,0` and `YYYY-MM-DDTHH:mm:ss+ZZZZ`.
- Details & other traps: [references/troubleshooting.md](references/troubleshooting.md).

## Conventions

| Concept | Values |
| --- | --- |
| Priority | `0` none, `1` low, `3` medium, `5` high |
| Task status | `-1` abandoned, `0` open, `2` completed |
| Kind | Task: `TEXT`, `NOTE`, `CHECKLIST` · Project: `TASK`, `NOTE` |
| Repeat / Tags | `RRULE:` or `ERULE:` (never both); tags are comma-separated names (no tag id) |

## References

- [references/commands.md](references/commands.md) — full command surface, non-obvious flags, and JSON-less commands.
- [references/models.md](references/models.md) — non-obvious `--json` payload shapes, enums, and trigger syntax.
- [references/troubleshooting.md](references/troubleshooting.md) — verbatim Chinese error text, trap evidence, and API limits.
