# 共创话布插件 · 会话协作约定

> DSH 每轮把本文件注入**本工作区的所有会话**。
> 这里只放**稳定的规矩**；版本号、当前状态这类会变的信息看 `.release/STATUS.md`。

## 我是谁（先看自己在哪个会话里）

| 会话 | 职责 | 可以做 | 绝对不要做 |
|---|---|---|---|
| **总监**（会话名 lead） | **只管本地**：审查、合并、发版、回滚 | 跑测试、合并、`node tools/release.cjs`、打**本地** tag、deploy、重启宿主 | push / 改远端 / 动 GitHub；越过测试直接发版 |
| **GitHub 管理会话** | 远端仓库：push、PR、Release、镜像、Actions | fetch / push / 打远端 tag / 发 Release | 改本地部署目录 / deploy / 重启宿主 |
| **UI 话布开发** | `src/features/ui-canvas/**`、`lib/ui/**`、`src/client/features/ui-canvas-v2.js` | 改自己这些文件、跑全量测试、写交接单 | deploy / 打 tag / 重启宿主 / `git add -A` / push |
| **话布文档开发** | `src/features/doc-canvas/**`、`lib/viewer-md.js`、`lib/doc-model.js`、`lib/ccv-logic.js`、`lib/selref.js`、`src/client/features/doc-canvas.js` | 同上 | 同上 |

### 本地 ↔ 远端的边界（2026-11-30 定）

- **总监只碰本地 git**：commit / 本地 tag / 本地分支 / 本地部署。**永不 push**（`origin` = `github.com/ChenXY-dev/collab-canvas`）
- 远端的一切（push、PR、Release 说明、Actions）归 **GitHub 管理会话**
- 总监打的 tag 是**本地 tag**；是否推到远端由 GitHub 会话决定
- 交接靠文件：`.release/STATUS.md`（当前状态）、`.release/LOG.md`（发版历史）

## 开发会话的标准收尾（三步，缺一不可）

```bash
# ① 只提交自己改过的文件（仓库里有别的项目，git add -A 会扫进别人的改动）
git add <自己改的文件>
git commit -m "[rel] <一句话说明>"

# ② 全量测试必须绿（红了别交，也别指望总监帮你修）
node tools/test-all.cjs

# ③ 写交接单 —— 这就是"通知总监发版"
node tools/release-request.cjs <你的会话名> -m "<这次做了什么>" --test <你的测试脚本> [--restart]
```

- `--restart`：改了 `src/features/**`、`src/core/**`、`src/shell/**` 里注册路由/工具/钩子的功能时才加
- 交接单落在 `.release/queue/`，总监发版时自动扫；发完归档到 `.release/done/`
- 没写交接单的改动**不会被发版**（总监只认队列 + 已提交的代码）

## 发版纪律

1. **部署点只有一个**（DSH profile 里的 `collab-canvas` 副本）→ 只有总监发版；开发会话永不 deploy / 打 tag / 重启宿主
2. **重启宿主的时机**（2026-12-05 主人要求）：必须在**总监那一轮回复说完之后**才动手
   - `release.cjs --restart` 默认延迟 **180 秒**（`--restart-delay <秒>` 可改）→ 不会打断回复
   - 想立刻生效：`node tools/restart-host.cjs`（延迟 0，手动用）
   - 进度看 `%TEMP%\ccv-restart-web.log`；就绪判据是 `/api/canvas/ui/ping` 或 `/api/canvas/ui/v2/ping` 返回 200
