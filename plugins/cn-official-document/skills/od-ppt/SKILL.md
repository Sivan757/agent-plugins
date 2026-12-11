---
name: od-ppt
description: 制作党政机关、党校培训、主题党日、工作汇报与政务专题培训 16:9 PPTX 及逐页演讲稿（Word）。当用户要求制作党课 PPT、党政红金风格课件、政务蓝金风格培训课件、工作汇报或规划解读 PPT、生成党政 PPT 母版或检查已有 PPTX 版面溢出风险时使用。
---

# 党政与政务培训 PPT 生成

提供“党政红金（`red-gold`）”与“政务蓝金（`gov-blue`）”双风格 16:9 真母版（7 个命名母版版式 + 12 种页面布局），支持从 JSON 配置一键生成 `.pptx`、可选讲稿 `.docx` 并自动完成结构与溢出风险校验。

## 第一步：确定主题风格与骨架

1. 对照 [references/style-guide.md](references/style-guide.md) 选用主题：`red-gold`（党课/党建/述职）或 `gov-blue`（政策解读/产业规划/专题培训）。
2. 叙事骨架：「封面 (`cover`) → 目录 (`toc`) → 引文/总述 (`quote`/`stats`) → 分章篇章 (`section`) + 轮换内容页 → 结语/致谢 (`closing`/`thanks`)」。
3. 避免连续 3 页使用同一种内容版式；每页标题尽量给出明确结论，卡片正文控制在 `45–60` 字以内。

## 第二步：编写页面配置 JSON

按 [references/slide-schema.md](references/slide-schema.md) 组织 JSON 配置，可参考示范文件：
- 党政红金党课范例：[examples/party_lecture.json](examples/party_lecture.json)
- 政务蓝金专题培训范例：[examples/gov_training.json](examples/gov_training.json)

每页可附 `script` 字段（120–250 字口播稿）。未核实的数据或人员信息严禁编造，统一用 `[待补]` 标记。

## 第三步：一键生成 PPTX（含讲稿与自动校验）

`od_ppt.py` 生成后自动运行 `od_ppt_check` 校验页数、标题完整性、文本框密度及备注覆盖率（支持 `-` 从标准输入读取；默认输出精简文本，加 `--json` 输出结构化结果，加 `--no-check` 跳过校验）：

```bash
python3 ${CLAUDE_PLUGIN_ROOT}/skills/od-ppt/scripts/od_ppt.py <deck.json> --validate-only --json   # 可选预检
python3 ${CLAUDE_PLUGIN_ROOT}/skills/od-ppt/scripts/od_ppt.py <deck.json> -o <output.pptx> --notes-docx <notes.docx>
```

仅需空白 7 版式母版或切换 macOS 预览字体时：

```bash
python3 ${CLAUDE_PLUGIN_ROOT}/skills/od-ppt/scripts/od_ppt.py --master-only -t red-gold -o <master.pptx> --font-profile macos
```

## 第四步：独立检查与视觉复核

如需单独检查外部 `.pptx` 文件（存在错误时返回非零退出码）：

```bash
python3 ${CLAUDE_PLUGIN_ROOT}/skills/od-ppt/scripts/od_ppt_check.py <target.pptx>
```

若机器上装有 PowerPoint / LibreOffice 或 `office_render`，建议渲染成图目检确认无压字、折行溢出或裁切后再交付；若无法渲染整套幻灯片，须在答复中如实说明视觉检查受限情况。
