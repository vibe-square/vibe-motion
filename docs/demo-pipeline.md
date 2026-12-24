# 剪辑 Demo 批量渲染、验证与入库说明

本工具用于把本地可信的效果源码（`effects/batch-01/<slug>/effect.mjs` + `meta.json`）离线逐帧渲染成网页可直接播放的 9:16 短视频与封面，自动完成容器、画面质量与变体替换校验，并按稳定内容 ID 幂等入库到剪辑灵感库门户。

## 环境要求

- Node 22+（当前验证为 Node 26）与 `npm install`
- 本机已安装 `ffmpeg` / `ffprobe`（支持 `libx264`）
- 本机可用 Chrome / Chromium（自动优先探测系统 Google Chrome，也可用 `CHROME_PATH=/path/to/chrome` 指定）

## 常用命令

```sh
# 1. 批量离线渲染并验收全部效果（默认读取 effects/batch-01，输出到 .demo-build/batch-01）
npm run demo:render

# 仅渲染指定若干条（便于单条调试或重跑失败项）
npm run demo:render -- --only split-seam-motion,kinetic-type-interact

# 2. 复查上次渲染报告（区分渲染成功、变体成功与提示词独立复现）
npm run demo:report

# 3. 入库预检（dry-run，不修改任何仓库文件；失败项会被拦截并打印原因）
npm run demo:ingest:dry

# 4. 正式幂等入库（仅写入 demo.mp4、poster.jpg、public/demos/manifest.json，以及新案例文档与 README 索引）
npm run demo:ingest
```

## 校验项与状态区分

每条作品都会在 `.demo-build/batch-01/<slug>/` 生成：
- `demo.mp4`：720×1280、30fps、H.264（`yuv420p`、`+faststart`）、无音轨；超体积预算时自动重编码压小。
- `poster.jpg`：自动避开黑场与首尾过渡挑选的代表性封面帧。
- `contact-sheet.png`：8 个关键时间点的联系表（仅保留在 `.demo-build/` 供人工目检，不进入 `public/`）。
- `variant-diff.png`：默认参数与变体参数同时间点并排对比图（仅保留在 `.demo-build/`）。

自动验收涵盖：
1. **输入契约与安全审计**：检查 `meta.json` 必填字段、`prompt` 中 `{{变量}}` 与 `defaults`/`variant` 一致性，以及 `effect.mjs` 仅导入本地相对模块、无外部链接/网络请求/音频 API/`eval`。
2. **码流与解码**：`ffprobe` 校验分辨率、H.264 `yuv420p`、`+faststart`、帧率、帧数、时长、无音轨、体积预算，`ffmpeg -f null` 全片解码测试，以及真实浏览器 `<video>` 播放与非黑帧检查。
3. **画面质量与变体差异**：黑屏占比、纯色占比、冻结检测、绘图 `NaN` 与文字越界检测、跨作品重复检测，以及换用 `variant` 参数后必须产生可测量的视觉变化且无报错/越界。
4. **三类状态严格分开**：`renderPassed`（主渲染与播放通过）、`variantPassed`（换参验证通过）、`promptReproduced`（始终为 `false`，除非另有真实拍摄素材试剪成片与回看记录，绝不自动标成“已复现”）。

## 入库保护规则

- **失败阻断**：任一条目未同时通过 `renderPassed` 与 `variantPassed` 时，入库直接中止并列出可操作诊断。
- **零重复维护**：构建时 `vite.config.ts` 直接读取 `README.md`、`examples/*.md` 与 `public/demos/manifest.json`，前端不动态执行 `effect.mjs`。
- **保护手工内容**：若 `caseId` 对应已有 `examples/<caseId>.md`，入库绝不改写原文件，保留既有外部原片链接、作者、时间段、状态与提示词变量；仅对尚不存在的新 `caseId` 自动生成案例文档并向 `README.md` 幂等追加一行。重复运行不产生重复条目。
