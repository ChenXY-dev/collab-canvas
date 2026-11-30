# 并行开发边界协议（话布文档 / UI 话布）

2026-11-30 定。主人把 collab-canvas 拆成两条开发线，各自一个会话：

| 线 | 负责 | 本文件约定的"我的范围" |
|---|---|---|
| **话布文档** | 本会话（role: 话布文档开发负责人） | 见下 §1 |
| **UI 话布** | 另一个分叉会话 | 见下 §2（我不动） |

工作目录是**同一个**（同一个 git 工作树、同一份部署副本），所以边界必须写死，避免互相覆盖。

---

## §1 话布文档线（本会话可改）

```
src/features/doc-canvas/**         宿主：08-prompt、03-state、04-persistence、05-mutations、
                                   06-rpc、07-tools、09-http、10-editor-code、11-canvas-extras、
                                   13-selref-context、14-scratch-splice、99-boot、00-bind
src/client/features/doc-canvas.js  话布文档的客户端（清单、查看器正文、撤销/重做、回收站）
lib/viewer-md.js                   查看器接管（.md 预览、工具栏、草稿、导入）
lib/doc-model.js                   md <-> 模型的纯逻辑
lib/selref.js                      选区引用（输入框引用话布内容）
canvas-docs/**                     数据：.canvases.json / .sessions / .trash / *.md
tools/test-{doc-model,doc-import,doc-delete,doc-trash,viewer-smoke,selref-offset,...}.cjs
docs/（话布文档相关文档）
```

## §2 UI 话布线（本会话**不**改）

```
src/features/ui-canvas/**
lib/ui/ui-canvas.js、lib/ui/ui-view2.js
src/client/features/ui-canvas-v2.js
ui-projects/**                     数据：项目 / 页面 / .trash
tools/test-ui-v2-*.cjs、test-ui-{fields,contract,export,blocks,migrate,lib,screen,decouple,...}.cjs
docs/UI-V2-DATA.md、docs/UI-REDESIGN-SPEC.md、docs/review/**（UI 侧截图）
```

## §3 共享文件（两边都可能需要改，规则：改要最小、改了要说）

| 文件 | 规则 |
|---|---|
| `dist/host.js` | **构建产物**。`node tools/build.cjs` 会把两条线的源码一起拼进去 → 重建是幂等的，谁重建都包含两边最新源码 |
| `lib/client.js` | 同上，`node tools/build-client.cjs` 按 5 个零件拼装 |
| `src/client/00-core.js`、`10-kit.js`、`20-shell.js` | 公共外壳。**只在必需时改**，改完立刻 `build-client` 并说明 |
| `package.json` / `cordis.patch.yml` | 只在必需时改（新增文件不在这里登记） |
| `tools/build.cjs`、`tools/build-client.cjs`、`tools/deploy.cjs`、`tools/lib/client-assemble.cjs` | 管道。改之前先在 commit message 里写明原因 |
| `tools/test-all.cjs`、`tools/verify-all.cjs` | 总入口。新增测试文件放 `tools/test-*.cjs` 即被自动发现（一般不用改） |
| `README.md` | 各自加自己的小节，不重排别人的 |

**构建冲突的唯一真实风险**：`dist/host.js` / `lib/client.js` 在两边都处于"已重建但未提交"时，后提交的会覆盖先提交的版本 —— 但因为重建是幂等的（读的是同一份源码），覆盖后内容仍然正确。**所以：提交前先 `git status` 看这两个文件是不是自己的改动；不是自己的就别 add。**

## §4 数据目录互不越界

```
canvas-docs/**   ← 话布文档线（本会话写）
ui-projects/**   ← UI 话布线（另一会话写）
```

任何"顺手整理/迁移/清理"**只做自己那一侧**。跨侧只读。

## §5 验证纪律

```
本会话每次交付前：
  1) node --check 改到的文件
  2) 自己那侧的专项测试（如 tools/test-doc-trash.cjs）
  3) node tools/test-all.cjs         ← 全量必须绿
  4) node tools/build.cjs / build-client.cjs（若改了宿主或客户端）
  5) node tools/deploy.cjs && node tools/verify-all.cjs
  6) 需要重启宿主（新增路由）→ tools/restart-dsh-web.ps1（用 WMI 分离进程启动，见下）
```

**若全量测试红了，且红在对方那侧的测试里**：不修对方代码，照实报告（哪个文件、哪条断言、为什么可能是对方正在改），由主人决定。

## §6 提交规范

```
话布文档： feat(话布文档): …  fix(话布文档): …  chore(话布文档): …
UI 话布：  feat(UI话布): …     fix(UI话布): …
共享：     chore(构建): …
```

一个提交只做一条线的事；跨线的改动要拆成两个提交。

## §7 部署与重启

- 只改 `lib/viewer-md.js` / `src/client/**`：`deploy` 后**刷新页面**即可
- 改了 `src/features/**`（新增路由等）：必须重启宿主
- 重启脚本 `tools/restart-dsh-web.ps1`：杀掉占用 3080 的进程 → 启动 dsh web
- ⚠️ 用 **WMI 分离进程**启动（`([wmiclass]'Win32_Process').Create(...)`），否则工具调用的子进程会被回收，脚本根本不会执行

## §8 开工前/收工前的三件事

```
开工：git log --oneline -5 看对方动过什么；git status 看有没有别人未提交的产物
改中：只碰 §1 的文件；共享文件改动越小越好
收工：test-all 绿 + 说明这次改了哪些"共享文件"
```
