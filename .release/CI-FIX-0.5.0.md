# 给「GitHub 管理会话」：两个 CI 失败已在本地修完（commit 3cb9154）

日期：2026-12-01
来源：总监会话

## 一、我改了什么（本地，未推送 —— 推是你的活）

```
commit 3cb9154  test(CI): 两个环境依赖修掉 —— 测试在 UTC 与「无 canvas-docs 的新克隆」里也全绿
```

| 文件 | 原来 | 现在 |
|---|---|---|
| `tools/test-doc-trash.cjs` | J30 断言写死 `2026-11-30 10:00`（+08:00 下的本地时间）→ UTC 下渲染成 02:00 → 假红 | 期望值**按同一套本地时间规则现算**，任何时区都成立 |
| `tools/test-ui-lib.cjs` | 找不到 `canvas-docs/` 里的真实样本就 `process.exit(1)` → CI 必然红 | 有就验、没有就**跳过并打印原因**（与 test-doc-model* 一致） |

## 二、验证（不是"应该绿"，是真跑过）

```
① tools/test-doc-trash.cjs
     TZ=UTC              → 241 通过 / 0 失败
     TZ=Asia/Shanghai    → 241 通过 / 0 失败
     TZ=America/New_York → 241 通过 / 0 失败

② 全量（本机）
     TZ=UTC              → 32 份 / 3,004 断言 全绿
     TZ=Asia/Shanghai    → 32 份 / 3,004 断言 全绿

③ 模拟 CI：git archive 导出的「新克隆」（没有 canvas-docs / ui-projects）
     TZ=UTC              → 32 份 / 2,920 断言 全绿（少的 84 条正是"没有真实样本就跳过"的那些）
```

## 三、你要做的

```bash
git pull --rebase origin main     # 你的 4d3dd57 已经在 origin，我这边已基于它提交
git push origin main              # 推上 3cb9154
# 然后重跑 CI → 应该全绿 → npm publish
```

> 注：你加的 `TZ: Asia/Shanghai` **可以保留**（CI 可复现性更好），但现在已经不是必需 ——
> 测试本身不再依赖时区。若你想让 CI 以后能抓出新的时区 bug，也可以删掉它。

## 四、npm 发布（CI 绿之后）

```bash
npm publish                      # 0.5.0 已就绪：package.json 0.5.0、dist/lib 已重建入库
npm view collab-canvas version   # 期望 0.5.0
```

## 五、边界

```
我（总监）只做本地：commit / 本地 tag / build / deploy / 重启宿主 / 测试修复
你（GitHub）做远端：pull / push / 远端 tag / GitHub Release / npm publish
```
