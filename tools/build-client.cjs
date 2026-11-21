#!/usr/bin/env node
// DSH Collab-Canvas · 客户端构建：零件 → lib/client.js
//
// 2026-11-21 客户端三分。为什么客户端也要有构建步骤：
//   宿主侧早就变成「壳 + 共享内核 + 功能子目录」（tools/build.cjs），
//   客户端却还是 134KB 单文件 —— 删掉 UI 话布那段就没法证明"壳还能不能编译"。
//   → 客户端也拆成零件，由本脚本拼成**同一个** __ModuleLoader__ 模块。
//
// 拼装规则在 tools/lib/client-assemble.cjs（含零件顺序、模块包装、exclude）。
// 改任何 src/client/** 之后必须重跑本脚本 —— tools/deploy.cjs 会检查产物新鲜度。
//
// 用法：node tools/build-client.cjs
'use strict'
const fs = require('fs')
const path = require('path')
const { assemble } = require('./lib/client-assemble.cjs')

const ROOT = path.join(__dirname, '..')
const OUT = path.join(ROOT, 'lib', 'client.js')

// 第 1 步的"整份旧单文件当唯一零件"只用于零行为变化证明；拆完零件后走默认 PARTS。
const result = assemble()

fs.writeFileSync(OUT, result.source)
console.log('built lib/client.js from ' + result.parts.length + ' parts, ' + result.chars + ' chars')
