// DSH Collab-Canvas · 客户端拼装器（tools/build-client.cjs 用它产出 lib/client.js）
//
// 2026-11-21 客户端三分：把 134KB 的单文件 src/client/editor-panel.js 拆成
//   src/client/00-core.js                 壳·公共层（log / 会话键 / React / 功能注册表）
//   src/client/10-kit.js                  壳·通用 UI 件（图标 / 入口卡 / 错误边界）
//   src/client/features/doc-canvas.js     话布文档（md 转换 / 草稿 / 分组清单 / 文档视图）
//   src/client/features/ui-canvas.js      UI 话布（视图挂载 / 存盘 / 冲突条）
//   src/client/20-shell.js                壳·标签页（3 个 hook + 视图查表 + 首页卡片 + apply）
//
// ⚠️ 为什么是"源码拼装"而不是"运行时加载"：
//   客户端模块由宿主以 __ModuleLoader__.load({ factory: (require) => … }) 加载，
//   功能代码要用 require("react") 拿 React。侧模块那套 new Function(src)() 裸 eval
//   既没有 require、也没有 window.React —— 历史上就是它把查看器搞成白屏的。
//   → 功能只能作为**源码片段**拼进同一个 factory 闭包；绝不能写成运行时加载的侧模块。
//
// ⚠️ PARTS 顺序是命门：00-core 先定义注册表与 React；10-kit 是通用件；
//   两个功能在壳之前自注册（ccvRegisterFeature）；20-shell 最后（它查注册表 + apply）。
'use strict'
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..', '..')

const PARTS = [
  'src/client/00-core.js',
  'src/client/10-kit.js',
  'src/client/features/doc-canvas.js',
  'src/client/features/ui-canvas.js',
  'src/client/20-shell.js',
]

// 模块包装只能出现在**构建器**里（零件文件里一律不许出现 __ModuleLoader__.load）
// —— 这样"包装重复"在结构上就不可能发生（第 8 节验收断言 1）。
// 下面两段照搬迁移前 lib/client.js 的首 7 行与末尾 5 行（含 id: "collab-canvas"）。
const ENVELOPE_HEAD = [
  '// 画布编辑器客户端模块——通过 DSH composition 客户端加载器加载',
  'window.__ModuleLoader__.load({',
  '  id: "collab-canvas",',
  '  factory: (require) => {',
  '    var module = { exports: {} };',
  '    var exports = module.exports;',
  '    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });',
]

const ENVELOPE_TAIL = [
  '    exports.apply = apply;',
  '    exports.inject = inject;',
  '    return module.exports;',
  '  }',
  '});',
]

function normalize(s) {
  return String(s).replace(/\r\n/g, '\n')
}

function crlf(s) {
  return String(s).replace(/\r\n/g, '\n').replace(/\n/g, '\r\n')
}

// ★ 2026-11-25：UI 话布 v2 客户端（src/client/features/ui-canvas-v2.js）跟 v1 同一个零件位。
//   为什么**不新增第 6 个零件**：
//     · tools/test-client-split.cjs:43 钉死「零件清单 = 计划里的 5 个」；
//     · 同文件 :222 用 exclude:['ui-canvas.js'] 做降级构建，:232 钉死「降级后 views.ui 必须
//       undefined」—— 如果 v2 单独成一个零件，降级构建里它还在，这条旧断言会红。
//   所以拼法：ui-canvas.js 的内容**后面**接 ui-canvas-v2.js（v1 先注册、v2 后注册覆盖），
//   对外仍然是 5 个零件、exclude 一次就能把 v1+v2 一起摘掉。
const UI_V2_PART = 'src/client/features/ui-canvas-v2.js'

function readPart(rel) {
  let src = normalize(fs.readFileSync(path.join(ROOT, rel), 'utf8'))
  if (rel === 'src/client/features/ui-canvas.js') {
    src += '\n\n' + normalize(fs.readFileSync(path.join(ROOT, UI_V2_PART), 'utf8'))
  }
  return src
}

/**
 * 把零件拼成最终客户端模块源码（CRLF，与仓库现有文件一致）。
 *
 * opts.parts     显式零件清单（缺省 = PARTS）。只给迁移期兼容/验收用。
 * opts.exclude   要排除的零件（相对路径数组）。降级构建就是靠它：
 *                assemble({ exclude: ['src/client/features/ui-canvas.js'] })
 * opts.envelope  false = 不加 __ModuleLoader__.load 包装。
 *                ⚠️ 只给迁移期/测试用：单个零件 + envelope=false 会**原样返回**
 *                那一份内容（用于证明"拆分前产物逐字节一致"）。
 *
 * @returns {{ source: string, parts: string[], chars: number, envelope: boolean }}
 */
function assemble(opts) {
  opts = opts || {}
  const exclude = opts.exclude || []
  const envelope = opts.envelope !== false
  const list = Array.isArray(opts.parts) ? opts.parts.slice() : PARTS.slice()
  const parts = list.filter(function (p) { return exclude.indexOf(p) < 0 })

  parts.forEach(function (p) {
    if (!fs.existsSync(path.join(ROOT, p))) {
      throw new Error('客户端零件不存在：' + p + '（若是有意排除，请用 exclude）')
    }
  })

  const bodies = parts.map(readPart)
  let source
  if (!envelope && bodies.length === 1) {
    // 迁移期兼容：整份原文件当唯一零件 → 一个字节都不改
    source = crlf(bodies[0])
  } else {
    // 零件之间留一个空行；每个零件自己的首尾缩进/注释保持原样
    const body = bodies.map(function (b) { return b.replace(/\n+$/, '') }).join('\n\n')
    source = envelope
      ? crlf(ENVELOPE_HEAD.join('\n') + '\n\n' + body + '\n\n' + ENVELOPE_TAIL.join('\n') + '\n')
      : crlf(body + '\n')
  }

  return { source: source, parts: parts, chars: source.length, envelope: envelope }
}

module.exports = {
  assemble: assemble,
  PARTS: PARTS,
  ENVELOPE_HEAD: ENVELOPE_HEAD,
  ENVELOPE_TAIL: ENVELOPE_TAIL,
  readPart: readPart,
  ROOT: ROOT,
}