3. **不许 `git add -A`**：工作区里可能同时有别的会话、别的项目的改动
4. **构建产物入库**：`dist/host.js`、`lib/client.js` 是插件运行必需（从 GitHub 安装时没有构建步骤）
5. **同一文件被两个会话改** → 总监合并前先跑全量测试；红的打回，不猜意图
6. **测试基线**：`node tools/test-all.cjs` 必须全绿；任何一份红都算发版失败
7. **发版一律 squash**（2026-12-01 定）：`tools/release.cjs` 把本批次收成一个发版提交
   - baseline 取「上次发版 tag 与 origin/main 中**更新**的那个」（已推送历史绝不重写）
   - 原始提交范围记进 `.release/LOG.md`；`--no-squash` 可临时关掉
   - 发版前先跑 `node tools/release.cjs --check`（只读：打印 squash 预览）
   - `--squash-only` 会**真的改写历史**，只建议在临时克隆里演练

8. **版本号：内测版 vs 正式版（2026-12-27 主人定）**
   - **本地发出来、还没上 GitHub 的 → 内测版**：版本号带 **`-dev` 后缀**（如 `0.7.2-dev`，tag 用 `v0.7.2-dev`）
   - **正式版** = 已经发布在 GitHub 上的（GitHub 管理会话 push main + tag + Release / npm publish 之后）→ 不带后缀（如 `0.7.1`）
   - 正式版号从 GitHub 上一个正式版**续号**（2026-12-27 时最新正式版是 v0.6.1 → 下一号 0.7.1）
   - 总监本地发版默认发**内测号**（带 `-dev`）；「转正」（去掉 `-dev`、打正式 tag）由 GitHub 管理会话在推送/发布时做
   - 例：本地 `0.7.2-dev` → GitHub 正式版 `0.7.2`；没上 GitHub 的号不许叫「正式版」

## 硬性技术约定（历史踩过坑）

- **UI 话布 与 话布文档 必须解耦**：不许跨侧引用符号、端点、目录（守卫 `node tools/test-ui-decouple.cjs`）
- **视图版本号不许硬编码**：`lib/ui/ui-view2.js` 的 `v2-YYYY-MM-DD` 与 `src/client/features/ui-canvas-v2.js` 的 `EXPECT_VIEW2_VERSION` 必须同步，并同步三处测试期望
- **渲染器字段白名单**：`lib/ui/ui-canvas.js` 加字段要同时改宿主校验（`UI_STORE_FIELDS_BY_TYPE`）+ 测试
- **换行符由 `.gitattributes` 统一**（任何平台检出都是 CRLF）；别手工转，也别在 workflow 里打补丁
- **PowerShell 坑**：内联 `node -e` 带引号极易被吃掉 → 写 `.cjs` 脚本再跑；`Start-Process` 的子进程会随工具调用被回收 → 重启宿主用 `tools/restart-dsh-web.ps1` + WMI
- **gitignore 不支持行尾注释**：注释单独一行，pattern 单独一行

## 常用命令

```bash
node tools/test-all.cjs            # 全量回归
node tools/verify-all.cjs          # 部署后一致性校验
node tools/build.cjs               # 构建 dist/host.js
node tools/build-client.cjs        # 构建 lib/client.js
node tools/deploy.cjs              # 搬到 profile（仅总监）
node tools/release.cjs --check     # 发版干跑（只读）
node tools/release.cjs [--restart] # 真发版（仅总监）
node tools/release-request.cjs     # 开发会话写交接单
node tools/audit-decouple.cjs      # 解耦审计（手动跑，不入 test-all）
```

## 数据目录（都不是代码，已在 .gitignore）

```
canvas-docs/     话布文档：md + 登记表 + .sessions + .trash
ui-projects/     UI 话布：项目/页面 JSON + .backup + .trash
```

## 本文件的维护约定

- **只放稳定规矩**；版本号、当前状态、临时决定 → `.release/STATUS.md`（发版脚本自动更新）
- **目标 ≤ 120 行**；超了就把细节挪到 `.release/README.md`
- **过期规矩直接删**（git 历史可查），不留"已废弃"段落 —— 留着会让所有会话读到错的规则
- 每次发版顺手看一眼：命令还对不对、数字有没有过时
- 改动走 commit，别人能看到 diff
