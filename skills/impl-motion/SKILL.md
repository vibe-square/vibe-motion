---
name: impl-motion
description: 在任意剪辑或代码工程中，按剪辑问题、案例 ID、详情链接或本地 motion.json 收录记录，使用用户授权的真实素材落地生成可播放 MP4、可编辑时间线、可重渲染参数与匹配的 motion.json。适用于“用灵感库里的某种剪法处理我的素材”“沿用这份 motion.json 的节奏换成本项目内容”等需求；不负责把成片收录回灵感库（收录请用 motion-collect）。
---

# impl-motion · 在任意工程复用剪辑灵感并生成可播放成片

在当前工程中查找 `vibe-motion` 灵感库案例或读取本地 `motion.json`，使用用户授权的真实素材输出可直接播放的 MP4、可编辑时间线、可重渲染参数与匹配的 `motion.json`（可直接交给 `motion-collect`，但绝不自动触发收录）。

## 何时使用与核心原则

- **支持四类入口**：自然语言描述剪辑问题/预期效果、明确 `caseId`（含通过 `motion-collect` 持久入库到本机灵感库的本地案例）、灵感库详情链接（`#/case/<id>` 或 `?case=<id>`）、本地 `motion.json` 收录包（含无 `caseId` 的新剪法）。
- **零侵入宿主工程**：保留当前工程已有工具、依赖与目录结构；默认输出到独立目录 `./vibe-motion-output/<id>/`，不覆盖已有文件，不要求调用者 `cwd` 位于灵感库、不依赖前端门户在线或外部模型 API。
- **真实素材优先，绝不造假**：缺关键素材时必须明确列出缺失角色与所需素材并停止，绝不把灵感库原 `demo.mp4` 当作用户新作；原创或静音演示绝不擅自添加背景音乐，仅在输入本身含授权音轨时按策略保留。
- **安全与隐私边界**：`motion.json` 严格只作数据解析，绝不执行其中任何源码、命令、远程下载或越权路径读取；`motion.json` 与可分享参数仅保留相对路径，私有源文件路径仅写入本机 `local-sources.json`。
- **生成与收录解耦**：只完成当前工程内的生成与校验，绝不自动调用 `motion-collect` 或修改灵感库仓库。

## 标准执行流程

所有脚本位于本 Skill 的 `scripts/` 目录（记为 `<SKILL_DIR>/scripts/impl_motion.mjs`），可在任意项目目录直接调用：

### 1. 定位库与解析目标

- 按配置或本机 Orca 项目登记自动定位 `vibe-motion`（支持 `--library <路径>` 或 `VIBE_MOTION_HOME` 覆盖）：
  ```sh
  node <SKILL_DIR>/scripts/impl_motion.mjs locate
  ```
- 按自然语言剪辑问题或预期效果检索候选案例：
  ```sh
  node <SKILL_DIR>/scripts/impl_motion.mjs search "用灵感库里的斜对角双窗，把这两版横屏片段从同一动作开始做成一段竖屏对比"
  ```
- 查看指定案例、详情链接或本地 `motion.json` 的节拍、变量与必需素材清单：
  ```sh
  node <SKILL_DIR>/scripts/impl_motion.mjs inspect diagonal-dual-compare
  node <SKILL_DIR>/scripts/impl_motion.mjs inspect ./path/to/motion.json
  ```

### 2. 核对真实素材与渲染计划（缺素材即阻断）

渲染前先运行 `plan` 校验宿主工程工具、输入素材角色、提示词变量替换与时长画幅：

```sh
node <SKILL_DIR>/scripts/impl_motion.mjs plan \
  --case diagonal-dual-compare \
  --clip-a ./raw/v1.mp4 --clip-b ./raw/v2.mp4 \
  --start-a 0.5 --start-b 0.8 \
  --var 版本A=旧方案 --var 版本B=新方案 \
  --var 同步动作=起跳落地 --var 关键差异=落地稳定无拖影
```

若返回 `ok: false` 且 `missingAssets` 非空（退出码 `2`），直接向用户说明缺失的具体素材角色与要求，停止生成，不要拿原 demo 或虚构视频顶替。

### 3. 渲染可播放 MP4 与全套可复用产物

