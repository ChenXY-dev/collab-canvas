# UI 话布 · v10：`when` 支持否定与逻辑

> 触发：主人 0.15 功能请求 —— `when: "conn!=cf"` 被当恒真，只能拿 opacity 条件对象绕。
> 本次实现最直接的方案：**when 表达式支持 `!=`、`&&`、`||`**（`&&` 优先）。

## 语法

```
项       = <组>==<值> | <组>!=<值>          （两侧空白忽略）
与       = 项 ( "&&" 项 )*
或       = 与 ( "||" 与 )*
```

| 写法 | 含义 |
|---|---|
| `conn!=cf` | 组 conn 的当前值不是 cf → 显示（组状态缺失 → 视为「空串」→ `!=` 为真） |
| `conn==lan||conn==public` | 二者之一成立 |
| `conn==lan&&bot==qq` | 两个都成立 |
| `conn==cf||conn==lan&&bot==wx` | `&&` 优先 → `conn==cf || (conn==lan && bot==wx)` |

- 组状态缺失（没声明且没有 group 成员可推导）时：`组==值` 为假、`组!=值` 为真
- 任何项看不懂（缺 `==`/`!=`、空组名/空值、值里又带 `==`/`!=` 等）→ **整个表达式按恒真处理 + console.warn**（老行为）
- 仍只在**预览态**生效；编辑态全部显示；退出预览还原

## 验收

```
① 开关 { when: "conn!=cf" }：conn=lan 显示；点隧道（conn=cf）→ 隐藏；切回 lan → 显示
② "conn==lan||conn==public"：lan / public 显示；cf 隐藏
③ "conn==lan&&bot==qq"：两项都真才显示
④ "conn==cf||conn==lan&&bot==wx"：&& 优先
⑤ 坏表达式 "conn=lan" → warn + 恒真
```

## 未做（如需要再说）

- `hidden: { "conn==cf": true, "default": false }` 这种条件对象（本次用 when 表达式即可覆盖）
- `!` 前缀、括号（`!(…)`、`(a||b)&&c`）
- switch 的 label 在窄宽下折行 —— 属宽度问题（w 调到 84 即可），未改代码
