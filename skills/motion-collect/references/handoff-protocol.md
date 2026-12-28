# 本地库定位、案例衔接与 Orca Handoff 协议

## 1. 本地 `vibe-motion` 灵感库定位顺序

脚本无需调用者位于灵感库目录，也不依赖硬编码开发分支路径或前端服务在线，按以下优先级自动定位：

1. 命令行显式参数：`--library <dir>`
2. 环境变量：`VIBE_MOTION_LIB` 或 `VIBE_MOTION_DIR`
3. 本机用户配置：`~/.config/vibe-motion/config.json` 或 `~/.vibe-motion.json` 中的 `libraryPath` / `repoPath`
4. 本机 Orca 项目登记：`orca repo list --json` 中 `gitRemoteIdentity.canonicalKey == "github.com/vibe-square/vibe-motion"` 或 `displayName == "vibe-motion"`
5. 当前工作目录向上探测（含 `README.md` 与 `examples/TEMPLATE.md`）
6. Skill 所在目录向上探测（仅在仓库内直接调用时生效）

定位成功后，脚本优先复用仓库内 `scripts/cases.ts` 解析全部案例与 `public/demos/manifest.json`，若运行环境不支持直接加载 `.ts` 则自动回退至内置解析器。

## 2. 收录包目录结构

每次 `collect` 输出到独立目录（默认 `<工程目录>/.motion-collect/<id>/`），不修改原工程文件：

```text
<out>/<id>/
├── clip.mp4                     # 代表片段（H.264 yuv420p +faststart）
├── poster.jpg                   # 自动挑选的非黑场代表封面
├── motion.json                  # 共享交换文件（UTF-8，仅相对路径，无本机路径/私密信息）
├── case-draft.md                # 兼容 examples/TEMPLATE.md 与 scripts/cases.ts 的中文案例草稿
├── readme-row.txt               # 建议合入 README.md 索引表的一行
├── frames/
│   ├── frame-01-0.00s.jpg       # 供人工与 Agent 实看切点的关键帧
│   └── contact-sheet.jpg        # 关键帧联系表
├── .local/
│   └── local-provenance.json    # 仅本机保存：原视频路径、原起止时间与 SHA-256（禁止提交/分享）
└── .handoff/                    # 运行 handoff 后生成：消息正文、dry-run 计划、回执或离线导入清单
```

## 3. Orca Handoff 到 `bot:Motion`

- **默认安全模式（`--dry-run`）**：校验收录包完整性与隐私边界，探测本机 Orca 与 `bot:Motion`，写出 `.handoff/handoff-message.txt` 与 `.handoff/handoff-plan.json`，打印将执行的命令，**不实际发消息**。
- **测试模拟模式（`--mock-orca <mock.json>`）**：走完完整校验、摘要构造与模拟回执流程，绝不触达真实 Orca 或 `bot:Motion`。
- **正式移交（`--send`，仅在用户明确要求时使用）**：执行：
  ```sh
  orca orchestration send --to bot:Motion --type handoff \
    --subject '<摘要标题>' --body-file '<.handoff/handoff-message.txt>' --json
  ```
  移交内容仅包含本机收录包位置、摘要与授权提醒，绝不自动向仓库推送用户原片，也绝不绕过授权范围公开视频。
- **无 Orca 或目标 bot 离线回退**：自动生成 `.handoff/import-bundle.json`，明确返回 `collectionStatus: "local-saved-pending-import"`，用户可后续再执行移交、人工审阅合入，或直接把目录交给 `impl-motion` 复用。
