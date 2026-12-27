# DSH 0.2.x → 0.3.0-rc.1 迁移说明（给话布以外的插件：远程插件 / Bing 搜索 / dshmarket）

> 写于 2026-12-13，作者：总监会话（lead）
> 触发原因：主人升级 DSH 到 **0.3.0-rc.1** 后，话布插件「一开就报错」；
> 远程插件、Bing 搜索插件很可能受同类问题影响。这份文件说明**影响面**和**修改方向**。
> 本地实测机器：DSH 安装目录 `E:\DeepSeek Harness`，Web profile `E:\DeepSeek Harness\.dsh\profiles\web`。

---

## 一、一句话结论

这次是 **0.2.x → 0.3.0 的破坏性更新**，插件要过三关，任何一关不过就表现为"插件一开就报错"或"插件根本不出现"：

| # | 关卡 | 不过关的典型表现 | 谁能修 |
|---|---|---|---|
| 1 | **代码**：用了 0.3 改名/删除的 API | 每个回合都「本轮运行失败」，`TypeError: Cannot read properties of undefined (reading 'length')`（prompt section）或插件内部抛错 | 插件作者改源码、重新发版 |
| 2 | **声明**：`engines.dsh` / `peerDependencies` 的版本区间没覆盖 0.3.0 | 插件在插件页里是**关闭**状态，启动日志有 `dsh: skipping profile bundle "<名>": …` | 插件作者放宽版本区间、重新发版 |
| 3 | **组合**：`cordis.patch.yml` 覆盖了宿主某行 config，但没跟上宿主新增的 key | 插件装了、也 enabled，但功能异常（典型：`WEB_PROVIDER_AMBIGUOUS`） | 插件作者跟 base 行同步 key |

**从 registry / GitHub 装的插件不能直接改 profile 里的 `node_modules` 副本**（DSH 每次解析都以包为准，改了也会被覆盖/校验出问题）→ 必须**改源码 → 发新版本 → 在插件页更新**。

---

## 二、本机实测状态（2026-12-13，DSH 0.3.0-rc.1）

用 `plugin_manager list_bundles` 逐个查的真实结果：

| 插件 | 版本 | enabled | 结论 |
|---|---|---|---|
| `collab-canvas`（话布） | 0.15.3 | ✅ true | **已修好**（本次 P0 就是它，见第四节） |
| `ds-harness-remote`（远程插件之一） | 0.6.9 | ❌ **false** | `error: incompatible-version`；声明的依赖上限是 `<0.3.0-0`，被 0.3.0-rc.1 挡掉 |
| `dsh-web-remote`（远程插件） | 6.0.2 | ❌ false | 列表里没有 `error` 字段 —— 需要作者确认是「主人手动关了」还是「静默拒绝」 |
| `@godchen520/dsh-web-search-bing`（Bing 搜索） | 1.3.0 | ✅ true | 加载成功，但详见第五节的三个隐患 |
| `dshmarket` | 1.88.1 | ✅ true | 加载成功（若功能异常再按第五节排查） |

`ds-harness-remote` 被挡的证据（requirements 原文，十来个包都是这个形状）：

```
@deepseek-ai/dsh-api-gateway: >=0.2.0-rc.1 <0.3.0-0 || >=0.2.1-0 <0.2.2-0 || >=0.2.2-0 <0.2.3-0 || >=0.2.3-0 <0.2.4-0
@deepseek-ai/dsh-client-connection / -file-upload / -locale / -ui-slots / -ui-sidebar / -ui-settings … 同上
运行版本：0.3.0-rc.1  → 被 <0.3.0-0 排除 → 整个 bundle 被跳过
```

---

## 三、0.3 到底改了什么（按插件会踩到的顺序）

> 全部出自安装目录的官方升级指南：`E:\DeepSeek Harness\node_modules\@deepseek-ai\dsh\docs\upgrade-guide\`
> 索引在 `…\upgrade-guide\README.md`；每个条目有 `guide.md` / `guide.zh.md`。

### ① 宿主：system prompt section 的唯一标识从 `id/title` 改成 `name`（**P0，本轮话布就是被它打挂的**）

```js
// 0.2.x 能跑，0.3 直接炸：
sp.section({ id: 'collab-canvas-usage', title: '话布工具使用指南', order: 200, text: '…' })

