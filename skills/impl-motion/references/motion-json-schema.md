# motion.json 共享交换格式与安全约定

`impl-motion` 与 `motion-collect` 共用同一份 UTF-8 编码的 `motion.json`，双向直接互读，无需用户手工搬运字段。

## 核心字段（schemaVersion = 1）

```json
{
  "schemaVersion": 1,
  "id": "clip-a",
  "caseId": "diagonal-dual-compare",
  "title": "同动作两版对比",
  "intent": "对齐同一个动作，看清两版差异",
  "video": "demo.mp4",
  "start": 0,
  "end": 6.8,
  "prompt": {
    "original": "实际使用的完整提示词，或 null",
    "template": "对齐 {{同步动作}} 后双窗对比",
    "origin": "recorded"
  },
  "variables": {
    "同步动作": "雨中撑伞过街"
  },
  "beats": [
    { "at": 0, "action": "两窗就位" }
  ],
  "assets": [
    { "role": "poster", "path": "poster.jpg" }
  ],
  "rights": "local-only",
  "parentId": null
}
```

### 字段语义与规则

| 字段 | 类型 | 规则 |
| --- | --- | --- |
| `schemaVersion` | `1` | 固定为整数 `1`；收到未知版本直接报错。 |
| `id` | `string` | 作品记录唯一标识；衍生作品必须生成新 `id`，同一作品重复收录可按 `id` 去重。 |
| `caseId` | `string \| null` | 对应灵感库 `examples/<caseId>.md` 的稳定 ID；新剪法或未收录风格允许为 `null`。 |
| `title` | `string` | 本次成片的简明中文标题。 |
| `intent` | `string` | 本次剪辑要解决的问题或达成的视觉/叙事效果。 |
| `video` | `string` | 实际视频路径，**严格相对于 `motion.json` 所在目录**（如 `"output.mp4"`）。 |
| `start` / `end` | `number` | 片段在 `video` 中的起止秒数（`start >= 0`，`end > start`）。 |
| `prompt.original` | `string \| null` | 仅限真实历史提示词原文或本次通过 `--prompt` 显式提供的独立指令；基于案例/上游推导模板展开且无独立原文时**必须为 `null`**，绝不把模板展开文本冒充原工程实录。 |
| `prompt.template` | `string` | 支持 `{{变量}}` 占位符的可复用模板。 |
| `prompt.origin` | `"recorded" \| "derived" \| "original"` | `recorded`（保留自原工程真实历史记录）、`derived`（基于参考或模板推导，`original` 必为 `null`）、`original`（本次显式提供的独立指令）。 |
| `prompt.rendered` | `string`（可选） | 本次渲染将 `prompt.template` 按当前 `variables` 展开后的文本，与 `prompt.original` 严格区分。 |
| `prompt.upstream` | `{ parentId, origin, hasOriginal }`（可选） | 衍生自上游 `motion.json` 时标明上游记录的来源与是否含原始提示词，与本次 `currentRunSource` 区分。 |
| `variables` | `Record<string, string>` | 可替换变量字典。 |
| `beats` | `{ at: number, action: string }[]` | 节拍切点列表，`at` 为**相对片段起点 `start` 的秒数**，按升序排列。 |
| `assets` | `{ role: string, path: string }[]` | 配套文件列表，所有 `path` 严格相对于 `motion.json` 所在目录。 |
| `rights` | `string` | 授权与展示范围标识，默认 `"local-only"`。 |
| `parentId` | `string \| null` | 衍生自上一条 `motion.json` 时填写上游 `id`，否则为 `null`。 |

### 额外字段兼容

- 读取上游 `motion.json` 时，按需保留非核心 JSON 数据字段（过滤原型污染键与本机路径泄露）。
- `impl-motion` 可写入轻量只读元信息（如 `aspectRatio`、`resolution`、`renderHint`），不影响核心 schema 互读。

## 安全与隐私边界（强制）

1. **纯数据原则**：`motion.json` 仅使用 `JSON.parse` 解析与字段校验，绝不执行其中任何代码、脚本、Shell 命令或动态导入。
2. **禁止越权路径与远程拉取**：`video` 与 `assets[].path` 禁止绝对路径（`/Users/...`、`C:\...`）、`~`、`file://`、`http(s)://` 或跨目录遍历（`..`）。绝不自动下载记录中的任何链接。
3. **本机私有路径隔离**：用户输入的原始素材路径仅保存在输出目录的 `local-sources.json`（标记 `localOnly: true`），绝不写入 `motion.json`、`timeline.json` 或 `render-params.json`。分享或提交 Git 时只携带 `motion.json` 与其 `assets` 中引用的相对产物。
