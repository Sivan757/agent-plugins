# Connection Config Schema

Stored at `~/.cache/agent-plugins/database/config.json` (0600 inside a 0700 directory).
Use `config` (masked), `config --ui`, `list`, `test`, and `copy-connection` instead of reading the file directly.

## Shape & Fields

```json
{
  "connections": {
    "app": {
      "type": "mysql",
      "host": "127.0.0.1",
      "port": 3306,
      "user": "root",
      "password": "",
      "ssl": false
    },
    "analytics": {
      "type": "postgresql",
      "host": "db.internal",
      "user": "analyst",
      "password": "",
      "database": "analytics"
    }
  }
}
```

| Field | Required | Notes |
|---|---|---|
| `type` | yes | `mysql` or `postgresql` |
| `host` | yes | Hostname or IP |
| `port` | no | Defaults to `3306` (MySQL) or `5432` (PostgreSQL) |
| `user` | yes | Database user |
| `password` | yes | May be empty, must be present |
| `database` | no | Omit to describe a server and target databases via `--database` or `db.table` |
| `ssl` | no | `true`, `false`, or a TLS options object |

## SSL Behavior

- **MySQL**: off unless `ssl` is set on the connection.
- **PostgreSQL**: explicit `ssl` (`true`, `false`, or TLS options object) is honored verbatim. When `ssl` is omitted, local hosts (`localhost`, `127.0.0.1`, `::1`) skip TLS and remote hosts enable standard verified TLS (`ssl: true`). For self-signed certificates, configure `ssl: { "rejectUnauthorized": false }` explicitly.

## Legacy Config Adoption

If `database/config.json` does not exist yet, the CLI imports connections from former `mysql` and `postgresql` plugin configs once, tagging each with `type` and appending `-<engine>` on name collisions. Original files remain untouched.
