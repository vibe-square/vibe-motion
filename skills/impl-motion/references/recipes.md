# 内置剪辑引擎、素材契约与适配说明

## 灵感库自动定位顺序

`scripts/impl_motion.mjs` 在任意目录执行时按以下顺序定位 `vibe-motion` 灵感库（不依赖 `cwd` 是灵感库，不硬编码开发分支路径，不依赖前端服务在线）：

1. 显式命令行参数 `--library <路径>`
2. 环境变量 `VIBE_MOTION_HOME` 或 `VIBE_MOTION_LIBRARY`
3. 本机可选配置 `~/.config/vibe-motion/config.json` 或 `~/.vibe-motion.json`（字段 `libraryPath`）
4. 本机 Orca 项目登记（`orca repo list --json` 中 `github.com/vibe-square/vibe-motion` 或 `displayName === "vibe-motion"`）
5. 当前工作目录或脚本自身祖先目录（若恰好在仓库内运行）

定位成功后优先直接复用库内 `scripts/cases.ts` 与 `src/lib/prompt.ts`，若运行环境不支持直接加载 `.ts` 则自动回退内置纯 JS 解析器。

## 支持的剪辑引擎与必需素材

| 引擎 | 对应案例 / 场景 | 必需输入角色 | 核心视觉实现 |
| --- | --- | --- | --- |
| `diagonal-dual-compare` | `diagonal-dual-compare`（斜对角双窗对比） | `clipA`、`clipB`（2 段真实视频） | 暗色模糊真实底 + 左上/右下两扇完整 16:9 圆角窗口（无裁切） + 滑入就位 → 同动作起点同步播放与中央进度轨 → 峰值同时定格（缺位置时采用整窗高亮描边与四角取景角标，不盲圈中心；显式提供 `--focus-box`/`--focus-box-a`/`--focus-box-b` 时按归一化坐标精准框选）+ 另两角版本标签 + 底部结论 |
| `prompt-bar-live-verify` | `prompt-bar-live-verify`（提示词与成片同屏验货） | `main`（1 段真实视频） | 顶部高对比核验指令条按节拍逐句点亮并打勾（`▶` → `✓`） + 下方完整无裁切实测画面 + 末段收束结论条 |
| `split-seam-motion` | `split-seam-motion`（中缝动作对位分屏） | `clipA`、`clipB`（2 段真实视频） | 50/50 竖向分屏对齐动作起点 + 中缝高亮触发线 + 左右场景角标与节拍卡 |
| `corner-pip-walkthrough` | `corner-pip-walkthrough`（左下角画中画演示） | `speaker`、`screen`（2 段真实视频） | 开场讲解者全屏 → 切换为主画面全屏 + 左下角圆角讲解小窗 + 避让左下角的顶部节拍卡 |
| `beat-sequence` | 无 `caseId` 的新剪法 `motion.json` 及其他时间轴/快切/慢放/局部聚焦类案例（如 `point-first`、`progressive-cuts-slowmo`、`local-focus-spotlight`、`question-contrast` 等） | `main`（至少 1 段真实视频，可多段串剪） | 严格按 `beats` 与可选 `segments`（支持 `sourceStart`、`speed` 变速/慢放、`spotlight` 局部聚光灯）驱动剪辑与中文节拍排版，绝不静默回退到无关灵感库示例 |

## 缺关键素材的处理契约

- 调用 `plan` 或 `render` 前会用 `ffprobe` 校验所有必需输入是否存在且为有效可解码视频。
- 任意必需角色缺失或无法解码时，返回退出码 `2` 与结构化错误 `MISSING_REQUIRED_ASSETS`，明确列出缺失的角色名称与说明。
- **严禁行为**：绝不回退使用灵感库 `public/demos/*/demo.mp4` 冒充用户新作，也绝不生成虚假占位视频替代真实输入。

## 画幅、音频与重渲染

- **画幅 (`--aspect`)**：支持 `9:16`（默认 `720×1280`）、`16:9`（`1280×720`）、`1:1`（`720×720`）、`4:5`（`720×900`）或自定义 `WxH`（自动对齐偶数分辨率以兼容 `yuv420p`）。
- **音频 (`--audio`)**：
  - `auto`（默认）：仅当输入素材本身包含音轨时保留并同步裁剪主轨原声；输入无音轨时输出纯静音（`-an`）。**绝不擅自添加背景音乐或合成音轨。**
  - `mute`：强制静音输出（`-an`）。
  - `clipA` / `clipB` / `main` / `speaker` / `screen`：选用指定素材的真实原声。
  - `mix`：多输入均含真实原声时做等权混音。
- **JSON 作业规范 (`--spec job.json`)**：复杂多段剪辑（如精细 `segments` 切点、慢放 `speed`、局部 `spotlight` 坐标）可将参数写入 JSON 文件通过 `--spec` 传入。
- **本地重渲染 (`rerender.mjs`)**：每个输出目录自带 `render-params.json`、`timeline.json` 与 `rerender.mjs`。修改文案/节拍或传入 `--clip-a` / `--clip-b` 替换输入后即可直接 `node rerender.mjs` 重渲染；分享包在不含 `local-sources.json` 时也支持直接传新素材重渲染，且替换双窗素材未附新关注区坐标时自动退回整窗强调（`window`），并完整保持提示词来源语义与精确帧数。
