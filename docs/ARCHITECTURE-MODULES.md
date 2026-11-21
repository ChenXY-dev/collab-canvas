# 插件架构：壳 + 共享内核 + 功能子目录

> 目标（2026-11-21 起）：这个插件是一个**空壳**，功能都是子目录里各自独立的模块。
> 删掉任意一个功能子目录 → 插件仍能启动，其余功能照常可用。

## 一、目标布局

```
src/
├── shell/                  壳：唯一入口，只做装配
│   └── 90-apply.js         遍历功能清单 → 调用各功能 → 注册标签页
├── core/                   共享内核：**禁止依赖任何功能**
│   └── 00-kernel.js        ctx 绑定、路径（docsDir 链）、HTTP 辅助、写盘原语
└── features/
    ├── doc-canvas/         话布文档
    │   ├── 00-bind.js      从内核取别名（fs/docsDir/httpJson/…）
    │   ├── 30-state.js     文档注册表、meta 路径
    │   ├── 40-persistence.js
    │   ├── 50-mutations.js
    │   ├── 60-rpc.js
    │   ├── 70-tools.js     canvas_* 工具
    │   ├── 75-prompt.js
    │   ├── 80-http.js      /api/canvas/*（文档侧）
    │   ├── 81-load-http.js
    │   ├── 82-file-registry.js
    │   ├── 85-selref-context.js
    │   ├── 86-scratch-splice.js
    │   └── 99-boot.js      await restore() → 注册自己的路由
    └── ui-canvas/          UI 话布
        ├── 00-bind.js
        ├── 10-save.js      原子写 / 备份 / rev 指纹
        ├── 80-http.js      /api/canvas/ui、/api/canvas/ui/docs、/api/canvas/ui/save
        ├── 90-modules.js   /api/canvas/ui/ui-*.js
        └── 99-boot.js

src/client/                客户端同样三分（待迁）
├── shell/                  壳：首页卡片列表 + 视图路由 + 公共工具
└── features/{doc-canvas,ui-canvas}/

lib/ui/*                   UI 话布自己的前端模块（已经是独立子目录 ✓）
```

## 二、四条铁律

1. **壳不含业务逻辑**：壳里出现 `canvas_`、`CcvUiCanvasView`、`docRev` 之类符号 → 守卫报错。
2. **内核不依赖功能**：`src/core/` 里出现 `doc-canvas` / `ui-canvas` 字样或它们的标识符 → 守卫报错。
3. **功能之间零引用**：`features/a` 不得出现 `features/b` 的目录名或专有符号。
4. **功能清单由构建按目录生成**：不存在就不出现在产物里（绝不 import、绝不写死名字）。

## 三、构建行为（tools/build.cjs）

```
自动识别两种模式：
  新模式：src/core/ 有 .js 且 src/shell/ 存在
          → function __ccv_core__(ctx) { … }
            function __ccv_feature_doc_canvas__(ctx, k) { … }   每个功能一个闭包
            export function apply(ctx, config) { 逐个调用，单个失败只记日志 }
  旧模式：src/host/*.js 仍存在且没有 core/shell
          → 全部拼进 apply 函数体（原行为，逐字节不变）
```

**当前状态：仍是旧模式**（源码还在 `src/host/`）。新模式已实现并通过"逐字节复现旧产物"的验证
（`dist/host.js` 175,316 字节 / SHA 3793F6C6E4 不变），所以迁移可以分步进行、随时可回滚。

## 四、迁移步骤（每步独立验收、独立提交）

| 步 | 动作 | 验收 |
|---|---|---|
| 1 ✅ | 构建支持双模式 + 目录骨架 + 布局守卫 | 旧产物逐字节不变、21 份测试全绿 |
| 2 | `00-ctx`、`01-utils`、路径链 → `core/`；`rootOverride` 收进 core（4 处调用改 get/set） | `canvas_configure` 生效、meta 三落点正常 |
| 3 | `03..08` → `features/doc-canvas/` | 9 个 `canvas_*` 工具全在；host 测试 6 份绿 |
| 4 | `09` 与 `11` 切分（11 切三份：登记表/文档加载/UI） | 12 + 5 条路由全可访问 |
| 5 | `13`、`14` 整块搬（标记块不许拆） | `test-host-selctx`、`test-host-splice` 绿 |
| 6 | `99` → `shell/90-apply.js`；功能各自 boot | 启动日志齐全 |
| 7 | 删除 `src/features/ui-canvas/` 后重跑一次（**反向验收**） | 构建成功、文档侧全绿、产物里无 ui 路由 |

## 五、反向验收（这是"互不影响"的机器化证明）

```bash
# 临时把 UI 功能目录挪走
mv src/features/ui-canvas /tmp/ui-canvas.bak
node tools/build.cjs && node --check dist/host.js
grep -c '/api/canvas/ui' dist/host.js        # 必须是 0
node tools/test-all.cjs                      # 文档侧必须全绿
mv /tmp/ui-canvas.bak src/features/ui-canvas
```

`tools/test-architecture.cjs` 会把上面这些规则自动检查一遍（迁移期间允许"待迁"）。

## 六、必须同步修改的下游（否则验收脚本必红）

| 文件 | 冲突点 |
|---|---|
| `tools/verify-all.cjs` | 3b 硬指 `11-canvas-extras.js`；3d① 平铺扫 `src/host`；3g 硬指 09/05/04/14 |
| `tools/deploy.cjs` | "构建过期"检查平铺扫 `src/host` → 必须递归扫 `src/{shell,core,features}` |
| `tools/unbuild-host.cjs` | 按 apply 内分节反向拆 → 新结构下会误写 `src/host/`，需重写或停用 |
| `docs/*.md` | DEV-GUIDE / README / TROUBLESHOOTING 里 `src/host/*.js` 的路径说明 |
