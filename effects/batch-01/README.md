# batch-01 · 首批 10 组原创剪辑效果与中文提示词

本目录是「10 组精品 Demo + Prompt」的生产输入，由 Claude Code 负责内容与渲染源；批量渲染、入库整合、Dashboard 预览由 Antigravity 负责。所有画面均为浏览器原生 Canvas 2D 绘制的原创矢量图形与文案，不含第三方视频、角色、音乐、音轨、水印或公众人物。

## 目录与接口约定

```text
effects/
├─ shared/
│  ├─ math.mjs      缓动、确定性伪随机、文本/参数解析
│  └─ draw.mjs      Canvas 2D 绘制工具（圆角矩形、渐变、折行、胶囊标签等）
└─ batch-01/
   ├─ <slug>/
   │  ├─ effect.mjs  仅依赖 ../../shared/*.mjs 的 ES 模块，导出同步函数 draw(ctx, t, width, height, params)
   │  └─ meta.json   生产元数据（UTF-8 对象）
   └─ README.md       本说明
```

- `draw(ctx, t, width, height, params)`：`t` 从 0 起、单位秒；对同一 `t` 和 `params` 输出完全确定的一整帧（不使用 `Math.random`、`Date`、网络或外部字体文件）；画布由调用者按 720×1280 建好并等待字体就绪；内部会按 `width/720`、`height/1280` 等比缩放。
- 首批规格：9:16，720×1280，30fps，时长 5.0–6.2 秒，无音轨。
- `meta.json` 字段：`id`（与 slug 一致）、`caseId`（对应既有案例 Markdown 文件名去扩展名；新增剪法用 slug）、`title`、`problem`、`technique`、`outcome`、`duration`、`prompt`、`defaults`、`variant`、`beats`、`source`、`promptOrigin`。
- `defaults` 与 `variant` 的键与提示词里的 `{{变量}}` 一一对应；两组值均为非空字符串，换用 `variant` 后文案、配色、场景或节拍会实际变化。
- 提示词未做真实素材试剪，`promptOrigin` 只标「原创」或「根据观察推导」；`source` 记录原创说明或参考出处与时间段，未改写或删除 `examples/` 中的旧记录与外部链接。

## 10 组清单

| # | id / slug | caseId | 剪法 | 默认演示 | 变体变化 |
| --- | --- | --- | --- | --- | --- |
| 1 | `split-seam-motion` | `split-seam-motion` | 中缝动作对位分屏 | 网球上挥 + 棒球挥棒贴齐中缝，滑铲伸腿越缝挑球 | 羽毛球扣杀 + 乒乓弧圈；下压变冷色，跨步拍篮球 |
| 2 | `kinetic-type-interact` | `kinetic-type-interact` | 字与手和界面互动 | 换风格 / 点亮它 / 再循环 / 全收走，单指点亮三键 | 换材质 / 点三下 / 倒着放 / 都清空，双指交替点亮 |
| 3 | `double-action-impact` | `double-action-impact` | 跨镜头动作重叠 | 印章压纸箱 vs 回形针；A 漏接触、B 回退重演 | 咖啡杯落木桌 vs 咖啡豆；全景与近景重演落点 |
| 4 | `whip-silhouette-release` | `whip-silhouette-release` | 同向快切接留白释放 | 帆船→电车→石柱→热气球快切，鸟影过渡到群鸟与吊桥 | 蓝色海浪→缆车→木栈桥→滑翔伞，冷色晨雾与蓝桥 |
| 5 | `progressive-cuts-slowmo` | `progressive-cuts-slowmo` | 短帧快切接骤慢释放 | 排球 5 个递增短镜（0.28→0.48s）切 3.16s 滞空慢镜 | 60fps 变体：羽毛球劈杀，换球种与冷色板 |
| 6 | `point-first` | `point-first` | 开头更快说到重点 | 寒暄对照 → 先说“核对待办” → 待办点击 → 原文指“小林/周五” | 周报场景：先说“核对数字” → 数据页核对 3 处数字 |
| 7 | `question-contrast` | `question-contrast` | 概念同屏对照 | 苹果：切水果 vs 发布会，两句同屏 + 最后解释 | 小米：熬粥 vs 新车（冷调蓝绿板），同样同屏对照 |
| 8 | `local-focus-spotlight` | `local-focus-spotlight` | 局部聚焦遮罩推镜（新增） | 数据分析面板：指标卡→折线峰值→重试日志，回全图留 01/02/03 | 代码审查面板：第 12 行空指针→报错堆栈→应用修复 |
| 9 | `shape-match-transition` | `shape-match-transition` | 同形同位转场（新增） | 杯口→黑胶唱片外缘→火车圆窗，圆心与半径连续匹配 | 橙子果肉→镜头光圈→圆月，冷色夜空与银蓝窗框 |
| 10 | `rhythmic-type-layout` | `rhythmic-type-layout` | 节拍分组排版（新增） | 100 BPM：快/准/停三句每 2 拍切换，第 2 拍压色块，第 6 拍收束 | 120 BPM：说/做/看，更快节奏、不同文案与总时长 |

## 与既有内容的关系

- 第 1–7 组使用既有案例作为 `caseId`，未新建或覆盖 `examples/`。其中 5 组外部参考只保留剪法观察与变量语义（来源与时间段写在各 `meta.json` 的 `source` 中），2 组文字示意据原文案制作原创界面/字卡演示。
- 第 8–10 组为新增剪法，`caseId` 等于 slug。整合者如需为它们建立 `examples/*.md` 条目、同步 README 索引或更新门户解析，由整合者另行处理。
- 每个 `meta.json` 是单一数据源：门户展示字段（标题、来源、提示词变量、默认值/变体、beats）应直接从 `effects/batch-01/*/meta.json` 生成或引用，避免人工二次维护；前端不要动态执行不可信脚本，`effect.mjs` 仅由构建/渲染侧静态导入。

## 验证情况与限制

- 已用本地临时 Canvas 渲染器验证：10 个目录结构完整；`meta.json` 字段齐全；提示词变量与 `defaults` / `variant` 键一一对应且两版有差异；模块可导入并导出 `draw`；按 30fps 逐帧扫描默认值与变体无异常；同一 `t` 两次绘制像素一致；关键 `beats` 时间点在 720×1280 下可正常绘制。上述结果只说明渲染源与元数据可用。
- 尚未用真实素材试剪，未编码成片，无音轨；未在浏览器 Chromium 上做真机字体回退验证，字体依赖系统无衬线/等宽/宋体回退链。
- 按分工，批量渲染、时长/帧数检查、门户预览与入库整合由 Antigravity 负责；本目录未改动 `README.md`、`examples/`、`src/`、`scripts/`、`tests/` 等共享文件。
