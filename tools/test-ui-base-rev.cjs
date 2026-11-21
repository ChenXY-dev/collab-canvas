// B-08 回归：列表接口的 rev 必须一路带到客户端，首次保存才能带 baseRev
const fs = require('fs')
const path = require('path')
const WS = path.join(__dirname, '..')

let pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }

console.log('\n══ UI 话布 · 首次保存的 baseRev（B-08）══')

const viewSrc = fs.readFileSync(path.join(WS, 'lib/ui/ui-view.js'), 'utf8')
const clientSrc = fs.readFileSync(path.join(WS, 'src/client/features/ui-canvas.js'), 'utf8')

// ① ui-view 的 list() 必须把 rev 带出来
ok(viewSrc.indexOf('rev: x.rev') >= 0, "ui-view 的 list() 透传 rev（原来丢掉了）")
ok(viewSrc.indexOf('cache[id] = String(x.md') >= 0, 'md 仍从列表缓存（行为不变）')

// ② 客户端要有 seedDocRev，并在拿到 docs 后调用
ok(clientSrc.indexOf('function seedDocRev(') >= 0, '客户端有 seedDocRev()')
ok(clientSrc.indexOf('seedDocRev(list)') >= 0, '拿到 list 之后立刻种 docRev')
ok(clientSrc.indexOf('props && props.docs') < 0, '功能文件不得引用未定义的 props（曾导致整套视图报错）')
ok(clientSrc.indexOf("docRev[d.path] = d.rev") >= 0, '种的是 d.rev（服务端指纹，不是自算）')

// ③ 保存链路仍然带上 baseRev（不能被这次改动破坏）
ok(clientSrc.indexOf('baseRev') >= 0, '保存仍发 baseRev')
ok(clientSrc.indexOf('docRev[name] = rev') >= 0, '保存成功后回写 rev')

// ④ 运行时行为：用桩验证 list() 真的把 rev 映射出来
const uiViewMod = { exports: {} }
global.window = {
  __ccvSid: '',
  fetch: function () {
    return Promise.resolve({
      ok: true,
      json: function () {
        return Promise.resolve({ ok: true, docs: [{ name: 'a.md', title: 'A', md: 'x', rev: '11-abcdef01' }] })
      }
    })
  }
}
global.fetch = global.window.fetch
try {
  new Function('module', 'exports', 'window', viewSrc)(uiViewMod, uiViewMod.exports, global.window)
  const view = uiViewMod.exports
  ok(view && typeof view.liveSource === 'function', 'ui-view 导出 liveSource')
  if (view && typeof view.liveSource === 'function') {
    const src = view.liveSource()
    src.list().then(function (docs) {
      ok(Array.isArray(docs) && docs.length === 1, 'list() 返回 1 篇')
      ok(docs[0].rev === '11-abcdef01', 'list() 里带上了 rev（实际 ' + JSON.stringify(docs[0] && docs[0].rev) + '）')
      console.log('\n  ────────────────────────')
      console.log('    baseRev 链路：' + pass + ' 通过 / ' + fail + ' 失败')
      process.exit(fail ? 1 : 0)
    }).catch(function (e) {
      console.log('  ✗ list() 抛错：' + (e && e.message))
      process.exit(1)
    })
  } else {
    console.log('  ✗ 拿不到 liveSource')
    process.exit(1)
  }
} catch (e) {
  console.log('  ✗ 加载 ui-view 失败：' + (e && e.message))
  process.exit(1)
}
