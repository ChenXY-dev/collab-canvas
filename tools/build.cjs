#!/usr/bin/env node
// DSH Collab-Canvas · bundle builder
//
// 2026-11-21 架构重构：支持「壳 + 共享内核 + 功能子目录」布局
//
//   两种模式，自动识别：
//   ── 新模式（推荐）────────────────────────────────────────────
//     src/shell/*.js              壳：只做装配（apply 入口、遍历功能清单）
//     src/core/*.js               共享内核：禁止依赖任何功能
//     src/features/<name>/*.js    功能：各自独立闭包，删除任一不影响其他
//
//     产物结构：
//       function __ccv_core__(ctx) { …core… }
//       function __ccv_feature_<name>__(ctx, k) { …feature… }
//       export function apply(ctx, config) {
//         const k = __ccv_core__(ctx)
//         for (const f of [存在的功能]) { try { f(ctx, k) } catch (e) { 记日志，不拖垮插件 } }
//       }
//     功能清单**按目录是否存在生成**（不存在就不出现，绝不 import/引用）✓
//
//   ── 旧模式（迁移期间，src/host/ 还有文件时）──────────────────
//     src/host/*.js 按名排序，全部拼进 apply 函数体（原行为，逐字节不变）
//
// 用法：node tools/build.cjs
'use strict'
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const DIST = path.join(ROOT, 'dist')
if (!fs.existsSync(DIST)) fs.mkdirSync(DIST, { recursive: true })

const IMPORT_HEAD = [
  'import { defineTool } from "@deepseek-ai/dsh-tools"',
  'import nodefs from "node:fs"',
  'import path from "node:path"',
  'import { exec, execFile, spawn } from "node:child_process"'
].join('\n')

const NAME = 'collab-canvas-host'
const INJECT = ['std:timer', 'tools', 'fs', 'webServer', 'systemPrompt']

function readDirJs(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter(function (f) { return f.endsWith('.js') }).sort()
}

function bodyOf(dir, file) {
  return '\n    // ==================== ' + file + ' ====================\n' +
    fs.readFileSync(path.join(dir, file), 'utf8').trim()
}

// 模板字符串 EDITOR_PANEL_JS 转普通字符串（反引号会破坏 ESM）
function fixTemplateLiterals(src) {
  return src.replace(/const EDITOR_PANEL_JS = `([\s\S]*?)`/m, function (m, content) {
    const escaped = content.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')
    return "const EDITOR_PANEL_JS = '" + escaped + "'"
  })
}

// ── 旧模式：src/host/*.js 全部拼进 apply ────────────────────────
function buildLegacy(files) {
  const dir = path.join(ROOT, 'src', 'host')
  let body = files.map(function (f) { return bodyOf(dir, f) }).join('\n')
  body = fixTemplateLiterals(body)
  return {
    out: '// DSH Collab-Canvas · host bundle — GENERATED — DO NOT EDIT\n' +
      '// 改源码 src/host/*.js 后重新构建：node tools/build.cjs\n' +
      IMPORT_HEAD + '\n' +
      "export const name = '" + NAME + "'\n" +
      'export const inject = ' + JSON.stringify(INJECT) + '\n' +
      'export function apply(ctx, config) {\n' + body + '\n}\n',
    mode: 'legacy',
    parts: files.length
  }
}

