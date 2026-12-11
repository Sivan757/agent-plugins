# `dida` CLI Troubleshooting & Verified Traps

## Security & Auth Errors

- **`DIDA API 错误 401: ...` (LEAKS LIVE TOKEN)**: `dida` prints the 401 JSON body verbatim on **stderr** containing `"Invalid access token: <live token>"` (`1>/dev/null` does not suppress it; `2>/dev/null` does). **Never echo, quote, or persist the error body** — report status 401, note that stderr carried a token, and tell the user to re-run `dida auth login`.
- **`请先运行 dida auth login 登录` / `Token exchange failed` / `OAuth callback timed out`**: no refresh command exists; re-run `dida auth login` and finish browser consent within 3 minutes.
- **`listen EADDRINUSE: address already in use :::8766` / `Invalid state parameter`**: stale `dida auth login` listener on port 8766 or stale browser callback tab. Stop the stray process, close old auth tabs, and retry.

## Flag & Argument Errors

| Verbatim error / symptom | Cause & Fix |
| --- | --- |
| `error: required option ... not specified` | `task create` needs `--title` + `--project`; `task update` needs `<taskId>` + `--id` + `--project`; `focus list/get/delete` need `--type` (`list` also needs `--from` & `--to`). |
| `--status 的值 "..." 不是合法取值（-1、0、2）` | Same shape for `--priority` (`0,1,3,5`) and `--kind` (`TEXT,NOTE,CHECKLIST`). Write negative lists as `--status=-1,0`. |
| `--from、--to、--task 的数量必须一致` | `task move` zips repeatable flags by position; pass equal counts. |
| `--label 小写后必须与 --name 一致` | `tag create`: `lowercase(label) == name`, no spaces or `\\ / " # : * ? < > \|`. |
| `--name 不能为空` (only checked on tags) | Other flags silently accept `""` and send bad requests — drop empty flags. |
| `请至少指定一个要更新的字段：...` | `tag update` / `focus update` require a mutable field (`focus --type` does not count). |
| `--tasks 超过 50 个（当前 N），仅处理前 50 个` | `task complete-batch` caps at 50 ids per call; chunk larger batches. |
| `警告: --repeat-from 通常需配合重复规则...` | Pass `--repeat` with `--repeat-from`, otherwise the server ignores it. |
| `开始/结束时间格式无效` / `--stamp 必须是 YYYYMMDD` | Use `YYYY-MM-DDTHH:mm:ss+ZZZZ` (`+0800`) for tasks/focus (checked on server if malformed on tasks), and 8-digit `YYYYMMDD` for habits. |

## Verified Server & Output Traps

- **Silent 200-row cap**: `task filter` and account-wide `task completed` exit `0` at 200 rows. Enumerate per list (`project data <id>`, `task completed --projects <id>`) for complete counts.
- **UTC `dueDate` vs instant filter**: API returns `dueDate` in `+0000` (often one local day early), while `--start-date`/`--end-date` match instants. Always build windows in the account zone from `preference get --json`.
- **`task search` returns 0 rows on live matches**: pull `task filter --status 0 --json` or `project data <id> --json` and match locally.
- **`task get` returns deleted tasks**: verify deletion with `task filter` or `project data`.
- **Argument order**: `task complete <projectId> <taskId>` and `task delete <projectId> <taskId>` take `<projectId>` first.
- **Upstream absent features**: no full-account sync, no NLP quick-add, no user stats (`preference get` returns time zone only).
