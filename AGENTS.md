# 共创话布插件 · 会话协作约定

> 这份文件会被 DSH 当作「工作区指令」自动读进每个会话的上下文。
> 三个会话（总监 / UI 话布开发 / 话布文档开发）共用这一个仓库和一个部署点，所以下面几条是硬规矩。

## 我是谁（先看自己在哪个会话里）

| 会话 | 职责 | 可以做 | 绝对不要做 |
|---|---|---|---|
| **总监**（会话名 lead） | **只管本地**：审查、合并、发版、回滚 | 跑测试、合并、`node tools/release.cjs`、打**本地** tag、deploy、重启宿主 | push / 改远端 / 动 GitHub；越过测试直接发版 |
| **GitHub 管理会话**（专门的一个会话） | 远端仓库：push、PR、Release、镜像、Actions | fetch / push / 打远端 tag / 发 Release | 改本地部署目录 / deploy / 重启宿主 |
| **UI 话布开发** | `src/features/ui-canvas/**`、`lib/ui/**`、`src/client/features/ui-canvas-v2.js` | 改自己这些文件、`node tools/test-all.cjs`、写交接单 | deploy / 打 tag / 重启宿主 / `git add -A` / push |
| **话布文档开发** | `src/features/doc-canvas/**`、`lib/viewer-md.js`、`lib/doc-model.js`、`lib/ccv-logic.js`、`lib/selref.js`、`src/client/features/doc-canvas.js` | 同上 | 同上 |

### 本地 ↔ 远端的边界（2026-11-30 主人定）

- **总监会话只碰本地 git**：commit / 本地 tag / 本地分支 / 本地部署。**永不 push**（`origin` = `github.com/godchen520/collab-canvas`）
- 远端的一切（push、PR、Release 说明、Actions、README 的 GitHub 展示）归 **GitHub 管理会话**
- 总监发版时打的 tag 是**本地 tag**；是否推到远端由 GitHub 会话决定
- 交接方式仍然是文件：`.release/LOG.md` 记录每次发版的 tag 与提交；
  GitHub 会话要推什么，看 `git log origin/main..main` + `.release/LOG.md` 即可

## 开发会话的标准收尾（三步，缺一不可）

```bash
# ① 只提交自己改过的文件（仓库里还有 numberlink-web 等别的项目，git add -A 会把别人的改动扫进来）
git add <自己改的文件>
git commit -m "[rel] <一句话说明>"

# ② 全量测试必须绿（红了别交，也别指望总监帮你修）
node tools/test-all.cjs

# ③ 写交接单 —— 这就是"通知总监发版"
node tools/release-request.cjs <你的会话名> -m "<这次做了什么>" --test <你的测试脚本> [--restart]
```

- `--restart`：改了 `src/features/**`、`src/core/**`、`src/shell/**` 里注册路由/工具/钩子的功能时才加
- 交接单落在 `.release/queue/`，总监发版时自动扫；发完会归档到 `.release/done/`

## 发版纪律

1. **部署点只有一个**（DSH profile 里的 `collab-canvas` 副本）→ 只有总监发版，开发会话永远不 deploy、不打 tag、不重启宿主。
2. **不许 `git add -A`**：工作区里可能同时有别的会话、别的项目的改动。
3. **构建产物入库**：`dist/host.js`、`lib/client.js` 是插件运行必需（从 GitHub 安装时没有构建步骤），发版时由总监重建并一起提交。
4. **同一文件被两个会话改** → 总监合并前先跑全量测试；红的打回，不猜意图。
5. **测试基线**：32 份测试 / 3,000+ 断言，任何一份红都算发版失败。
6. **发版一律 squash**（2026-12-01 主人定）：`tools/release.cjs` 会把本批次多个提交
   收成一个发版提交（`git reset --soft <上次发版 tag>` → 重新 commit），
   原始提交范围记进 `.release/LOG.md`（`baseline..HEAD（N 个）`）以便追溯。
   - 目的：远端 `main` 一次发版一个提交，`git log origin/main..main` 仍然好读
   - `git reset --soft` **只动 HEAD**，不碰工作区 → 三个会话的未提交改动不受影响
   - **发版前先跑 `node tools/release.cjs --check`**：它会打印「本批次会被收成什么」（只读，不改历史）
   - 例外：`--no-squash`（本批次不想收）；`--squash-only`（只做 squash 就退出，**建议在临时克隆里演练**）

## 硬性技术约定（历史踩过坑）

- **UI 话布 与 话布文档 必须解耦**：不许跨侧引用符号、端点、目录（守卫：`node tools/test-ui-decouple.cjs`，59 条）
- **不硬编码视图版本号**：`lib/ui/ui-view2.js` 的 `v2-YYYY-MM-DD` 与 `src/client/features/ui-canvas-v2.js` 的 `EXPECT_VIEW2_VERSION` 必须同步；改版本要同步 3 处测试期望（`test-ui-v2-client.cjs` 两处、`test-ui-screen.cjs` 一处）
- **渲染器（`lib/ui/ui-canvas.js`）只认字段白名单**：加字段要同时改渲染器 + 宿主校验（`UI_STORE_FIELDS_BY_TYPE`）+ 测试
- **文件用 CRLF**（Windows 仓库），别整文件重排版，否则 diff 会淹掉真实改动
- **PowerShell 工具坑**：内联 `node -e` 带引号极易被 PowerShell 吃掉 → 写 `.cjs` 脚本文件再跑；`Start-Process` 起的子进程会随工具调用被回收 → 重启宿主用 `tools/restart-dsh-web.ps1` + WMI 启动

## 常用命令

```bash
node tools/test-all.cjs          # 全量回归（32 份）
node tools/verify-all.cjs        # 部署后一致性校验
node tools/build.cjs             # 构建 dist/host.js
node tools/build-client.cjs      # 构建 lib/client.js
node tools/deploy.cjs            # 搬到 profile（仅总监）
node tools/release.cjs --check   # 发版干跑（仅总监）
node tools/release.cjs [--restart]  # 发版（仅总监）
node tools/audit-decouple.cjs    # 解耦审计（手动跑，不入 test-all）
```

## 数据目录（都不是代码，已在 .gitignore）

```
canvas-docs/     话布文档的 md + 登记表 + .sessions + .trash
ui-projects/     UI 话布的项目/页面 JSON + .backup + .trash
```

详细协议见 `.release/README.md`；发版历史见 `.release/LOG.md`。