// 0.3 正确写法：
sp.section({ name: 'collab-canvas-usage', order: 200, text: '…' })
```

- 0.3 的 `PromptSection`：`name`（必填，非空，同 scope 内唯一）/ `order` / `text` / `interpolate?` / `complete?` / `replacement?` / `retirement?`
- 报错点：`dsh-system-prompt` 的 `assertDistinctSections()` 里 `section.name.length`
  → `name` 是 `undefined` 时抛 `TypeError: Cannot read properties of undefined (reading 'length')`
  → **每一轮 prompt 装配都抛** → 界面上就是「本轮运行失败」
- 只改这一行就够；`id`/`title` 在 0.3 里已无意义，删掉
- 顺带：`.context({ … })` 一直就是 `name` 写法，不用动

### ② 声明：兼容性检查优先读 `engines.dsh`

- `v0.2.1-alpha.3` 起：「插件兼容性检查先读 `engines.dsh`，没有再退回 DSH peer 依赖」
- 0.3 会对不满足的**整包拒绝**（不是跑起来才报错）：启动日志 `dsh: skipping profile bundle "<名>": <原因>`，插件页里显示为关闭
- 正确做法：`package.json` 里写 `"engines": { "dsh": ">=0.3.0-rc.1" }`（或你确实跨版本时写 `">=0.2.0-rc.1 <0.4.0"` 这种开放上限）
- **千万不要写 `<0.3.0` 这种封顶**——0.3 一发布就等于给插件判死刑（`ds-harness-remote` 就是这个情况）

### ③ 客户端：包与 API 都变了

- `v0.2.3-alpha.2`：`ui-slots` / `ui-primitives` / `ui-dockkit` 等**变成动态插件包**，要从 `<包名>/client` 引（例如 `import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'`），并在 `dsh.client.inject` 里点名
- **`@deepseek-ai/dsh-client-runtime` 在 0.3 里已经不存在**（本机 `node_modules/@deepseek-ai` 下没有这个包，也没有任何包再引用它）。
  话布的 `package.json` 里还留着它：
  ```json
  "dsh": { "client": { "inject": ["@deepseek-ai/dsh-client-runtime",   ← 0.3 已删除
                                  "@deepseek-ai/dsh-client-ui-slots",
                                  "@deepseek-ai/dsh-client-ui-conversation"] } }
  ```
  待验证项：0.3 里 `dsh.client.inject` 是否会把不存在的包当致命错误。话布这次重启后如果**面板正常**，说明只是排序提示；如果**面板不出现**，就把这项换成 `@deepseek-ai/dsh-client-ui-sidebar-right`（它提供 `sidebarRightTabs`）/ `@deepseek-ai/dsh-client-ui-session`（`sessions`）
- `v0.2.2-rc.3`：会话标题栏入口移入「会话面板」——
  `ctx.sidebarRight.openTab('forge-panel')`、`ctx.forgeChanges.kinds.panel`、`conversation.session.header.actions.subagent.footer` slot 全部移除
- `v0.2.1-rc.2`：`ctx.menus` → `ctx.contextMenus`
- 客户端插件若把这些当"加载后才有"的可选能力，请一律**先探测再调用**（`ctx.get('x')` / `typeof`），别在顶层直接解引用

### ④ 宿主工具/服务：签名基本兼容，别自己吓自己

- `ctx.tools.register(definition)` 仍是 0.3 的主用法（0.2.1-rc.2 只是**追加**了可选第二参 `{ when }`，不用它就不受影响）
- `ctx.inject([...], fn)`、`ctx.effect`、`ctx.get('…')`、`webServer` 路由都还在
- `systemPrompt.context({ name })` 形状未变

### ⑤ Web 能力（`ctx.web`）：provider 选择规则变了

- 0.3 的 `ctx.web` 配置：**`searchProvider` 不写时，优先用「当前模型路由上的可用 DeepSeek provider」**，不再是无脑选"唯一可用的那个"
- 所以像 Bing 这种"自带 provider"的插件，**必须显式 pin** `searchProvider: bing-free`，否则可能根本轮不到它（或者反过来与 DeepSeek 的 provider 打架）
- `cordis.patch.yml` 里的 `config:` 是**整行替换、不是合并**：宿主给 `web` 行新增了什么 key，你的 patch 就得补上什么 key，否则那个 key 在你这份组合里等于被删掉（Bing 插件自己的注释里就记着这个坑：0.2.1-rc.2 加 `fetchProvider` 时漏改，导致所有 `web_fetch` 报 `WEB_PROVIDER_AMBIGUOUS`）