// ── 新模式：core 闭包 + 每个功能一个闭包 + 壳 ---------------
function buildModern() {
  const coreDir = path.join(ROOT, 'src', 'core')
  const shellDir = path.join(ROOT, 'src', 'shell')
  const featRoot = path.join(ROOT, 'src', 'features')

  const coreFiles = readDirJs(coreDir)
  if (!coreFiles.length) throw new Error('新模式需要 src/core/ 里至少一个 .js')

  // 功能清单：按目录存在与否生成（这是"删掉功能仍能启动"的关键）
  const featureNames = fs.existsSync(featRoot)
    ? fs.readdirSync(featRoot, { withFileTypes: true })
      .filter(function (d) { return d.isDirectory() })
      .map(function (d) { return d.name })
      .filter(function (n) { return readDirJs(path.join(featRoot, n)).length > 0 })
      .sort()
    : []

  const shellFiles = readDirJs(shellDir)
  if (!shellFiles.length) throw new Error('新模式需要 src/shell/ 里至少一个 .js（apply 入口）')

  // 1) 共享内核：函数体内直接写 core 源（它们共享一个闭包），末文件负责 return k
  const coreBody = coreFiles.map(function (f) { return bodyOf(coreDir, f) }).join('\n')

  // 2) 每个功能：独立闭包（互不污染作用域）
  let featCode = ''
  featureNames.forEach(function (n) {
    const fn = fnNameFor(n)
    const body = readDirJs(path.join(featRoot, n)).map(function (f) {
      return bodyOf(path.join(featRoot, n), f)
    }).join('\n')
    featCode += '\nfunction ' + fn + '(ctx, k) {\n' + body + '\n}\n'
  })

  // 3) 壳：apply 入口（壳自己也是一个闭包，避免污染）
  const shellBody = shellFiles.map(function (f) { return bodyOf(shellDir, f) }).join('\n')

  const list = featureNames.map(fnNameFor).join(', ')
  const out = '// DSH Collab-Canvas · host bundle — GENERATED — DO NOT EDIT\n' +
    '// 架构：壳 + 共享内核 + 功能子目录（改源码后重新构建：node tools/build.cjs）\n' +
    '// 功能清单（按目录自动生成）：' + (featureNames.length ? featureNames.join(', ') : '（无）') + '\n' +
    IMPORT_HEAD + '\n' +
    "export const name = '" + NAME + "'\n" +
    'export const inject = ' + JSON.stringify(INJECT) + '\n' +
    '// ─── 共享内核（禁止依赖任何功能）───\n' +
    'function __ccv_core__(ctx) {\n' + coreBody + '\n}\n' +
    featCode +
    '// ─── 壳：只做装配 ───\n' +
    'function __ccv_shell__(ctx, k) {\n' + shellBody + '\n}\n' +
    'export function apply(ctx, config) {\n' +
    '  const k = __ccv_core__(ctx)\n' +
    '  const FEATURES = [' + list + ']\n' +
    '  for (const f of FEATURES) {\n' +
    '    try { f(ctx, k) } catch (e) {\n' +
    "      try { console.error('[collab-canvas] 功能注册失败（已跳过）:', (e && e.message) || e) } catch (_) {}\n" +
    '    }\n' +
    '  }\n' +
    '  return __ccv_shell__(ctx, k)\n' +
    '}\n'

  return { out: fixTemplateLiterals(out), mode: 'modern', parts: featureNames.length, features: featureNames }
}

function fnNameFor(dirName) {
  return '__ccv_feature_' + String(dirName).replace(/[^A-Za-z0-9]+/g, '_') + '__'
}

// ── 入口 ────────────────────────────────────────────────────
const legacyFiles = readDirJs(path.join(ROOT, 'src', 'host'))
const modernReady = fs.existsSync(path.join(ROOT, 'src', 'core')) &&
  readDirJs(path.join(ROOT, 'src', 'core')).length > 0 &&
  fs.existsSync(path.join(ROOT, 'src', 'shell'))

let result
if (modernReady) {
  result = buildModern()
} else if (legacyFiles.length) {
  result = buildLegacy(legacyFiles)
} else {
  throw new Error('没有可构建的源码：既没有 src/host/*.js，也没有 src/core + src/shell')
}

const target = path.join(DIST, 'host.js')
fs.writeFileSync(target, result.out)
console.log('built', path.relative(ROOT, target), 'from', result.parts, 'modules,', result.out.length, 'chars',
  '[' + result.mode + (result.features ? ': ' + result.features.join(', ') : '') + ']')
