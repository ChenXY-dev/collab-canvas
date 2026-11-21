# 缺陷台账（BUG BACKLOG）· UI 话布

> 流程：**复现 → 写会红的测试 → 修 → 独立复核 → 单条提交**
> 每条 bug 一个 id、一个负责人、一条提交；不允许"顺手改别的"混进同一条提交。

## 组织架构（本项目团队）

| 角色 | 职责 | 写入范围 |
|---|---|---|
| 主线（lead） | 分派、集成、部署、提交、验收 | 全仓（唯一提交者） |
| 复现员（repro） | 把用户描述变成**会变红**的测试 | `tools/test-*.cjs`（只加不改别人的） |
| 渲染修复员（fix-render） | `lib/ui/ui-canvas.js` 相关缺陷 | 只改该文件 |
| 视图修复员（fix-view） | `lib/ui/ui-view.js` 相关缺陷 | 只改该文件 |
| 复核员（reviewer） | 独立验证：不信任修复员的自述，自己跑一遍 | 只读 |

## 缺陷清单

| id | 现象（用户语） | 状态 | 负责人 | 回归测试 |
|---|---|---|---|---|
| B-01 | 图层栏只有半截 / 收起后没有展开入口 | 已修（8437cd1, c3fea6e） | fix-view | 待补 |
| B-02 | 窄栏里属性栏没有展开入口 | 已修（c3fea6e） | fix-view | 待补 |
| B-03 | 折叠状态与宽度断点交互错乱（拖宽/拖窄后不回默认） | 已修（本轮 fix-view） | fix-view | test-ui-fold ✓ |
| B-04 | 选中元素后手柄不立即出现（要等下一次重绘） | 已修（本轮 fix-view） | fix-view | test-ui-fold ✓ |
| B-05 | 关闭面板后 window 监听未摘（拖拽逻辑仍在跑） | 已修（本轮 fix-view） | fix-view | test-ui-fold ✓ |
| B-06 | `replaceBlockJson` 与 `scanUiBlocks` 块编号定义不一致 → 坏文档改错屏 | 已修（本轮 fix-render · 新增 replaceBlockJsonEx） | fix-render | test-ui-blocks ✓ |
| B-07 | `## 待改`（H2）格式下注释会追加出空小节；打勾会勾到「实现反馈」 | 已修（本轮 fix-render） | fix-render | test-ui-blocks ✓ |
| B-08 | 首次保存没有 baseRev（列表接口的 rev 未被客户端使用）→ 首屏那一次仍可能覆盖外部改动 | 已修（本轮 lead） | fix-view(client) | test-ui-base-rev ✓ |
| B-09 | `back` / `show:` / `hide:` / `toggle:` 未实现，却仍产出 `data-go`（点了没反应） | 已修（本轮 fix-render · 方案 A） | fix-render | test-ui-actions ✓ |
| B-10 | `cx`+`cy` 同时居中时 transform 只生效一条（已修 ✓） | 已修（aca682d） | fix-render | test-ui-pin（已有） |

| B-11 | 属性面板字段不全（switch/image/list/badge/avatar/divider 只有显隐/自由定位/删除） | 已修（第二批 · fix-view2） | fix-view | test-ui-props2 ✓ |
| B-12 | free:true + x/y/w/h 是死代码但仍可写（面板能改、渲染不生效） | 已修（第二批 · fix-render2） | fix-render | test-ui-contract ✓ |
| B-13 | 契约 §2 platform/size 未校验；image.src / input.multiline / badge.size 未渲染 | 已修（第二批 · fix-render2） | fix-render | test-ui-contract ✓ |
| B-14 | ui-view 仍用老入口 replaceBlockJson，结构化错误不暴露给界面 | 已修（第二批 · fix-view2） | fix-view | test-ui-props2 ✓ |


### 第二批补充（lead 收口，子代理无权改）
- `EDITABLE` 补 `label / items / template / inset`：面板能改、renderer 也真读，只差白名单 → 否则一改就"不支持"
- avatar 支持 `src` 渲染成图片（契约 §3 写的是 avatar = src + size）；原来只渲染首字 → 会"能改、预览不变"

## 已知但不在本轮范围（记账，别顺手）


## 提交纪律（lead 执行）

1. 每条 bug：`node tools/test-all.cjs` 全绿 + `node tools/verify-all.cjs` 通过
2. 提交信息写：现象 / 根因 / 改法 / 证据（命令输出摘要）/ 影响面
3. 提交只含该 bug 的文件；测试与实现可以在同一条里（测试是该 bug 的锁）
4. 修完 deploy（`node tools/deploy.cjs`），lib/ 侧改动只影响刷新，宿主改动要提醒重启
