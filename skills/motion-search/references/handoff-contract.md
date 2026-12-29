# 选前只读、防跨轮选错与交接 impl-motion 契约

## 1. 选前只读与零副作用

在用户明确选定具体方案之前：
- 只允许执行 `motion-search.mjs` 的只读子命令（`locate`、`search`、`inspect-segment`）。
- 绝不在用户工程目录创建、修改或删除任何文件（包括 `vibe-motion-output/`、`.motion-collect/`、临时脚本或工程配置）。
- 绝不替用户做选择，不并行渲染 A/B/C 三条样片，不调用 `motion-collect`，不发送 Orca 通知或推送 Git。

## 2. 防歧义与跨轮选错

1. 每次输出 A / B / C 三个方案时，标明组号（`第 1 组`、`第 2 组`……）并为每个选项附简短区分名（如 `A｜节拍重音三连卡`）。
2. 当用户回复 `换一组` 时，记录上一组展示过的案例 ID 并通过 `--exclude` 排除，输出 `第 2 组` 三个新方案。
3. 当用户回复 `A`/`B`/`C`、`1`/`2`/`3` 或方案名称时：
   - 默认对应**最近一组**中唯一匹配的方案；
   - 交接前必须先明确复述确认：`已锁定 第 N 组 · <代号>（<方案名>），目标区间 <起止时间或句段锚点>`；
   - 若用户同时提到与最新组不一致的旧方案名称或编号冲突，只问一句确认（例如“你是选第 2 组的 B《……》，还是第 1 组的 B《……》？”），绝不猜错执行。

## 3. 选后交接 `impl-motion`

用户选定后，调用只读 `handoff` 生成与 `impl-motion` 一致的交接载荷：

```sh
node "<SKILL_DIR>/scripts/motion-search.mjs" handoff \
  --choice B \
  --round 1 \
  --title "<方案名>" \
  --case "<真实 caseId，原创建议则省略>" \
  --start <起始秒> \
  --end <结束秒> \
  --aspect <画幅> \
  --asset clipA=./raw/v1.mp4 \
  --asset clipB=./raw/v2.mp4 \
  --var 键=值 \
  --beat "0=切点动作"
```

交接必须完整保留以下字段：
- **目标段范围**：`start`、`end`、`duration`（无时间码时保留 `anchor` 句段锚点与前后上下文 `beforeContext`/`afterContext`）。
- **素材角色映射**：`clipA`/`clipB`、`speaker`/`screen` 或 `main` 与各自对齐起点。
- **剪法标识**：真实库内/本机 `caseId`、本地 `motionPath`，或原创建议的 `caseId: null`。
- **切点与变量**：适配该片段后的 `beats` 与 `variables`。
- **诚实可执行状态**：
  - `execution.directRenderable === true`：可直接运行 `handoff.planCommand` / `handoff.renderCommand`（或传 `handoff.implMotionSpec` 给 `impl_motion.mjs plan --spec`）；仅当用户**已明确要求执行**时才执行，且只处理选定段。
  - `execution.directRenderable === false`：明确列出 `execution.missingAssets` 与 `execution.note`，说明需补哪些素材或需在宿主工程（Remotion / AE / 剪辑软件）按切点手动落地，绝不把不可渲染方案伪装成可直接渲染。

## 4. 与 `impl-motion` / `motion-collect` 的职责边界

- `motion-search`：拿不准怎么剪 → 给出 A/B/C 三选一 → 选后输出交接计划/命令。
- `impl-motion`：已明确剪法（或收到 `motion-search` 选定交接）→ 针对选定段执行 `plan` / `render` 生成成片。
- `motion-collect`：成片完成后由用户主动触发收录；`motion-search` 绝不触发收录。
