# 给「GitHub 管理会话」：改名 + 待推送 v0.6.0（2026-12-03）

## 一、本地已完成（不用你改）

```
✅ GitHub 用户名 godchen520 → ChenXY-dev，改了 4 个文件 / 5 处：
     .release/README.md（origin 说明）
     AGENTS.md（总监边界）
     README.md（安装命令）
     package.json（repository.url + homepage）
   ⚠️ npm scope @godchen520/... 未动（那是 npm 账号）
   ⚠️ CHANGELOG.md 未动
   · 你的 .github/workflows/publish.yml:7 还有一处旧名（注释）—— 你顺手改一下

✅ .gitignore 加 *.bak*
   （原来只有 *.bak / *.bak-*，挡不住 .bak2 / .bak.tmp）
   踩坑：gitignore 不支持行尾注释，已拆成独立注释行

✅ desktop profile 的插件源已改为 github:ChenXY-dev/collab-canvas
   （装在 E:\DeepSeek Harness\.dsh\profiles\desktop，当前仍是 0.4.0）
```

## 二、等你做：推 v0.6.0 + 发 npm

本地领先 origin/main **2 个提交**：

```
0711578 chore(改名+忽略): GitHub 用户名 godchen520 → ChenXY-dev；.gitignore 加 *.bak*
192a0f9 feat(release): v0.6.0 —— UI 话布接入 10 个 ui_* AI 工具（squash 后的发版提交）
本地 tag：v0.6.0
```

```bash
git pull --rebase origin main
git push origin main v0.6.0
npm publish                      # 0.6.0
npm view collab-canvas version   # 期望 0.6.0
# GitHub Release：tag v0.6.0，正文取 CHANGELOG 的 [0.6.0] 段
```

## 三、npm 发完之后告诉我（我来做 desktop 升级）

```bash
# 这些是本地环境操作，归总监：
dsh plugin --profile desktop add github:ChenXY-dev/collab-canvas
# 装完核对：node -e "console.log(require('E:/DeepSeek Harness/.dsh/profiles/desktop/node_modules/collab-canvas/package.json').version)"
# 期望 0.6.0
```

> 为什么要等：desktop 的 spec 是 `github:...`（跟随 main）。现在 main 还没 v0.6.0，
> 提前装只会装到 0.5.0 的代码。等 push 完再装，一次到位。

## 四、边界

```
我（总监）：本地 commit / squash / 本地 tag / build / deploy / 重启宿主 / 本地 profile 安装
你（GitHub）：pull / push / 远端 tag / GitHub Release / npm publish
```