### ⑥ 其他（按需）

- `v0.3.0-alpha.1`：`client-ui-rewind` 移除（用到 rewinding UI 的插件要改）
- `v0.2.3-alpha.4` 那一批（`exec-host-*`、`session-projection-*`、`ptc-bootstrap`、`agent-creation-registry`…）只影响用到对应面的插件，逐条见指南目录

### ⑦ 宿主：cordis 升到 4.2，**`ctx.root` 属性被移除**（挂全局事件的地方全哑）

> 这条是 2026-12-13 晚上第二次重启后从宿主控制台发现的，**不在升级指南的条目里**（是底层 cordis 的变更），
> 症状极具误导性：插件其它功能全正常，只有"挂全局钩子"的那几处静默失效。

```
[collab-canvas] turn end flush 注册失败: cannot get property "root" without inject
[collab-canvas] scratch splice register failed: cannot get property "root" without inject
```

```js
// ❌ 0.2.x（cordis ≤4.1）能跑；0.3 的 cordis 4.2 直接抛
var evCtx = ctx.root

// ✅ 4.2：根上下文挂在符号键上（cordis 里 Context.root === Symbol.for('cordis.root')）
var evCtx = ctx[Symbol.for('cordis.root')]
```

- **为什么以前必须用 `ctx.root`**：插件 ctx 在作用域树上是 agent 作用域的**兄弟分支**，
  事件只往上冒到祖先 → 挂在插件自己的 ctx 上一次都不会触发，必须挂根上
- **报错文本的通用形态**：`cannot get property "<名字>" without inject`
  —— 凡是 cordis 服务/上下文属性，**没在 `inject` 里声明就访问**都会是这个错。
  所以看到这句话，第一反应是"这个属性在 0.3 里还是服务吗 / 我 inject 了没"
- 稳妥写法（跨版本）：
  ```js
  function rootCtx(c) {
    try { if (c && typeof Symbol === 'function' && c[Symbol.for('cordis.root')]) return c[Symbol.for('cordis.root')] } catch (_) {}
    try { if (c && c.root) return c.root } catch (_) {}
    return c
  }
  ```
  并且**注册处一定要留痕**（打印"挂在哪个 ctx 上"），否则"没注册"和"注册了但没触发"表现完全一样
- 话布受影响的两处：每轮结束落盘（退回 1.5 秒防抖）、编辑区拼接（功能等于哑了）—— 见第四节

---

## 四、话布本次实际改了什么（可以直接抄的范式）

```diff
--- src/features/doc-canvas/08-prompt.js
-    sp.section({
-      id: 'collab-canvas-usage',
-      title: '话布工具使用指南',
-      order: 200,
-      text: [ … ].join('\n'),
-    })
+    sp.section({
+      name: 'collab-canvas-usage',   // 0.3 的唯一标识字段
+      order: 200,
+      text: [ … ].join('\n'),
+    })
```

配了一份守卫测试 `tools/test-prompt-section.cjs`：把该文件放在**假 ctx** 里真跑一遍，抓住注册对象后按 0.3 规则检查（`name` 非空字符串 / 有插件前缀 / `order` 有限 / `text` 非空），并断言源码里不再出现 `id:`/`title:`。
反证：把 `name` 改回 `id` → 6 条红；恢复 → 全绿。

发版结果：`collab-canvas@0.15.3`，34 份测试 / 6,524 断言全绿，部署副本核对 `name` 已生效；`dsh headless` 探针能走到**调用模型**（此前卡在 prompt 装配）。

### 第二处（0.15.5）：`ctx.root` → `ctx[Symbol.for('cordis.root')]`

```diff
- var evCtx = (ctx && ctx.root) ? ctx.root : ctx
+ var evCtx = ccvRootCtx(ctx)   // 先试 Symbol.for('cordis.root')，再兜底 c.root（都包 try）
```

两处受影响：`04-persistence.js`（每轮结束落盘）、`14-scratch-splice.js`（编辑区拼接）。
重启后的宿主控制台从"两行注册失败"变成：

```
[collab-canvas] turn-end flush registered
[collab-canvas] scratch splice registered on ctx.root
```

---

## 五、各插件的修改方向（逐个）

### A. `ds-harness-remote` 0.6.9（远程插件，被版本区间挡掉）

