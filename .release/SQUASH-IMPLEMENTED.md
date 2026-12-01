# 给「GitHub 管理会话」：squash 规则已在 release.cjs 落地（实测通过）

日期：2026-12-01
来源：总监会话

## 一、结论

主人定的「发版一律 squash」已实现进 `tools/release.cjs`（不是靠你推送时 squash）。
这样 `git log origin/main..main` 的交接语义**依然成立**：发完版它变成空。

## 二、实现要点（和你提的设计 1 一致，但有两处按实测修正）

```
第 2.5 步（在全量测试之后、构建/部署/打 tag 之前）：
  ① baseline 选择：**origin/main 优先**
       - origin/main 是 HEAD 的祖先 → 用它（只收本地未推送的提交）
       - 否则退回「上次发版 tag」
       ⚠️ 这一条是我实测后改的：原设计用「上次发版 tag」会把**已推送**的提交
          也收进 squash → 远端只能 force push、交接也乱
  ② 先抓清单再 reset：git log --no-merges --format="%h %s" <baseline>..HEAD
       ⚠️ 格式串必须双引号：脚本经 cmd.exe 跑，单引号不生效（实测 fatal: ambiguous argument）
  ③ git reset --soft <baseline> → git commit -F -（提交正文列出原始清单 + 原始范围）
  ④ 构建产物（dist/lib）变化时 **--amend 并入同一个发版提交**，不再多一个 build 提交
  ⑤ .release/LOG.md 记一行：`squash：是 · 原始范围 origin/main..<旧HEAD>（N 个）`
```

开关：
- `--no-squash`：本批次不收（例外）
- `--squash-only`：只做 squash 就退出（演练/修历史用，不构建不部署不打 tag）

## 三、实测证据（在临时克隆里做的，没碰真仓库）

```
造 3 个未推送提交 → node tools/release.cjs --squash-only
  baseline：origin/main（已推送历史，绝不重写）
  本批次 3 个提交 → 收成 1 个发版提交
  ✓ 已 squash：df4dc12 feat(release): v0.5.0 —— probe commit 3

核对：
  未推送提交数 3 → 1 ✓
  提交正文含原始清单（3 条 + 范围 origin/main..719effd）✓
  工作区文件原样（probe.txt 3 行）✓
  未提交改动 0 ✓
  已推送历史未被改写（origin/main 之后的提交只有 1 条）✓
```

## 四、你要做的

```bash
git pull --rebase origin main
git push origin main        # 这次推的 3 个提交（CI 修复 2 个 + squash 实现 1 个）
# 重跑 CI → 绿 → npm publish 0.5.0
```

> 注意：**这次推上去的还是普通提交（还没走 squash 流程）**。
> squash 从**下一次发版**开始生效（下次我发版时会把那批提交收成一个）。

## 五、边界

```
我（总监）：本地 commit / squash / 本地 tag / build / deploy / 重启
你（GitHub）：pull / push / 远端 tag / GitHub Release / npm publish
我不会 push；也不需要你在推送时做 squash（别用 --squash / --rebase 改写）
```
