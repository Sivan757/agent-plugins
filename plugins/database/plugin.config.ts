import type { PluginConfig } from "../../scripts/plugin-config";

export default {
  name: "database",
  version: "0.2.0",
  description:
    "Unified CLI to query and inspect MySQL and PostgreSQL over saved connections, with schema discovery and write-statement protection.",
  author: { name: "Agent Plugins" },
  keywords: ["database", "sql", "mysql", "postgresql", "query", "schema", "node"],
} satisfies PluginConfig;
