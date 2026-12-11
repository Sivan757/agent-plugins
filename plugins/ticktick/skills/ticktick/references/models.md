# Data Models

Non-obvious shapes, enums, and constraints returned by `dida ... --json` (raw camelCase API fields). Treat unlisted fields as absent rather than assumed.

## Task

Returned by `task get/create/update/filter/search/completed` and `project data`'s `tasks[]`.

| Field | Type | Non-obvious behavior |
| --- | --- | --- |
| `content` / `desc` | string | `content` holds body on `TEXT`/`NOTE`; `desc` holds description on `CHECKLIST`. |
| `startDate` / `dueDate` | string | null | ISO 8601 **returned in UTC (`+0000`)**; `dueDate` differs from `startDate` for ranges. |
| `priority` / `status` | number | Priority: `0` none, `1` low, `3` medium, `5` high. Status: `-1` abandoned, `0` open, `2` completed. |
| `completedTime` | string | null | Set once closed; **cannot be cleared** via `task update`. |
| `isFloating` | boolean | Floating (no fixed date) task. |
| `tags` | string[] | Tag **names** (lowercase join key to `Tag.name`), not ids. |
| `reminders` | string[] | Trigger strings (syntax below). |
| `repeatFlag` / `repeatFrom` | string | number | `RRULE:` or `ERULE:`. `repeatFrom`: `0` original due date, `1` completion date, `2` calendar default. |
| `columnId` / `columnName` | string | Kanban column; read-only on Task. |
| `assigneeUsername` | string | Set via `task assign`, not `task update`. |
| `kind` | string | `TEXT`, `NOTE`, or `CHECKLIST`. |
| `items` | array | Checklist entries on `CHECKLIST` tasks (written wholesale via `--items <json|csv>`). |
| `focusSummaries` | array | `estimatedDuration` (s) and `estimatedPomo` (max 60) writable via `update`; `pomoCount`, `pomoDuration`, `stopwatchDuration` read-only. |

Standard metadata fields also present: `id`, `projectId`, `title`, `timeZone`, `isAllDay`, `sortOrder`, `progress`, `createdTime`, `modifiedTime`, `etimestamp`, `parentId`, `childIds`, `etag`.

### `items[]` & `reminders[]`

- **`items[]`**: `{ id, title, status, sortOrder, startDate?, isAllDay?, timeZone?, completedTime? }` — `status` is `0` open, `1` done (differs from Task `status`).
- **`reminders[]` syntax**: `TRIGGER(;RELATED=START|END)?:(-)?P[nY][nM][nW][nD][T[nH][nM][nS]]`
  - Examples: `TRIGGER:-PT60M` (60m before), `TRIGGER:-P1DT2H` (1d 2h before), `TRIGGER;RELATED=END:-PT15M` (15m before end), `TRIGGER:PT0S` (on time).

## Project, ProjectData, Column, ProjectGroup

- **`Project`** (`project list/get`): `{ id, name, sortOrder, viewMode, kind, groupId?, color?, closed?, permission? }`
  - `color` (hex) and `closed` (archived) are **omitted when unset**.
  - `permission` (`read` | `comment` | `write`) is **omitted on lists you own**; present on shared lists.
  - `viewMode`: `list` | `kanban` | `timeline`. `kind`: `TASK` | `NOTE` (distinct from Task `kind`).
- **`ProjectData`** (`project data <projectId>`): `{ project, tasks, columns }` — `tasks` contains **open** tasks only.
- **`Column`**: `{ id, projectId, name, sortOrder }`.
- **`ProjectGroup`** (folder): `{ id, name, viewMode }` (`name` max 64 chars; `project update` cannot set `groupId`).

## Tag

`{ name, label, color, parent, sortOrder, sortType, type }`

- `name` is the lowercase key used in `Task.tags` and `tag update/rename/delete`; `label` lowercased must equal `name`.
- `sortType`: `project` | `dueDate` | `createdTime` | `priority` | `modifiedTime`. `type`: `1` personal, `2` shared.

## Habit & HabitCheckinAgg

- **`Habit`**: `{ id, name, color, iconRes, sortOrder, type, style, reminders, totalCheckIns, repeatRule, goal, step, unit, status, recordEnable, sectionId, targetDays, targetStartDate, completedCycles, exDates, encouragement, createdTime, modifiedTime, etag }`
  - `targetStartDate` is a `YYYYMMDD` **integer**; `exDates` is `string[]` of `YYYYMMDD` (sent comma-separated); `status` codes are undocumented.
- **`HabitSection`**: `{ id, name }` (used as `--section-id`).
- **`HabitCheckinAgg`** (returned by **both** `habit checkins` and `habit checkin`):
  - **One aggregate per habit**, not one object per check-in — entries live inside `checkins[]`, so query `jq '.[].checkins[].stamp'`, not `jq '.[].stamp'`.
  - Aggregate: `{ habitId, year, checkins, id, createdTime, modifiedTime, etag }`.
  - `checkins[]` item: `{ id, stamp (YYYYMMDD number), time, opTime, value (default 1.0), goal, status }`.

## Focus, Countdown, Preference

- **`Focus`**: `{ id, type (0 pomodoro | 1 timing), taskId, note (max 5000 chars), startTime, endTime, duration (s), pauseDuration (s), adjustTime (s), added (boolean), status, relationType (number[]), tasks (max 1), etag }`.
- **`Countdown`**: `{ id, name, date (number | string) }` (read-only).
- **`Preference`**: returns the account time zone.
