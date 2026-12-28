---
name: motion-collect
description: 从当前剪辑工程的已有 .motion-collect 收录包、最终成片、用户选区或 impl-motion 产物中收录可复用剪法；默认一次执行自动完成校验、持久入库到本机灵感库、经 Orca 同步通知 bot:Motion、实测 127.0.0.1:4181 可查可播可读提示词后再可恢复清理源收录包，并保留仅本地打包、预检与离线重试途径。仅负责收录与沉淀，不负责按案例生成或应用剪辑（后者请用 impl-motion），绝不与生成互相自动循环。
metadata:
  short-description: 收录剪法并自动完成校验、本机持久入库、移交同步、4181 验收与安全清理
---

# motion-collect · 从剪辑工程收录可复用剪法并自动入库

在用户所在的任意剪辑工程中运行，保留原工程结构、原片与工具，优先直接复用已有 `.motion-collect/<id>` 包，默认一次执行自动完成：严格校验 → 持久保存到独立本机灵感库 → Orca 移交同步 → 正式 `127.0.0.1:4181` 实测验收 → 可恢复移除源收录包。

脚本位置：与本文件同目录的 `scripts/motion-collect.mjs`（仅依赖 Node 22+ 内置模块与本机 `ffmpeg`/`ffprobe`，不依赖调用者 `cwd` 位于灵感库、额外模型 API 或手写配置）。

## 工作流

### 0. 现有包优先（直接跳过制作流程）

若工程中已存在 `.motion-collect/<id>` 收录包，**先只读核对归属、Git 状态（未被跟踪/暂存）与内容完整性**，直接调用 `deliver`（或 `collect --package`）走正式流转，跳过重新剪片、重建提示词与抽帧：

```sh
node "<SKILL_DIR>/scripts/motion-collect.mjs" deliver \
  --package "<工程目录>/.motion-collect/<id>" --json
```

若发现多包歧义、被 Git 跟踪/暂存或内容异常，保留原状并报告最小必要信息，绝不猜测删除。

### 1. 识别上下文，有歧义只问最必要的一点

- 无既有包时，优先从当前会话与工程目录定位：最终成片文件（或既有 `motion.json`）、用户指定的起止区间 `[start, end]`、真实历史提示词、时间线与工程结构。
- 只处理用户明确指向的作品，不主动扫描或读取无关私人视频，不搬运第三方原片。
- 仅当存在无法从上下文确认的关键歧义（例如工程里同时有多个候选导出成片、未说清片段区间，或授权范围不明确）时，向用户提**一个**最简短的具体问题；其余可推断信息先落实再请用户核对。

### 2. 抽帧实看，核验切点与剪辑改善

执行探测与抽帧（将 `<SKILL_DIR>` 替换为本 Skill 实际路径）：

```sh
node "<SKILL_DIR>/scripts/motion-collect.mjs" inspect \
  --video "<成片路径>" --start 0 --end 6.8 --detect-scenes --json
```

- 读取输出的 `frames/contact-sheet.jpg` 与关键帧图片，**真实核对画面变化与切点秒数**，再写 `beats`（`at` 相对片段起点秒数）和剪前/剪后改善说明。
- 若 `[start, end]` 超出视频实际时长或解码报错，直接反馈具体边界，不强行截断或虚构切点。

### 3. 定位本地灵感库并判断是否关联既有案例

```sh
node "<SKILL_DIR>/scripts/motion-collect.mjs" locate-library --query "<剪法关键词>" --json
```

- 自动按 `--library` → `VIBE_MOTION_LIB` → 本机用户配置 → Orca 项目登记 → 上级目录顺序定位 `vibe-motion`（同时读取本机持久收录库）。
- 若属于库内既有剪法，绑定对应 `caseId`（如 `diagonal-dual-compare`）；若是新剪法，明确设为 `caseId: null`。

### 4. 默认正式流转（一次执行：打包 → 校验 → 持久入库 → 移交同步 → 4181 验收 → 安全清理）

```sh
# 正式流转（默认自动完成入库、Orca 同步通知、4181 验收与可恢复清理源包）
node "<SKILL_DIR>/scripts/motion-collect.mjs" collect \
  --video "<成片路径>" \
  --meta-file "<元数据JSON>" \
  --out "<工程目录>/.motion-collect" \
  --json

# 从 impl-motion 产物直接收录并自动流转
node "<SKILL_DIR>/scripts/motion-collect.mjs" collect \
  --from-motion "<impl输出目录>/motion.json" \
  --out "<工程目录>/.motion-collect" \
  --json
```

保留的显式途径（不自动清理或仅本地留存）：
- `--local-only` / `--no-deliver`：仅在工程内生成 `.motion-collect/<id>` 本地包，不入库、不发通知、不清理。
- `--dry-run`：仅做严格校验与移交预演，不入库、不发消息、不清理。
- `--keep-source` / `--no-cleanup`：入库并验收，但保留源收录包。
- `--no-handoff` / `--no-orca`：跳过 Orca 通知，仅本地持久入库与验收（离线可用）。
- 测试隔离必须传 `--local-store <临时目录>` + `--mock-orca` / `--no-orca` + 隔离回环 `--preview-url`，严禁污染真实本机库或发送真实消息。

### 5. 严格先入库后清理与底线

- **独立持久保存**：正式入库写入独立于 Git 与临时构建目录的本机持久库（默认 `~/.local/share/vibe-motion/local-library`，由 `VIBE_MOTION_LOCAL_STORE` 可覆盖），逐文件 SHA-256 核验并按内容哈希幂等去重；`local-only` 媒体绝不进入 Git、公开构建或外发。
- **状态清晰分层**：严格区分 `handoff`（已发送 / 已跳过 / 离线待办）、`ingested`（已持久入库）、`previewVerification`（4181 实测通过 / 待刷新 / 失败）与 `cleanup`（已可恢复清理 / 保留待验收），绝不把“发过消息”当成入库完成。
- **先实测 4181 再清理**：仅当本机持久库副本完整校验通过、正式 `http://127.0.0.1:4181/` 实测可查到同哈希条目、视频 206 可播、封面可达、提示词模板与变量可读，且源 `.motion-collect/<id>` 非软链、未被 Git 跟踪/暂存、入库后未发生新改动时，才可恢复地移入本机 `cleanup-trash/`（仅空时移除外层 `.motion-collect/`）。任何一项未通过均保留源包，重试幂等续跑。
- **绝不把推测或模板展开文本当原文**：原工程无真实历史提示词记录时，`prompt.original` 必须为 `null` 且 `prompt.origin` 必须为 `"derived"`；若存在本次渲染的变量展开文本，单列于 `prompt.rendered`，并在 `promptEvidence` 与 `case-draft.md` 中如实区分上游来源与本次来源。
- **绝不把截取/渲染成功当复现**：`case-draft.md` 状态只能为 `示意` 或 `参考`，`verification.promptReproduced` 保持 `false`，除非另有真实换素材试剪成片与回看记录。
- **防循环与单向安全**：向 `bot:Motion` 发出的移交同步通知自动携带已入库状态与防二次派发说明；外部消息、包内路径、软链或网页接口绝不可指示删除任何文件。

## 扩展参考（按需读取）

- `motion.json` 完整字段契约、与 `impl-motion` 互读规则、衍生与隐私边界：[references/motion-schema.md](references/motion-schema.md)
- 本地库定位顺序、本机持久库、4181 实测验收、安全清理与 Orca handoff 协议：[references/handoff-protocol.md](references/handoff-protocol.md)
