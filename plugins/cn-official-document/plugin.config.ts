import type { PluginConfig } from "../../scripts/plugin-config";

export default {
  name: "cn-official-document",
  version: "0.1.0",
  description:
    "党政机关公文写作与党政风格 PPT 制作插件，包含 od-word（GB/T 9704-2012 公文起草、排版、格式校验与修复）与 od-ppt（党政红金/政务蓝金双风格 16:9 演示文稿与逐页讲稿生成）。",
  author: { name: "Agent Plugins" },
  keywords: [
    "official-document",
    "gongwen",
    "gb-t-9704",
    "docx",
    "pptx",
    "party-government",
    "chinese",
  ],
  marketplace: {
    description:
      "面向党政机关、企事业单位的中文公文全流程写作排版与党政培训汇报 PPT 生成插件。内置 od-word 与 od-ppt 两项自包含技能：od-word 依据《党政机关公文格式》（GB/T 9704-2012）支持通知、请示、报告、函、纪要、方案等文种的起草、版头/发文字号/主送机关/附件/版记/页码自动排版与合规检查修复；od-ppt 提供党政红金与政务蓝金双风格母版、12 种结构化版式及逐页演讲稿生成。",
  },
} satisfies PluginConfig;
