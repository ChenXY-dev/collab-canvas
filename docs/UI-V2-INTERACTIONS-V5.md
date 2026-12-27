# UI 话布 · 交互契约 v5（2026-12-05 定）

> 触发：主人实战演练要求"能点一下看看"。0.9.1 只有 `go:` 跳页，做不了同页切换/复制/弹层。
> 本契约定义 P0（同页分组切换）、P1（复制 / 显隐）、P2（弹层 / 滚动）。P3（改文本/改样式）暂不做。

## 一、`on` 的两种写法（都支持）

```json
"on": "go:设置页"                      // 老写法：单个动作
"on": { "click": "select:tab:b" }      // 新写法：按事件名；目前只认 click
```

- 渲染器**只在 `go:` 时**发 `data-go`（历史行为不变）；其它动作由视图在预览态处理
- 视图解析时：字符串 → 直接当 click 动作；对象 → 取 `.click`

## 二、节点新字段（P0）

| 字段 | 类型 | 说明 |
|---|---|---|
| `group` | string | 节点属于哪个互斥组（如 `tab`、`conn`） |
| `value` | string | 该节点代表组里的哪个值（如 `a`、`lan`） |
| `when` | string | 显示条件，**只支持 `<group>==<value>`**（如 `tab==a`）；其它形式 → 视为恒真并 warn |

规则：
- 组内有且只有一个 `value` 可见（= 当前选中值）
- 初始值：**按文档顺序第一个**带该组 `group`+`value` 的节点的 value（示例里是 `a`）
- `when` 与 group/value 可同时写；`when` 优先（它就是"该不该显示"的判定）
- 预览态切换只改本地状态，**不写 spec**；退出预览还原
- 非预览态（编辑态）所有节点照常显示

## 三、动作语法（预览态生效）

```
select:<group>:<value>      切换组选中值（P0）
copy:<text>                 复制到剪贴板（P1）；也支持 copy:{{变量}} 先留着，不做插值
toggle:<目标>               切换目标显隐（已有）
show:<目标> / hide:<目标>    强制显示/隐藏（已有）
open:<nodeId>               把该节点当弹层显示（P2）：铺满画布 + 半透明遮罩 + Esc/点遮罩关闭
close                       关闭当前弹层（P2）
scroll:<目标>               滚到目标节点（P2）
back:                       返回上一页（已有）
```

- `<目标>` = 节点 id 或相对路径（如 `root.children[1]`），与现有 toggle/show/hide 一致
- `copy:` 复制后 toast「已复制」；剪贴板不可用（无 https/无权限）→ toast 显示原文并 warn
- 未知动作 → console.warn + 元素轻微抖动，不假执行

## 四、编辑态与面板

- 属性面板「交互」组：`点击动作` 一行输入；面板内部写回 **对象形式** `{ click: "<动作>" }`；
  读到老数据的字符串形式时照常显示
- 面板另加「组 / 值 / 显示条件」三个输入（写 `group` / `value` / `when`）

## 五、验收 spec（主人给的）

```json
{"type":"col","pad":16,"gap":12,"children":[
  {"type":"row","gap":8,"children":[
    {"type":"button","text":"A","variant":"primary","on":{"click":"select:tab:a"}},
    {"type":"button","text":"B","on":{"click":"select:tab:b"}}]},
  {"type":"card","group":"tab","value":"a","when":"tab==a","children":[{"type":"text","text":"这是 A 的内容"}]},
  {"type":"card","group":"tab","value":"b","when":"tab==b","children":[{"type":"text","text":"这是 B 的内容"}]},
  {"type":"button","text":"复制地址","on":{"click":"copy:192.168.31.111:5566"}}]}
```

期望：初始显示 A；点 B → 显示 B 隐藏 A；点「复制地址」→ 剪贴板是那个地址。

## 六、兼容

- 老 spec（`on` 是字符串、无 group/value/when）→ 行为不变（渲染器输出逐字节不变，v3/v4 的 sha1 守卫继续用）
- 新增字段全部可选；校验只做类型检查（字符串）
