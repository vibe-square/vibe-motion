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

## 3. 本机持久灵感库、4181 实时验收与安全清理

- **本机持久库位置**：默认 `~/.local/share/vibe-motion/local-library`（可用 `--local-store` 或 `VIBE_MOTION_LOCAL_STORE` 隔离测试），完全独立于源工程、Git 仓库和 `.preview/releases/` 构建目录。
  - `packages/<id>/`：逐文件 SHA-256 校验后的完整独立副本（不含 `.local/` 或 `.handoff/`）。
  - `index.json`：原子写入的内容哈希索引与幂等去重表。
  - `delivery-state/<id>.json`：记录已入库、已发送/离线待办、4181 验收与清理状态，支持失败/中断后幂等续跑。
  - `cleanup-trash/<id>-<stamp>/`：源包通过全部门禁后可恢复移出的归档位置。
- **正式 4181 实时服务与验收**：`scripts/preview.ts` 与 `vite.config.ts` 通过只读回环端点 `/__local_library/cases.json` 与 `/__local_library/files/<id>/<relPath>`（支持 HTTP 206 `Range` 播放，拦截 `.local/`、`.handoff/` 与软链逃逸，无任何删除/写入接口）实时加载本机持久库；`npm run build` 产出的公开 `dist/` 不含任何 `local-only` 内容。
- **清理门禁（缺一即保留源包）**：
  1. 本机持久库副本逐文件 SHA-256 与严格校验通过；
  2. 正式 `http://127.0.0.1:4181/` 身份为 `vibe-motion-local-preview`，可查到同 `contentSha256`/`clipSha256` 的确切条目，提示词模板与变量可读，视频 `Range` 206 与封面 200 均通过；
  3. 源目录为非软链的 `.motion-collect/<id>`、未被 Git 跟踪或暂存、内容自入库后无新改动；
  4. 仅在满足上述全部条件后可恢复移出源包，且仅当外层 `.motion-collect/` 不含其他包或用户文件时才移除空目录。

## 4. Orca Handoff 到 `bot:Motion`

- **默认正式流转（`deliver` / `collect`）**：完成本机持久入库后自动向 `bot:Motion` 发送带防循环与已入库上下文的 `handoff` 同步通知（同内容哈希已发过时幂等跳过），再执行 4181 实测验收与安全清理；不把“发过消息”当成入库完成。
- **预检与隔离模式**：`--dry-run` 仅校验并写出 `.handoff/handoff-plan.json`（不入库、不发送、不清理）；`--local-only` 仅打包不流转；`--mock-orca <mock.json>` 用于自动化测试隔离，绝不触达真实 Orca。
- **无 Orca 或目标 bot 离线回退**：仍保留本机持久库或本地导入包清单 `.handoff/import-bundle.json`，清晰标注离线待办状态，恢复后重跑 `deliver` 即可幂等续接。
