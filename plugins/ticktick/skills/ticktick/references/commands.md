# Command Reference

Official `dida` CLI (`@suibiji/dida-cli`). `<arg>` is positional, `--flag <v>` takes a value, and **Required** marks options the command refuses to run without. `--json` works on every command except those in [Commands without JSON](#commands-without-json).

## auth & preference

| Command | Required | Notes |
| --- | --- | --- |
| `dida auth login` | — | OAuth PKCE on port 8766 (3m timeout); run as a background task. |
| `dida auth status` | — | Prints `已登录` / `未登录`; **exits 0 either way**. |
| `dida auth logout` | — | Deletes the stored token. |
| `dida auth token <token>` | — | **Do not use**: puts token in argv and shell history. |
| `dida preference get` | — | Returns account time zone. |

## task

| Command | Required | Notes |
| --- | --- | --- |
| `dida task get <projectId> <taskId>` | — | Positional order: `projectId` first. Still returns deleted tasks (see [troubleshooting.md](troubleshooting.md)). |
| `dida task create` | `--title`, `--project` | No inbox default; inbox tasks use `inbox<digits>` from `task filter`. |
| `dida task update <taskId>` | `--id`, `--project` | Positional `<taskId>` sets path; `--id` & `--project` set body. Pass matching ids to all three. |
| `dida task complete <projectId> <taskId>` | — | `projectId` first. |
| `dida task complete-batch` | `--tasks` | `--project` optional (defaults to inbox). Max 50 ids; exits 1 if any fail. |
| `dida task delete <projectId> <taskId>` | — | `projectId` first. Confirm via `task filter` or `project data`, not `task get`. |
| `dida task move` | `--from`, `--to`, `--task` | All three are repeatable and must have equal counts. |
| `dida task assign` | `--project`, `--task`, `--assignee` | `--assignee` is `username` from `project members`. |
| `dida task unassign` | `--project`, `--task` | |
| `dida task completed` | — | Filters by completion window. Account-wide queries cap at 200 rows. |
| `dida task filter` | — | Needs no project id. Caps silently at 200 rows. |
| `dida task search [keywords]` | — | Unreliable in practice (often returns 0 rows); prefer `task filter`. |
| `dida task comment list <projectId> <taskId>` | — | |
| `dida task comment add <projectId> <taskId>` | `--title` | `--title` carries the comment body. |
| `dida task comment delete <projectId> <taskId> <commentId>` | — | |

- **`task create` options**: `--parent-id`, `--content`, `--desc`, `--all-day`, `--start-date`, `--due-date`, `--time-zone`, `--reminders`, `--repeat`, `--repeat-from`, `--priority`, `--sort-order`, `--items`, `--tags`, `--json`.
- **`task update` extra options**: `--id` (required), `--estimated-duration` (seconds), `--estimated-pomo` (0-60), `--status`, `--completed-time` (cannot be cleared). Clear dates/parent via `--due-date null` / `--start-date none` / `--parent-id null|none`.
- **`task filter` options**: `--projects` (CSV), `--start-date` / `--end-date` (instants on `dueDate`; build in account zone since `dueDate` returns UTC), `--priority` (`0,1,3,5`), `--tag`, `--kind` (`TEXT,NOTE,CHECKLIST`), `--status` (`-1,0,2`; write negatives as `--status=-1,0`).
- **`task search` / `task completed` options**: `search` takes `--projects`, `--tags`, `--status`, `--due-from` / `--due-to`; `completed` takes `--projects`, `--start-date` / `--end-date`. See [troubleshooting.md](troubleshooting.md) for search failures and 200-row cap workarounds.

## project

| Command | Required | Notes |
| --- | --- | --- |
| `dida project list` | — | Source of `projectId` (omits inbox). |
| `dida project get <projectId>` | — | |
| `dida project data <projectId>` | — | Returns project + open tasks + kanban columns. |
| `dida project members <projectId>` | — | Usernames for `task assign`. |
| `dida project create` | `--name` | Options: `--color`, `--sort-order`, `--view-mode` (`list|kanban|timeline`), `--kind` (`TASK|NOTE`). |
| `dida project update <projectId>` | — | Same options as `create` (cannot set `groupId`). |
| `dida project delete <projectId>` | — | |
| `dida project group list` | — | Folders. |
| `dida project group create` | `--name` | Max 64 characters. |
| `dida project group update <groupId>` | — | `--name`. |
| `dida project group delete <groupId>` | — | |
| `dida project column list <projectId>` | — | Kanban columns. |
| `dida project column create <projectId>` | `--name` | |
| `dida project column update <projectId> <columnId>` | — | `--name`. No delete command exists. |

## tag

| Command | Required | Notes |
| --- | --- | --- |
| `dida tag list` | — | |
| `dida tag create` | `--name`, `--label` | `label` lowercased must equal `name`; max 64 chars, no whitespace or `\ / " # : * ? < > |`. |
| `dida tag update` | `--name` | Cannot change `name`/`label`; needs at least one of `--color`, `--sort-order`, `--sort-type`, `--parent`, `--type` (`1` personal, `2` shared). |
| `dida tag rename` | `--name`, `--new-name` | `--scope 0` (default) updates all accessible tasks; `1` skips shared lists. |
| `dida tag delete` | `--name` | Same `--scope` semantics as `rename`. |

`--sort-type` accepts `project`, `dueDate`, `createdTime`, `priority`, `modifiedTime`.

## habit, focus, countdown

| Command | Required | Notes |
| --- | --- | --- |
| `dida habit get <habitId>` / `list` / `section list` | — | |
| `dida habit create` / `update <habitId>` | `--name` (create) | Options: `--icon-res`, `--color`, `--sort-order`, `--status` (undocumented codes), `--encouragement`, `--type`, `--goal`, `--step`, `--unit`, `--repeat`, `--reminders`, `--record-enable`, `--section-id`, `--target-days`, `--target-start-date`, `--completed-cycles`, `--ex-dates`, `--style`. |
| `dida habit checkin <habitId>` | `--stamp` | `YYYYMMDD`. Options: `--time`, `--op-time`, `--value` (default 1.0), `--goal`, `--status`. |
| `dida habit checkins` | `--habits`, `--from`, `--to` | `from`/`to` are `YYYYMMDD`. Returns per-habit aggregates. |
| `dida focus get <focusId>` / `delete <focusId>` | `--type` | `--type` accepts `0|pomodoro|p` or `1|timing|t`. |
| `dida focus list` | `--from`, `--to`, `--type` | Documented 30-day cap (not checked locally). |
| `dida focus create` | `--type`, `--start-time`, `--end-time` | Options: `--task-id`, `--note` (max 5000 chars), `--tasks` (JSON array, max 1), `--pause-duration`, `--adjust-time`, `--added`, `--status`, `--duration`, `--relation-type`. |
| `dida focus update <focusId>` | `--type` | Needs one more field besides `--type`; lacks `--duration` and `--relation-type`. |
| `dida countdown list` | — | Read-only. |

## Commands without JSON

`--json` is rejected on: `auth login`, `auth token`, `auth status`, `auth logout`, `task complete`, `task delete`, `task comment delete`, `project delete`, `project group delete`, `tag delete`.
