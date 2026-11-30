会话：ui-dev
时间：2026/11/30 23:50:12
分支：main
HEAD：3e2ecc9 feat(UI话布 B 档): 动作扩展 back/toggle/show/hide + 交互面板

## 这次做了什么
预览模式补了 back:/toggle:/show:/hide: 四个动作，并加了「⇄ 交互」面板：
面板列出项目里配置的所有动作（跨页），点行能切页并选中/执行。

## 改了哪些文件
- `lib/ui/ui-view2.js`（预览引擎、动作解析、交互面板、版本 → v2-2026-11-30）
- `src/client/features/ui-canvas-v2.js`（版本常量 1 行 + 传递全项目 pageSpecs）
- `tools/test-ui-v2-view.cjs`（+62 条：动作、面板、互斥）
- `tools/test-ui-v2-client.cjs`（版本期望 3 行）
- `tools/test-ui-screen.cjs`（版本期望 1 行）
- `lib/client.js`（构建产物，1 行）

## 测试
`node tools/test-all.cjs`

```
30 份测试：30 通过 / 0 失败
断言合计：2,636 通过 / 0 失败
```

先红证据：旧视图跑新测试 = 242 通过 / 33 失败。

## 需要重启宿主吗
否（只改了浏览器侧视图与客户端；宿主源码未动）

## 风险 / 回滚点
- 无数据迁移、无 schema 变更
- 回滚：`git revert 3e2ecc9` → 重建 `lib/client.js` → 部署
- 已知边界：>24 页的项目，交互面板首开只列当前页（后台补齐要下次挂载）

## 给总监的验收建议
1. 打开 UI 话布 → 任选一页 → 点表头「⇄ 交互」→ 应看到跨页动作列表
2. 点「▶ 预览」→ 点一个配了 `hide:card1` 的按钮 → card1 消失
3. 配一个 `back:` 按钮：先跳到别的页，再点它 → 回到上一页
4. 退出预览 → 页面数据不应有任何改动（改内容前后对比）
