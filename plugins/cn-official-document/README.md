# cn-official-document

面向党政机关及企事业单位的中文公文写作排版与党政汇报培训 PPT 生成插件。

## 包含技能

| 技能 | 定位 | 核心能力 |
| --- | --- | --- |
| `od-word` | 公文写作、国标排版与合规校验（Word） | 覆盖通知、请示、报告、函、纪要、工作方案等 15 类法定公文与常用材料；内置基于 `GB/T 9704-2012` 的 Markdown 转 `.docx` 一键排版与自动校验脚本 |
| `od-ppt` | 党政培训与汇报课件生成（PPT + 讲稿） | 内置「党政红金」与「政务蓝金」双风格 16:9 母版、12 种结构化版式，支持从 JSON 配置一键生成 `.pptx`、逐页讲稿 `.docx` 并自动校验版面风险 |

## 环境依赖

本插件自带轻量级 Python 脚本，依赖以下第三方库（无需数据库或外部后端服务）：

```bash
pip install python-docx python-pptx lxml
```

> 若在无 `仿宋_GB2312`、`方正小标宋简体`、`楷体_GB2312` 字体的环境中预览或导出，可先安装对应公文字体，或在调用脚本时显式指定 `--font-profile macos`。

## 快速开始

所有脚本默认输出精简纯文本摘要与归组告警（支持 `--json` 输出结构化 JSON，支持 `-` 从标准输入读取）。

### 1. 生成并自动校验国标公文（`od-word`）

```bash
python3 skills/od-word/scripts/od_word.py skills/od-word/examples/notice.md -o out/notice.docx
```

如需跳过内置校验可加 `--no-check`。对已有 `.docx` 单独检查或自动修复（需显式指定 `-o` 或 `--in-place`）：

```bash
python3 skills/od-word/scripts/od_check.py input.docx
python3 skills/od-word/scripts/od_check.py input.docx --fix -o fixed.docx --json
```

### 2. 生成并自动校验党政风格 PPT 与讲稿（`od-ppt`）

```bash
python3 skills/od-ppt/scripts/od_ppt.py skills/od-ppt/examples/party_lecture.json -o out/party_lecture.pptx --notes-docx out/party_lecture_notes.docx
```

切换政务科技蓝风格或单独检查已有 `.pptx`：

```bash
python3 skills/od-ppt/scripts/od_ppt.py skills/od-ppt/examples/gov_training.json -o out/gov_training.pptx
python3 skills/od-ppt/scripts/od_ppt_check.py out/party_lecture.pptx --json
```

## 目录结构

```text
cn-official-document/
├── plugin.config.ts
├── .claude-plugin/plugin.json
├── tests/                  # Python 单元测试
└── skills/
    ├── od-word/
    │   ├── SKILL.md
    │   ├── scripts/        # od_word.py, od_check.py
    │   ├── references/     # doc-types.md, gbt9704-spec.md, writing-style.md, input-format.md
    │   └── examples/       # notice.md, request.md, report.md, letter.md, minutes.md, plan.md
    └── od-ppt/
        ├── SKILL.md
        ├── scripts/        # od_ppt.py, od_ppt_check.py
        ├── references/     # style-guide.md, slide-schema.md
        └── examples/       # party_lecture.json, gov_training.json
```

## 免责与使用提示

- 本插件提供规范参考与排版工具，不替代发文机关的政策审核、保密审查与校对流程。
- 文稿中缺失的文号、人名、日期与统计数据严禁编造，统一使用 `[待补]` 占位并由人工核实后定稿。
