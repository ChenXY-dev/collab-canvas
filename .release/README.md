# 发版与交接协议（2026-11-30 定）

三个会话共用一个仓库（`DSH Collab Doc`）和一个部署点（DSH profile 的 `collab-canvas` 副本）。
**部署点只有一个 → 发版必须单点**，由「共创话布总监」会话统一发。

## 角色

| 会话 | 职责 | 允许做的事 | 禁止 |
|---|---|---|---|
| 总监（本会话） | **本地**：审查、合并、发版、回滚 | 合并、`tools/release.cjs`、打**本地** tag、改部署、重启宿主 | **push / 碰远端 / 动 GitHub** |
| GitHub 管理会话 | 远端仓库：push、PR、Release、镜像、Actions | fetch / push / 打远端 tag / 发 Release | 改部署目录 / deploy / 重启宿主 |
| 开发会话 A/B | 各自功能开发 | 改自己的源码、跑自己那份测试、写交接单 | deploy / 打 tag / 重启 / push / `git add -A` |
| 主人 | 定需求、点验收 | — | — |

> 本地 ↔ 远端分界（2026-11-30 主人定）：`origin` = `github.com/ChenXY-dev/collab-canvas`。
> 总监只 commit / 打**本地** tag；**推不推、什么时候推，由 GitHub 管理会话决定**。
> 它要推什么，看 `git log origin/main..main` 与 `.release/LOG.md`。

## 开发会话：做完一个功能要做的三件事

```bash
# ① 只提交自己改过的文件（**绝对不要** git add -A：仓库里有别的项目的改动）
git add src/features/xxx tools/test-xxx.cjs
git commit -m "[rel] <一句话说明>"

# ② 跑全量测试（红了别交）
node tools/test-all.cjs

# ③ 写交接单（自动带上 HEAD、改动文件、测试结果）
node tools/release-request.cjs <会话名> -m "<这次做了什么>"
```

交接单落在 `.release/queue/<时间戳>-<会话名>.md`。**文件就是消息** —— 总监发版时会扫这个目录。

- 模板：`.release/queue/_TEMPLATE.md`（空表 + 每栏提示）
- **填写范例**：`.release/EXAMPLES/ui-dev-示例.md`、`.release/EXAMPLES/doc-dev-示例.md`
  （照这两份填「风险 / 回滚点」「验收建议」两栏，别只写"见上"）
- 注意：`.release/done/` 是**已发版归档**，不是范例目录

## 总监：发版一条命令

```bash
node tools/release.cjs --check     # 干跑：状态 + **squash 预览**（只读，不改历史、不构建不部署）
node tools/release.cjs             # 真发版：测试 → squash → 构建 → 部署 → 校验 → 打 tag → 记录
node tools/release.cjs --restart   # 额外重启宿主（改了 src/features/** 的接口/路由时必须）
node tools/release.cjs --no-squash # 例外：本批次不 squash（保留逐个提交）
node tools/release.cjs --squash-only # 只做 squash 就退出（**建议在临时克隆里演练**）
```

发版脚本会：
1. 预检：**只允许干净的工作区**（本插件相关的 `src/ lib/ dist/ tools/ docs/ canvas-docs/` 之外的文件不计）
2. 扫 `.release/queue/*.md`，把要发的交接单列出来
3. `node tools/test-all.cjs`（32 份）+ `node tools/build.cjs` + `node tools/build-client.cjs`
4. `node tools/deploy.cjs` + `node tools/verify-all.cjs`
5. 打 tag `release-YYYYMMDD-N`，写 `.release/LOG.md`，把交接单挪进 `.release/done/`

## 冲突与顺序

- 两个会话改了**同一个文件** → 总监合并前先跑全量测试，红的那份打回重写；不猜谁的意图。
- 会话之间不要互相 `git checkout` / `git reset`（共享工作区，会清掉别人的改动）。
- 仓库里有无关项目的改动（`numberlink-web/` 等）→ **谁都不许 `git add -A`**。
- 发版窗口：一次发版只带一个批次；发版过程中别的会话只提交到自己的文件，别改 `dist/`。

## 为什么不能各发各的

部署目录只有一份（`E:\DeepSeek Harness\.dsh\profiles\web\node_modules\collab-canvas`）。
两个会话同时 `deploy` → 后写的覆盖先写的，且 `dist/host.js` 与 `lib/client.js` 可能来自不同批次（错配）。
所以：**开发会话永远不 deploy、不打 tag、不重启宿主**，这些只由总监做。