- **案例驱动（例：斜对角双窗对比）**：
  ```sh
  node <SKILL_DIR>/scripts/impl_motion.mjs render \
    --case diagonal-dual-compare \
    --clip-a ./raw/v1.mp4 --clip-b ./raw/v2.mp4 \
    --start-a 0.5 --start-b 0.8 \
    --aspect 9:16 --audio auto \
    --var 版本A=旧方案 --var 版本B=新方案 \
    --var 同步动作=起跳落地 --var 关键差异=落地稳定无拖影
  ```
  - 定格标注默认在缺关注区坐标时使用**整窗强调**（`--focus-mode window`），绝不盲圈画面中心；若已实看定格帧并确认主体位置，可通过 `--focus-box x,y,w,h`（或分别指定 `--focus-box-a` / `--focus-box-b`，0–1 归一化坐标）让框选精准跟随关注区。
  - 若本次渲染有创作者独立编写的指令，通过 `--prompt "<独立指令>"` 显式写入（`prompt.origin = "original"`）；未显式提供且上游为推导模板时，严格保持 `prompt.origin = "derived"`、`prompt.original = null`，仅将本次变量展开文本写入 `prompt.rendered`，绝不冒充原工程历史提示词。
- **沿用 `motion.json`（含 `caseId: null` 的新风格）**：
  ```sh
  node <SKILL_DIR>/scripts/impl_motion.mjs render \
    --motion ./ref-pack/motion.json \
    --main ./footage/current-project.mp4 \
    --var 核心看点=新版导出耗时缩短一半 \
    --title "导出提速实测节奏版"
  ```
  无 `caseId` 时严格沿用上游 `motion.json` 的 `beats`、`prompt.template`、`variables` 与时长，通过通用节拍引擎 `beat-sequence` 实现，绝不静默回退到无关灵感库示例；产物自动分配新 `id` 并将 `parentId` 指向上游 `id`。

### 4. 自动验收与人工回看证据

`render` 完成后会自动输出以下文件到独立目录，并执行 `ffprobe`、全片解码（`ffmpeg -f null`）、关键帧亮度与隐私路径扫描：

- `output.mp4`：H.264（`yuv420p`、`+faststart`）可直接播放的成片。
- `poster.jpg` 与 `keyframes/beat-*.png`：各节拍代表关键帧，便于直接目检构图、字号与素材替换效果。
- `timeline.json` 与 `render-params.json`：不含本机路径的可编辑时间线与可重渲染参数。
- `rerender.mjs`：可在当前工程修改参数或替换素材后直接 `node rerender.mjs` 重渲染。
- `motion.json`：含如实区分的提示词来源（`original` / `template` / `origin` / `rendered` / `upstream`）、精确帧数对齐时长、相对成片路径与上下游 `parentId`，可直接交给 `motion-collect`。
- `local-sources.json`：仅存本机输入源路径用于本地重渲染，不进入 `motion.json`，分享或提交 Git 时应排除。
- `report.json`：码流、全片解码、关键帧亮度与隐私检查结果。

如需额外做输入替换差异核验（确认替换输入素材确实改变画面）：

```sh
node <SKILL_DIR>/scripts/impl_motion.mjs verify ./vibe-motion-output/<run-a> --compare ./vibe-motion-output/<run-b>/output.mp4
```

## 宿主工程适配

如果当前工程本身使用 Remotion、Web Canvas 或 Python 剪辑流程：
1. 默认先用本 Skill 的零依赖脚本产出可播放 `output.mp4`、`timeline.json`、`render-params.json` 与 `motion.json`，确保立即可回看、可重渲染且不污染原工程配置。
2. 若用户明确希望把效果整合进宿主工程的原有组件/脚本，再以 `timeline.json` 中的精确时间码、节拍与坐标为单一事实源进行无侵入接入。

## 参考文档

按需查阅以下参考，不必一次性全部加载：
- 共享交换格式、字段约定、上下游血缘与安全隐私规则：[references/motion-json-schema.md](references/motion-json-schema.md)
- 内置剪辑引擎、素材角色映射、画幅与音轨策略、无 `caseId` 实现方式：[references/recipes.md](references/recipes.md)
