---
name: od-word
description: 起草、改写、国标排版与合规检查中文党政机关公文及正式工作材料（Word .docx）。当用户需要撰写或修改通知、请示、报告、函、纪要、批复、意见、通报、决定、工作方案、情况简报、工作总结或领导讲话稿，或者要求按 GB/T 9704-2012 设置版头、发文字号、签发人、主送机关、附件、落款印章位、版记、页码及检查修复已有 .docx 公文格式时使用。
---

# 中文党政公文写作与 GB/T 9704-2012 排版

依据《党政机关公文处理工作条例》与《党政机关公文格式》（GB/T 9704-2012），完成“文种判定 → 内容起草 → 一键排版与合规校验”。

## 快速路径

- **需从零起草并生成 `.docx`**：依次执行第一至第三步（生成时默认自动完成 GB/T 9704 合规校验）。
- **已有外部 `.docx` 需检查或修格式**：直接跳到「第四步：独立校验与自动修复」。

## 第一步：文种判定与要素确认

1. 对照 [references/doc-types.md](references/doc-types.md) 确定文种及行文方向（上行/平行/下行/纪实）：
   - **请示**须一文一事、单主送、不抄送下级，版头需标“签发人”。
   - **报告**不得夹带请示事项；无隶属关系的部门商洽或申请事项用**函**。
   - **纪要**不加“文件”二字，文末按规范列出出席、请假、列席人员，一般不加印章落款。
2. 抽取并确认核心要素；材料未提供的事实（文号、人名、金额、日期、统计比例）**严禁编造**，统一用 `[待补：说明]` 占位：
   - `org`、`number`（年份用 `〔〕`）、`signer`（上行文）、`title`、`to`、`attachments`（末尾不加标点）、`date`、`cc`、`printer`。

## 第二步：文稿起草与“降 AI 味”改写

1. 按 [references/input-format.md](references/input-format.md) 组织“YAML Frontmatter + Markdown 正文”。可参照 [examples/](examples/) 中的六类范例（[通知](examples/notice.md)、[请示](examples/request.md)、[报告](examples/report.md)、[函](examples/letter.md)、[纪要](examples/minutes.md)、[工作方案](examples/plan.md)）。
2. 正文避免 Markdown 加粗（`**`）、井号标题（`#`）与无序列表（`- `），层次序数严格按 `一、` → `（一）` → `1.` → `（1）` 编排。
3. 交付前对照 [references/writing-style.md](references/writing-style.md) 执行“降 AI 味”自查与六维度复核。

## 第三步：一键生成与国标合规校验

调用内置脚本生成 `.docx` 并自动运行 `od_check` 校验（支持 `-` 从标准输入读取；默认输出精简文本，加 `--json` 返回结构化结果，加 `--no-check` 跳过校验）：

```bash
python3 ${CLAUDE_PLUGIN_ROOT}/skills/od-word/scripts/od_word.py <draft.md> --validate-only --json  # 可选预检
python3 ${CLAUDE_PLUGIN_ROOT}/skills/od-word/scripts/od_word.py <draft.md> -o <output.docx>
```

常用版式与选项：
- `format`：支持 `standard`（默认）、`letter`（信函）、`command`（命令）、`minutes`（纪要，或 `type: 纪要` 自动启用）。
- `header: none`：省略红头版头（适用于工作方案、调研报告等无红头正文稿）。
- `to_banji`：主送机关过多时移至版记抄送之上；`--font-profile macos` 仅用于 macOS 本地预览，正式印发保持默认 `gb2312`。

详细国标参数见 [references/gbt9704-spec.md](references/gbt9704-spec.md)。

## 第四步：独立校验与自动修复（外部 `.docx`）

对外部接收的 `.docx` 单独校验（发现错误时返回非零退出码）：

```bash
python3 ${CLAUDE_PLUGIN_ROOT}/skills/od-word/scripts/od_check.py <target.docx>
```

自动修复可安全处理的版面、单切片发文字号或附件标点错误（须显式指定 `-o <fixed.docx>` 或 `--in-place`）：

```bash
python3 ${CLAUDE_PLUGIN_ROOT}/skills/od-word/scripts/od_check.py <target.docx> --fix -o <fixed.docx>
```

## 交付与边界提示

- 若输入为旧版 `.doc` 二进制格式，先请用户或通过 WPS/LibreOffice 转为 `.docx` 再处理。
- 校验返回的 `PLACEHOLDERS`、`MARKDOWN_*`、`DOC_NO_FORMAT` 等告警/错误及所有 `[待补：...]` 位置须如实告知用户。
