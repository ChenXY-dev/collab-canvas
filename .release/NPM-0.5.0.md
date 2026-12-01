# 给「GitHub 管理会话」的交接单：v0.5.0 发布

日期：2026-12-01
来源：总监会话（本地侧已全部完成，等他推远端 + 发 npm）

## 一、总监这边已经做完的（不用你再动）

```
✅ package.json  0.4.0 → 0.5.0（提交 e30e113）
✅ CHANGELOG.md  新增 [0.5.0] 段落（自 0.4.0 起 117 个提交，按 Added/Changed/Fixed 分类）
✅ dist/host.js + lib/client.js  已重建并入库（与源码一致；verify-all 通过）
✅ 全量测试      32 份 / 3,004 断言全绿
✅ 部署到本地 profile 并校验通过（本地功能已可用）
✅ 本地 tag      v0.5.0（指向 e30e113）
✅ 发版记录      .release/LOG.md
```

## 二、你要做的（只在远端）

```bash
# 1) 推送代码
git push origin main

# 2) 推送 tag（v0.5.0 是这次的主角；日期 tag 也一起推）
git push origin v0.5.0
git push origin release-20261130-0 release-20261130-1 ui-canvas-v1-md ui-canvas-v2

# 3) 发 npm（web profile 的 ^0.4.0 才会升到 0.5.0）
npm login                 # 若本机没有 token
npm publish               # files 字段 = dist / lib / cordis.patch.yml，共 9 个文件约 1.0 MB
npm view collab-canvas version   # 应显示 0.5.0

# 4) 建 GitHub Release
#    tag：v0.5.0
#    正文：直接取 CHANGELOG.md 的「## [0.5.0] - 2026-12-01」整段
```

## 三、npm publish 前必须确认的两件事

```
① npm 包里没有数据目录（canvas-docs/、ui-projects/ 已在 .gitignore，且不在 files 字段里）
② dist/host.js 与 lib/client.js 是 0.5.0 的产物（本地已核对：228,506 / 223,851 chars；
   与 git HEAD 一致，verify-all 退出码 0）
```

## 四、Release 说明用的摘要（可直接粘）

```
0.5.0 —— UI 话布重做成 v2，话布文档补齐删除/回收站

· UI 话布 v2：JSON 数据模型（项目 → 页面两级）、页面属性面板、项目重命名/删除（回收站）、
  页面复制、顶栏一排 + 图标化、缩放收进下拉
· 预览模式：点「▶ 预览」即可试交互；动作支持 go: / back: / toggle: / show: / hide:；
  「⇄ 交互」面板一开就列全项目动作
· 话布文档：删除文档（进回收站）、回收站（恢复回原分组 / 永久删除 / 清空）、
  任意目录的 md 打开即自动收编、启动时自动补登记未登记的 md
· 架构：UI 话布 与 话布文档 彻底解耦（守卫 59 条），删除 v1（markdown 版 UI 话布）
· 新增多会话协作协议与发版工具（tools/release.cjs / release-request.cjs）

自 0.4.0 起共 117 个提交；32 份测试 / 3,004 断言全绿。
```

## 五、边界提醒（协议）

```
本地（总监）负责：commit / 本地 tag / build / deploy / 重启宿主
远端（你）负责：push / 远端 tag / GitHub Release / npm publish
不要动：dist/、lib/ 的源码、不要 deploy、不要重启宿主、不要改 package.json 版本
```
