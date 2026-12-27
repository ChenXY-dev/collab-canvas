# UI 话布 · v9：text 点击编辑（inline edit）

> 触发：主人功能请求（0.15）。要「点击 5566 → 原地变输入框 → 回车确认」。

## 一、数据层（很小）

1. `text` 控件新增 `on` 字段（写法与 button 完全一致：`"on":"edit:self"` 或 `"on":{"click":"edit:self"}`）
2. 新动作 `edit:<目标>`：
   - `edit:self` → 编辑被点击的那个 text 节点自己
   - `edit:<节点 id 或路径>`（如 `edit:root.p1.ip`、`edit:root.children[2]`）→ 编辑指定的 text 节点
   - 目标必须是 `text` 类型；找不到/不是 text → console.warn + 抖动（与其他未知动作一致）

渲染器：text 带 `on` 时照常输出 `data-ui-act="edit:..."`（沿用 `one()` 现有逻辑，`go:` 仍走 `data-go`）。

## 二、预览态行为（只在预览里）

1. 点击带 `edit:…` 动作的 text → **原地**把文字换成 `<input>`（类名 `ccv2-inline-edit`）：
   - 预填当前显示文本（若有上次的预览内编辑值，用它）
   - 自动 focus + 全选
2. `Enter` 确认：
   - 记到预览态 `S.previewState.edits[path] = 新值`（**只活在本轮预览，不改 spec、不发 onPatch/onReplace**）
   - DOM 文字立刻变成新值；可再次点击继续改
3. `Esc` 取消：恢复原文。空白值（全是空格/空串）按取消处理
4. 失焦（点空白/点别处）→ 取消并恢复（「不改的点击退出编辑」）
5. 退出预览：丢弃 edits，按 spec 重新渲染（原文本回来）
6. 预览内切页/刷新后仍要保留已提交的 edits（按 pageId 分桶；`go:` 回来还能看到新值）
7. 编辑期间不要让外层预览的点击逻辑把 input 的点击当普通节点点击；输入框里的选择/光标要正常

## 三、面板

- text 的「交互」组出现「点击动作」输入（与 button 的一致），可写 `edit:self` 等
- 动作输入仍是自由文本；不新增下拉枚举

## 四、验收

```
① text { on:"edit:self" } → 预览里点它 → 出现 input，值是原文
② 改成 5566 → Enter → 文字变成 5566；getPage() 深比较与进入前一致（不改 spec）
③ 再次点击继续改；Esc 取消；点空白取消
④ 退出预览 → 文字回到 spec 原文；再次进预览 → 也是原文（edits 已丢）
⑤ text { on:{click:"edit:root.p1.ip"} } → 点别处的句子也能编辑 ip 那个节点
⑥ 目标不是 text → console.warn + 抖动，不出现输入框
```