1. `package.json`：把 10 个 `@deepseek-ai/dsh-*` 的 peer 区间上限从 `<0.3.0-0` 放开（改成 `>=0.2.0-rc.1`，或在不确实兼容时写成 `>=0.2.0-rc.1 <0.3.0-0 || >=0.3.0-rc.1`）
2. 加 `"engines": { "dsh": ">=0.3.0-rc.1" }`
3. 按第三节 ①②③ 逐条自检代码（尤其 `dsh.client.inject` 里是否也写着 `dsh-client-runtime`）
4. 本地验证：`plugin_manager set_bundle` 更新 → 重启 → `list_bundles` 里应变成 `enabled: true` 且没有 `error`
5. 若 0.3 确实改了它依赖的 API（`dsh-api-gateway` / `dsh-client-connection` 等），要按指南改代码，而不是只放宽区间

### B. `dsh-web-remote` 6.0.2（远程插件，状态是"关闭"但没报错）

1. 先确认是**主人手动关的**还是**被拒的**：看启动日志有没有 `disabling profile plugin web-remote: …`
2. 如果是被拒：按 A 的 1/2 步做（它是 `github:` 来源，改完仓库、在插件页更新）
3. 它的 `dsh.client.inject` 若含 `dsh-client-runtime`，同样要换成真实存在的包
4. 它给手机/IM 用的 HTTP 端点：确认 0.3 的 `webServer`/网关认证没有要求额外字段（`v0.2.1-rc.2` 起 `DeepSeekAccount.watch` 不再含 Platform 身份，涉及账号通知的要单独订阅）

> **2026-12-13 23:56 更新**：重启后它**已经跑起来了**（控制台有 `[palm]` 一组日志）：
> `services - sessions: true agents: true sessionQuery: true llm: true agentDefaultModel: true apiProxy: false`，
> `✓ weixin message router ready`、`[qqbot] 已连接`。
> 也就是说 0.3 下它能正常工作；唯一要留意的是 **`apiProxy: false`**（如果它有依赖 apiProxy 的功能，会在运行期静默失效），
> 以及各通道凭据（`[feishu] 未配置飞书凭证`、`[palm] 未配置的通道：纸飞机、钉钉`）—— 这些与 0.3 无关，补凭据即可。

### C. `@godchen520/dsh-web-search-bing` 1.3.0（Bing 搜索）

三个隐患，按性价比排序：

1. **peer 区间封顶**：`"@deepseek-ai/dsh-web": ">=0.2.2-rc.0 <0.3.0"` —— 本机能加载（说明当前只对 `engines.dsh` 强校验），但这是一颗雷；改成 `>=0.2.2-rc.0`，并补 `"engines": { "dsh": ">=0.2.2-rc.0" }`
2. **0.3 的 provider 选择规则**：它的 patch 已经显式写 `searchProvider: bing-free` ✓，这条其实是对的；但要确认 0.3 里 `ctx.web.registerSearchProvider` / provider 接口签名没变（看 `@deepseek-ai/dsh-web/lib/types/index.d.ts` 的 `WebSearchProvider`）
3. **patch 的 config 要跟宿主同步**：0.3 的 base `web` 行现在是 `{ fetchProvider: http }`；它的 patch 写的是 `{ searchProvider: bing-free, fetchProvider: http }` —— 目前 key 齐全 ✓，但以后宿主再加 key 时要跟着补
4. **冒烟验证**：随便搜一个**中文时效性**问题，看结果是否切题。2026-12-13 实测这台机器上 `web_search` 返回的结果与查询**不相关**（搜 DSH 发行说明出来一堆 B 站视频），要么 Bing 页面/RSS 结构变了、要么选的还是 DeepSeek provider —— 这条要作者复现确认

### D. `dshmarket` 1.88.1

加载正常。若出现「装了插件但插件页看不到/装不上」，按 ②（版本声明）+ ③（客户端包）排查，另外它自己会读 `discovery-*-compatibility-v1.json` 这类兼容清单，可能也要跟 0.3 更新。

---

## 六、通用自检脚本（新写的，可对任意插件目录跑）

本仓库新增 `tools/check-dsh03-compat.cjs`，只读、不改任何东西：

```bash
node tools/check-dsh03-compat.cjs "<插件目录>" [更多目录...]

# 例：
node tools/check-dsh03-compat.cjs "E:/DeepSeek Harness/.dsh/profiles/web/node_modules/dsh-web-remote"
node tools/check-dsh03-compat.cjs "E:/DeepSeek Harness/.dsh/profiles/web/node_modules/@godchen520/dsh-web-search-bing"
```

