# UI 话布 · 能力自查（topic=all）

> 本清单由宿主真实白名单生成；字段/动作拿不准时先调 ui_help（不用猜）。docs/UI-CHEATSHEET.md 与本输出同内容，以 ui_help 输出为准。

## topics

all · fields · actions · state · errors（用法：ui_help {topic:"fields"}）

## fields
通用字段（任何控件）：id hidden pin on x y w h name opacity backdropBlur hover active bgGradient
控件字段（* = 别名，见下）：
| 控件 | 字段 |
|---|---|
| col/row/card | gap pad align justify wrap bg radius* borderRadius* flex shadow borderWidth borderColor overflow group value when |
| list | items template times gap overflow group value when |
| text | text role size* weight* fontSize* fontWeight* color align letterSpacing lineHeight writingMode rotate underline* textDecoration* underlineColor underlineThickness group value when |
| button | text variant full disabled bg fg* color* fontSize fontWeight letterSpacing lineHeight writingMode radius* borderRadius* shadow borderWidth borderColor group value when |
| input | label hint value secure multiline group when |
| image | src ratio alt radius* borderRadius* fit group value when |
| icon | name size color group value when |
| divider | inset color thickness* borderWidth* group value when |
| switch | label on group value when |
| badge | text size* fontSize* bg color radius* borderRadius* group value when |
| avatar | src alt text size group value when |
| frame | name w h radius* borderRadius* bg shadow pad gap overflow borderWidth borderColor group value when |
枚举：shadow=none|sm|md|lg|soft|medium|strong；overflow=hidden|visible|auto；role=h1|h2|h3|title|subtitle|body|caption|hint；writingMode=vertical|vertical-rl；variant=primary|ghost|danger；fit=cover|contain|fill
别名 *：fontSize↔size（fontSize 优先）；fontWeight↔weight（fontWeight 优先）；borderRadius↔radius（radius 优先）；borderWidth↔thickness（thickness 优先）；color↔fg（color 优先）；textDecoration↔underline（textDecoration 优先）
数值：x/y=px（可负）；w/h=8–4000；opacity=0–1；backdropBlur/borderWidth/underlineThickness=px≥0；lineHeight<4=倍数；shadow 也接受任意 CSS 字符串；name=图层名（≤40 字）

## actions
仅预览态生效（编辑态点击不跳转）；on 两种写法："go:设置页" 或 {"click":"select:tab:b"}（对象只认 click）。
- go:<页名> 跳转页面
- back: 返回上一页
- select:<组>:<值> 切换互斥组选中值（同组只显示一个 value）
- copy:<文本> 复制到剪贴板（不可用时降级提示原文）
- toggle:<目标> 切换目标显隐
- show:<目标> / hide:<目标> 强制显示 / 隐藏
- open:<节点> 以弹层展示（铺满画布 + 遮罩，Esc / 点遮罩关闭）
- close 关闭当前弹层
- scroll:<目标> 滚动到目标
<目标> = 节点 id 或相对路径（如 root.children[1]）；未知动作 → console.warn + 抖动，不执行。

## state
- group / value：互斥组成员与值（同组同值的节点互斥）
- when："<组>==<值>"（如 tab==a）；支持否定与逻辑："<组>!=<值>"、用 && / || 组合（&& 优先）；其它形式视为恒真并 console.warn
- 初始选中：页级 page.state（如 {"conn":"lan"}）；没写则取文档顺序第一个 value
- 条件样式：bg / fg / color / shadow / opacity 可写静态值，或 {"<组>==<值>": 值, "default": 值}；静态取 default（缺省取第一个键）
- 预览态切换只改本地状态、不写 spec，退出还原；编辑态全部显示

## errors
- E_SHRINK：ui_page_write 的节点数比磁盘旧页少 → 拒绝且不落盘；确认删节点传 force:true
- E_BAD_SPEC：节点树/字段值不合法（白名单/深度/节点数），未落盘
- E_BAD_ARGS：参数形状不对（含 json 字符串不是合法 JSON）
- E_BAD_FIELD：ui_node_update 的 patch 字段不合法
- E_NOT_FOUND：项目/页面/节点/路径不存在
- E_EXISTS：项目/页面重名（新建或改名撞名）
- E_CONFLICT：baseVersion 与磁盘 rev 不符（先 ui_page_read 取新 rev）
