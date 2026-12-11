# 公文文种与格式映射速查

仅保留文种与脚本字段的映射边界；常见公文常识从简。

| 文种 | 对应脚本关键字段 / 易错规则 |
| --- | --- |
| 通知 / 决定 / 通报 / 公告 / 通告 | `format: standard`（公告/通告可省略 `to`） |
| 请示 | 必须一文一事、只写一个 `to`，上行文建议提供 `signer`（签发人） |
| 报告 | 不得夹带请示事项；建议提供 `signer` |
| 批复 | 正文首句引述来文标题与发文字号 |
| 函 | 不相隶属机关商洽/请求批准；设 `format: letter`（可附 `note` 联系人） |
| 纪要 | 设 `type: 纪要`、`format: minutes`、`sign: no`，使用 `attendees` / `absent` / `observers` |
| 命令（令） | 设 `format: command`，`number` 居于标志下居中 |
| 工作方案 / 总结 / 简报 / 讲话稿 | 设 `header: none`、`sign: no`（无需红头与落款印章） |

特殊情况：`to` 过多占版面时用 `to_banji` 移至版记；多个附件名称在 `attachments` 用 `|` 分隔且末尾不加标点。
