# od_ppt.py JSON 配置结构与 12 种页面类型

## 顶层字段

```json
{
  "topic": "专题培训课件",
  "theme": "red-gold",
  "footer": "干部数字素养与人工智能专题培训",
  "expect_pages": 10,
  "pages": [ ... ]
}
```

- `theme`：`"red-gold"`（党政红金，默认）或 `"gov-blue"`（政务蓝金）。
- `footer`：正文页左下角页脚文字。
- `expect_pages`：可选；设置后若生成页数不一致，脚本输出警告。

## 12 种页面类型字段速查

每一页均可附带 `"script": "本页演讲稿..."`，脚本会同步写入 PPT 备注及可选的 Word 讲稿。

| `t` 类型 | 用途 | 关键字段 | 数量约束 |
| --- | --- | --- | --- |
| `cover` | 封面页 | `kicker`(可选), `title`, `subtitle`, `meta` | `title` 可用 `\n` 换行 |
| `toc` | 目录页 | `title`, `items`: `[[标题, 说明], ...]` | 3—6 组（≤4 组横排，5—6 组两列） |
| `section` | 篇章页 | `part`(如 `第一部分`), `title`, `subtitle` | — |
| `quote` | 引文/金句页 | `quote`, `source` | 适合开篇定调或章节过渡 |
| `bullets` | 标题加多级要点 | `title`, `items`: `[[文字, 层级0或1], ...]`, `note`(可选) | 3—6 条 |
| `content` | 卡片内容页 | `chapter`(可选), `title`, `cards`: `[[小标题, 正文], ...]`, `note`(可选) | 2—4 卡（每卡 ≤60 字） |
| `two_col` | 左右双栏对照 | `chapter`, `title`, `left_title`, `left_items`, `right_title`, `right_items` | 每侧 2—4 条，支持 `[标题, 说明]` 或纯文本 |
| `stats` | 关键数据指标 | `chapter`, `title`, `numbers`: `[[数值, 标签, 说明], ...]`, `note`(可选) | 2—4 组 |
| `timeline` | 时间轴/路线图 | `chapter`, `title`, `events`: `[[节点, 标题, 说明], ...]` | 3—6 节点 |
| `table` | 对比/规划表 | `chapter`, `title`, `rows`: `[[表头...], [行...]]`, `note`(可选) | 建议 ≤5 列、≤6 行 |
| `steps` | 能力阶梯/递进 | `chapter`, `title`, `steps`: `[[层标, 标题, 说明], ...]` | 3—4 阶梯 |
| `closing` / `thanks` | 结语或致谢页 | `title`, `subtitle`, `meta` | — |
