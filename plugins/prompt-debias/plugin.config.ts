import type { PluginConfig } from "../../scripts/plugin-config";

export default {
  name: "prompt-debias",
  version: "0.1.0",
  description:
    "提示词去偏插件：将口语化、碎片化或自带立场偏向的原始提问重构为去偏、结构化的高信噪比 Prompt，降低大模型隐性用户画像偏差（低估降维、权威迎合、多轮锚定惯性）。",
  author: { name: "Agent Plugins" },
  keywords: ["prompt", "debias", "prompt-rewriting", "query-rewriter", "prompt-engineering"],
} satisfies PluginConfig;