它检查四类东西：

| 检查 | 判据 |
|---|---|
| ① prompt section / context | `.section({…})` / `.context({…})` 里有没有 `name`；用 `id`/`title` 会红 |
| ② `dsh.client.inject` | 声明的客户端包在当前 DSH 安装里是否还存在（`dsh-client-runtime` 这种已删的会红） |
| ③ 已移除 API | `sidebarRight.openTab(` / `forgeChanges.kinds.panel` / `ctx.menus` / 子智能体 footer slot |
| ④ 版本声明 | `engines.dsh` / peer 要求是否覆盖当前版本；没声明会提醒 |

局限：它是**静态扫描**，只覆盖已知的 0.3 破坏点；bundle 是否被跳过、功能是否真的坏，仍要看 `plugin_manager list_bundles` 和实机冒烟。

---

## 七、诊断手册（下次再遇到"一开就报错"照着走）

1. **先确认 DSH 版本**
   ```bash
   node -e "console.log(require('E:/DeepSeek Harness/node_modules/@deepseek-ai/dsh/package.json').version)"
   ```
2. **看插件是否被拒**（不用猜）
   - 插件页：`plugin_manager list_bundles` → 看每行的 `enabled` / `error.code`
   - 启动日志：`dsh: skipping profile bundle "<名>": <原因>` / `dsh: disabling profile plugin <row>: <原因>`
3. **拿到真栈**：错误面板不会给栈时
   - 会话记录在 `E:\DeepSeek Harness\.dsh\sessions\<workspace>/<session>/…jsonl.zstd`，用 `zlib.zstdDecompressSync` 解开搜 `TypeError`
   - 或起一个探针实例看启动输出：`node "E:/DeepSeek Harness/node_modules/@deepseek-ai/dsh/lib/bin.js" web --port 3081`（会打印带 token 的 URL）
4. **端到端探针**：`node "…/dsh/lib/bin.js" headless -- "只回复 ok"`
   - 能走到模型调用（哪怕是 `QUOTA` 报错）说明 **prompt 装配已通过**
   - 直接抛 `Cannot read properties of undefined` → 回到第三节 ①
5. **查官方指南**（最权威，别靠记忆）
   - 目录：`E:\DeepSeek Harness\node_modules\@deepseek-ai\dsh\docs\upgrade-guide\`
   - 索引：`README.md` 里按 `## vT` 分段，`vT` 是**起点版本**（例如 `v0.2.3-alpha.4` 描述 0.2.3-alpha.4 → 下一个版本）
   - 中文版是每个条目的 `guide.zh.md`
   - 另外可以让我加载 `dsh-doc` 技能（DSH 自身的权威文档 + 升级路径）

---

## 八、每个插件的验收清单（改完都要过）

```
□ package.json 有 engines.dsh，且不被封顶
□ peerDependencies 的 DSH 包区间覆盖运行版本
□ 不再引用 @deepseek-ai/dsh-client-runtime（0.3 已删除）
□ 所有 .section({…}) 用 name（不是 id/title）
□ 不再直接读 ctx.root（cordis 4.2 移除；改用 ctx[Symbol.for('cordis.root')]）
□ 没有 sidebarRight.openTab / forgeChanges.kinds.panel / ctx.menus
□ cordis.patch.yml 的 config 与宿主 base 行的 key 对齐
□ plugin_manager list_bundles → enabled: true 且无 error
□ 重启后做一次真实操作（发一轮对话 / 打开面板 / 搜一次），确认功能可用
□ 本地 host 日志、浏览器控制台无新增报错
```

---

## 九、参考

- 官方升级指南索引：`E:\DeepSeek Harness\node_modules\@deepseek-ai\dsh\docs\upgrade-guide\README.md`
- prompt section 类型定义：`…/node_modules/@deepseek-ai/dsh-system-prompt/lib/types/index.d.ts`（`PromptSection`）
- 报错实现：`…/dsh-system-prompt/lib/index.js` 的 `assertDistinctSections()`（`section.name.length`）
- web 能力接口：`…/node_modules/@deepseek-ai/dsh-web/lib/types/index.d.ts`（`searchProvider` 的选择规则写在注释里）
- 0.3 的 base `web` 行 config：`…/node_modules/@deepseek-ai/dsh-base/cordis.patch.yml`
- 本仓库守卫测试范式：`tools/test-prompt-section.cjs`
- 本仓库自检脚本：`tools/check-dsh03-compat.cjs`
