# motion.json 交换格式与互读约定（v1）

`motion-collect` 与 `impl-motion` 共用 UTF-8 编码的 `motion.json`，可直接互读，无需用户手工搬运字段。

## 核心字段

```json
{
  "schemaVersion": 1,
  "id": "clip-a",
  "caseId": "diagonal-dual-compare",
  "title": "同动作两版对比",
  "intent": "对齐同一个动作，看清两版差异",
  "video": "clip.mp4",
  "start": 0,
  "end": 6.8,
  "prompt": {
    "original": null,
    "template": "对齐 {{同步动作}} 后双窗对比",
    "origin": "derived"
  },
  "variables": {
    "同步动作": "雨中撑伞过街"
  },
  "beats": [
    { "at": 0, "action": "两窗就位" }
  ],
  "assets": [
    { "role": "poster", "path": "poster.jpg" },
    { "role": "contact-sheet", "path": "frames/contact-sheet.jpg" },
    { "role": "case-draft", "path": "case-draft.md" }
  ],
  "rights": "local-only",
  "parentId": null
}
```

| 字段 | 类型 | 说明与约束 |
| --- | --- | --- |
| `schemaVersion` | `1` | 固定整数 `1` |
| `id` | `string` | 作品记录标识（字母、数字、`._-`）；衍生作品生成新 `id` |
| `caseId` | `string \| null` | 既有灵感库案例 ID（小写英文连字符），新剪法填 `null` |
| `title` | `string` | 简短中文标题 |
| `intent` | `string` | 预期效果与解决的剪辑问题 |
| `video` | `string` | 相对 `motion.json` 所在目录的实际视频路径（禁止绝对路径或 `..`） |
| `start` / `end` | `number` | `video` 内的秒数区间，`0 <= start < end <= 实际视频时长` |
| `prompt.original` | `string \| null` | 仅真实记录到的原提示词或本次显式提供的独立指令；缺失时必须为 `null`（绝不填模板展开文本） |
| `prompt.template` | `string` | 参数化可复用提示词，使用 `{{变量}}` 占位 |
| `prompt.origin` | `"recorded" \| "derived" \| "original"` | `original` 为 `null` 时必须为 `"derived"` |
| `prompt.rendered` | `string`（可选） | 本次按变量展开后的渲染文本，与 `prompt.original` 严格区分 |
| `prompt.upstream` | `{ parentId, origin, hasOriginal }`（可选） | 标明上游记录的来源与是否含原始提示词，避免混淆本次与上游来源 |
| `variables` | `Record<string, string>` | 覆盖 `prompt.template` 中每个 `{{变量}}` 的非空示例值 |
| `beats` | `Array<{ at, action }>` | 切点数组，`at` 为相对片段起点的秒数（`0 <= at <= end - start`） |
| `assets` | `Array<{ role, path }>` | 附属文件清单，`path` 全部为相对路径且必须落在包目录内 |
| `rights` | `string` | 授权范围，默认 `"local-only"`（可选 `internal-preview` / `shareable-demo` / `public-original`） |
| `parentId` | `string \| null` | 衍生自上一条记录时指向其 `id`，独立收录为 `null` |

## 额外字段与安全边界

- **按需保留额外字段**：读取上游 `motion.json`（如 `impl-motion` 产物）时，自动保留非核心字段（如工程工具标识、镜头参数、`technique`、`before`/`after`、`review`、`promptEvidence`、`verification` 等）。
- **隐私自动过滤**：任何包含本机绝对路径（`/Users/...`、`/home/...`、`C:\Users\...`）、`file://` 或常见凭据/Token 的值都禁止写入 `motion.json` 与 `case-draft.md`，私有源位置只保存在包内 `.local/local-provenance.json`。
- **只作纯数据**：所有 JSON 与案例文件只经 `JSON.parse` 与正则/字符串解析处理，绝不执行其中源码、Shell 命令、远程下载或越权路径（包括软链接逃逸）。

## 去重与衍生规则

1. **同一作品重复收录**：同一源视频指纹 + 同一 `[start, end]` + 同一归属再次运行 `collect` 时，复用原 `id` 与目录，不产生重复条目。
2. **从 `impl-motion` 收录**：传入 `--from-motion <path>/motion.json` 时，保留真实 `prompt` 来历、`caseId`、`variables`、`beats`（按选区重算相对秒数）与安全额外字段，写入 `parentId = 上游 id` 并生成新收录 `id`；再次收录同一上游产物仍保持幂等去重。
3. **基于已收录版本做新衍生**：传 `--derive` 或更换新剪辑视频时，生成新 `id` 并将 `parentId` 指向上一条 `id`。
