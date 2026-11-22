// 用真实 Edge（无头 + CDP）打开 DSH 页面，点开「话布」标签，检查 UI 话布到底渲染成什么样。
// 这样不需要主人做任何操作 —— 我自己看。
const fs = require('fs')
const path = require('path')
const os = require('os')
const { spawn } = require('child_process')

let WebSocket
try { WebSocket = require(path.join('E:', 'DeepSeek Harness', 'node_modules', 'ws')) } catch (e) {
  console.log('  ✗ 找不到 ws 模块：' + e.message); process.exit(1)
}

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const PORT = 9333
const URL = process.env.CCV_URL || 'http://127.0.0.1:3080/'
const profile = path.join(os.tmpdir(), 'ccv-edge-profile')

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms) }) }

function httpJson(url) {
  return new Promise(function (resolve, reject) {
    require('http').get(url, function (res) {
      let s = ''
      res.on('data', function (d) { s += d })
      res.on('end', function () { try { resolve(JSON.parse(s)) } catch (e) { reject(e) } })
    }).on('error', reject)
  })
}

;(async function () {
  const args = [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + profile,
    '--window-size=1600,1000',
    URL
  ]
  const child = spawn(EDGE, args, { stdio: 'ignore' })
  await sleep(2500)

  let targets
  for (let i = 0; i < 10; i++) {
    try { targets = await httpJson('http://127.0.0.1:' + PORT + '/json/list'); break } catch (_) { await sleep(700) }
  }
  if (!targets) { console.log('  ✗ 连不上调试端口'); child.kill(); process.exit(1) }
  const page = targets.find(function (t) { return t.type === 'page' })
  if (!page) { console.log('  ✗ 没有 page target'); child.kill(); process.exit(1) }

  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false })
  let id = 0
  const pending = new Map()
  ws.on('message', function (raw) {
    const msg = JSON.parse(String(raw))
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id) }
  })
  await new Promise(function (r) { ws.on('open', r) })
  function send(method, params) {
    return new Promise(function (resolve) {
      const i = ++id
      pending.set(i, resolve)
      ws.send(JSON.stringify({ id: i, method: method, params: params || {} }))
    })
  }
  async function evalJs(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    return r && r.result && r.result.result ? r.result.result.value : undefined
  }

  await send('Runtime.enable')
  await send('Page.enable')
  await send('Page.navigate', { url: URL })
  await sleep(6000)

  console.log('  页面标题: ' + (await evalJs('document.title')))
  console.log('  话布按钮数（未点开时）: ' + (await evalJs("document.querySelectorAll('.uiv-hbtn').length")))
  console.log('  当前视图版本: ' + (await evalJs('window.__ccvUiViewVersion || "(未加载)"')))

  // 找「话布」标签并点击
  const clicked = await evalJs(`(function(){
    var all = Array.prototype.slice.call(document.querySelectorAll('*'))
    var hit = all.filter(function(n){ return n.children.length === 0 && /^话布$/.test((n.textContent||'').trim()) })
    if (!hit.length) return 'no-tab'
    var el = hit[0]
    var target = el.closest('[role="tab"], button, a, li') || el.parentElement || el
    target.click()
    return 'clicked:' + (target.tagName||'') + ':' + ((target.textContent||'').trim().slice(0,20))
  })()`)
  console.log('  点标签结果: ' + clicked)
  await sleep(5000)

  const state = await evalJs(`(function(){
    var root = document.querySelector('[data-ccv-uiv]')
    var hd = document.querySelector('.uiv-hd')
    var stage = document.querySelector('.uiv-stage')
    return JSON.stringify({
      hasRoot: !!root,
      buttons: document.querySelectorAll('.uiv-hbtn').length,
      stamp: (document.querySelector('.uiv-ver')||{}).textContent || '',
      viewVersion: window.__ccvUiViewVersion || '',
      hdText: hd ? (hd.textContent||'').trim().slice(0,60) : '',
      stageKids: stage ? stage.children.length : -1,
      rootW: root ? root.clientWidth : 0,
      lw: root ? root.style.getPropertyValue('--uiv-lw') : '',
      rw: root ? root.style.getPropertyValue('--uiv-rw') : '',
      layersOn: (document.querySelector('.uiv-layers')||{getAttribute:function(){return null}}).getAttribute('data-on'),
      composeOn: (document.querySelector('.uiv-compose')||{getAttribute:function(){return null}}).getAttribute('data-on'),
      err: (document.querySelector('.uiv-err')||{}).textContent || ''
    })
  })()`)
  console.log('  UI 话布现状: ' + state)

  // 点「图层」按钮，看抽屉开不开
  const clickLayers = await evalJs(`(function(){
    var b = Array.prototype.slice.call(document.querySelectorAll('.uiv-hbtn')).filter(function(x){ return (x.textContent||'').trim()==='图层' })[0]
    if (!b) return 'no-button'
    b.click(); return 'ok'
  })()`)
  await sleep(800)
  console.log('  点「图层」: ' + clickLayers + ' → data-on=' + (await evalJs("(document.querySelector('.uiv-layers')||{getAttribute:function(){return null}}).getAttribute('data-on')")))

  const shot = await send('Page.captureScreenshot', { format: 'png' })
  if (shot && shot.result && shot.result.data) {
    const out = path.join(os.tmpdir(), 'ccv-preview', 'live-dsh.png')
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, Buffer.from(shot.result.data, 'base64'))
    console.log('  截图: ' + out)
  }

  ws.close()
  child.kill()
  await sleep(300)
})().catch(function (e) {
  console.log('  ✗ 失败：' + (e && e.message))
  process.exit(1)
})
