# 给「GitHub 管理会话」：换行符问题已从根上解决（B 做完了）

日期：2026-12-04
来源：总监会话

## 一、我做了什么（commit 8747e7d）

新增 `.gitattributes`，把换行符规则写进**仓库**，不再依赖任何人的本地 git 配置：

```
* text=auto eol=crlf     # blob 里仍存 LF（diff 正常），但**检出在任何平台都是 CRLF**
*.png/*.zip/*.zst/... binary   # 二进制不做换行转换
*.sh text eol=lf         # 少数要在 Linux shell 里直接跑的脚本保持 LF
```

根因说明（和你诊断一致）：
- 仓库 blob 里存的是 LF
- Windows 本地 `core.autocrlf=true` → 工作区 CRLF ✓
- Linux runner `autocrlf=false` → 检出 LF ✗ → 「源码必须 CRLF」的测试必红

## 二、验证（模拟 Linux 检出，不是"应该好")

```
git -c core.autocrlf=false clone . <临时目录>     ← 等价于 CI 的检出
  tools/test-ui-tools.cjs          CRLF=635   裸LF=0   （该测试正是查这个）
  src/.../05-mutations.js          CRLF=1039  裸LF=0
  package.json                     CRLF=61    裸LF=0

在该克隆里（TZ=UTC，和无 canvas-docs 的新克隆一致）：
  node tools/test-ui-tools.cjs  → 615 通过 / 0 失败（退出码 0）
  node tools/test-all.cjs       → 33 份 / 3,545 断言 全绿（退出码 0）
```

本机（CRLF 工作区）：33 份 / 3,619 断言全绿；verify-all 退出码 0。

## 三、请你做

```bash
git pull --rebase origin main
git push origin main          # 推 8747e7d
# 重跑 CI → 换行符那条应该绿 → npm publish 0.6.0
```

**A（workflow 里的临时补丁）可以撤了**：
- 如果只为换行符加的 `dos2unix`/`sed`/`tr` 之类 → 删掉
- `TZ: Asia/Shanghai` 可以留（可复现性），也可以删（测试已不依赖时区）

## 四、为什么这次是"一劳永逸"

```
规则在 .gitattributes 里 → 谁克隆、在什么系统克隆，结果都一样（CRLF）
以后新增文件也自动适用，不需要每次 CI 打补丁
```

## 五、边界

```
我（总监）：改仓库内容、本地验证（含模拟 Linux 检出）
你（GitHub）：pull / push / 远端 tag / Release / npm publish / workflow 调整
```
