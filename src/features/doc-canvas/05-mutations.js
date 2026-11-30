// 共享变更逻辑（RPC 与模型工具共用同一套历史栈）
// [[CCV-UNDO-BEGIN]] —— 到 END 之间是「历史栈 + 撤销/重做」的全部代码，
// tools/test-host-undo.cjs 会把这一段切出来跑（标记没了它立刻报错，不会悄悄测过期副本）。
var HISTORY_MAX = 50
// 连续编辑合并的时间窗（见 pushHistory 里的说明）
var HISTORY_MERGE_MS = 60 * 1000
function pushHistory(c, before, after, source, version) {
  // ★ 合并连续编辑（2026-10-11 加）—— **自动保存的前提** ✓
  //   为什么要它：接了自动保存之后，停手 1.5 秒就可能写一次 ✓ 若每次都落一条历史 ✗
  //   撤销栈会被冲爆（按一次撤销只退一小步 ✗ 主人会以为"撤不动"✗）。
  //   成熟文档软件都做这件事（Google Docs 把短时间内的连续编辑合成一个版本 ✓）。
  //
  //   判据三条，缺一不可：
  //     ① 来源相同 —— AI 改的与人改的不该合成一步 ✗（撤销时想分清是谁改的 ✓）
  //     ② 时间相近 —— 隔太久的两段编辑该分开，否则撤销粒度太粗 ✗
  //     ③ **首尾相接**：新一次的 before === 上一条的 after ✓✓ —— 这条最硬，
  //        它证明中间**没有任何别的改动**（撤销 / 重做 / 别处的写入都会破坏它 ✓）
  var last = c.history.length ? c.history[c.history.length - 1] : null
  if (last && last.source === source
    && (Date.now() - (last.at || 0)) < HISTORY_MERGE_MS
    && last.after === before) {
    last.after = after            // 终点往后延 ✓ 起点不动 ✓
    last.at = Date.now()
    last.version = version
    c.redoStack.length = 0
    return
  }
  c.history.push({ opId: 'op-' + Date.now().toString(36) + '-' + (++idSeq), source: source, before: before, after: after, at: Date.now(), version: version })
  if (c.history.length > HISTORY_MAX) c.history.shift()
  c.redoStack.length = 0
}

// ═══ 撤销 / 重做 ══════════════════════════════════════════════════
// 为什么抽成函数：包级 RPC（06-rpc）和 HTTP 端点（09-http）都要用它。
// 两处各写一套的话，日后改一处漏一处 —— meta 落点那次故障就是这么来的
// （persistMeta 与 restore 各持一份候选清单，DSH 升级后两者都没包含真正的存储根）。
//
// ⚠️ 只回退 content，**不往 history 里塞新条目**：否则「撤销」本身变成一步可撤销的操作，
//    按一次栈也跟着长，用户会觉得撤不回去（撤了 A，栈顶又变成刚才那次撤销）。
// ⚠️ version 必须 +1：客户端靠 knownVer 做并发保护，版本不动的话它下一次写入
//    还是拿着旧版本号 → 被自己挡下或误判成冲突。返回新版本号，客户端据此同步。
// ⚠️ dirty + debouncedFlush：撤销的结果要落盘，否则刷新后撤销白做。
function undoCanvas(c) {
  if (!c) return { ok: false, error: '画布不存在' }
  if (!c.history.length) return { ok: true, noop: true, content: c.content, version: c.version }
  const rec = c.history.pop()
  c.redoStack.push(rec)
  c.content = rec.before
  c.version += 1
  c.dirty = true
  c.updatedAt = Date.now()
  debouncedFlush()
  return { ok: true, content: c.content, version: c.version, source: rec.source || null, at: rec.at || null }
}
function redoCanvas(c) {
  if (!c) return { ok: false, error: '画布不存在' }
  if (!c.redoStack.length) return { ok: true, noop: true, content: c.content, version: c.version }
  const rec = c.redoStack.pop()
  c.history.push(rec)
  c.content = rec.after
  c.version += 1
  c.dirty = true
  c.updatedAt = Date.now()
  debouncedFlush()
  return { ok: true, content: c.content, version: c.version, source: rec.source || null, at: rec.at || null }
}
// 给界面用：按钮该不该灰掉。调用方在 read/write/undo/redo 的响应里带上它。
function canUndo(c) { return !!(c && c.history && c.history.length) }
function canRedo(c) { return !!(c && c.redoStack && c.redoStack.length) }
// [[CCV-UNDO-END]]


function createCanvasDoc(title) {
  // 标题净化：AI/导入可能把 "xxx.md" 当标题传入，canvas_save 落盘时会变成
  // "xxx.md.md" 双扩展名文件——这里统一剥掉尾扩展名
  title = String(title || '').replace(/\.(md|markdown)$/i, '') || '未命名话布'
  const id = 'cv-' + Date.now().toString(36) + '-' + (++idSeq)
  const c = { id: id, title: title, type: 'document', content: '', version: 1, filePath: null, history: [], redoStack: [], dirty: true, updatedAt: Date.now() }
  canvases.set(id, c)
  activeId = id
  persistMeta()
  debouncedFlush()
  return c
}

// ─── 选区编辑区（scratch 画布）─────────────────────────────────────
// 规格：canvas-docs/话布选区编辑区方案.md（第三、四节）
//
// 形态：一个**临时画布**，type='scratch'。借画布的壳只为两件事 ——
//   ① 给 AI 一条**现成的写入通道**（canvas_write，不用给它造新工具）
//   ② 白得一套版本号与历史栈（撤销直接可用）
// 三条约束（第九节「明确不做」）：
//   · 不进任何清单（list 端点过滤 type==='scratch'）
//   · 不写进 meta（persistMeta 过滤）—— 一次性对象，重启即消失
//   · 不给人看、不给人改（没有界面）
//
// ⚠️ 刻意**不调用** persistMeta / debouncedFlush —— 它是内存对象，
//    一旦落盘就不再"一次性"了（步骤 6 专门验这条）。
let scratchSeq = 0
function createScratchCanvas(b) {
  b = b || {}
  const id = 'scratch-' + Date.now().toString(36) + '-' + (++scratchSeq)
  const quote = String(b.quote || '')
  const c = {
    id: id, title: '选区片段', type: 'scratch',
    content: quote, version: 1, filePath: null,
    history: [], redoStack: [], dirty: false, updatedAt: Date.now(),
    // 绑定：主文档 + 位置 + 指纹。位置由 host 侧按**引文与序数**解析
    //（与「位置主动注入」用同一套算法 —— 渲染前后出现顺序不变，口径一致）。
    scratch: {
      docId: b.docId || null,
      docPath: b.docPath || null,
      offset: (typeof b.offset === 'number') ? b.offset : -1,
      length: (typeof b.length === 'number' && b.length >= 0) ? b.length : quote.length,
      docVersion: (typeof b.docVersion === 'number') ? b.docVersion : 0,
      ordinal: (typeof b.ordinal === 'number') ? b.ordinal : 0,
      dupCount: (typeof b.dupCount === 'number') ? b.dupCount : 0,
      // 哪一笔上报建的这个区 —— 注入时靠它把「这一轮引用到的」认出来
      pinCode: (typeof b.pinCode === 'number') ? b.pinCode : 0,
      // ⚠️ **建区时的原始引文**（2026-10-11 加，拼接要用）。
      //   为什么必须单独留一份：编辑区的内容会被 AI 改掉 ✗，而拼接前要校验
      //   "主文档 [偏移, 偏移+长度) 那一段还是不是原来那段" —— 拿被改过的内容去比
      //   必然比不过 ✗。
      origQuote: quote,
      spliced: false,
      at: Date.now(),
    },
  }
  canvases.set(id, c)
  return c
}

// 找某个 pin 建出来的编辑区（没有就返回 null）
function scratchForPin(pinCode) {
  if (!pinCode) return null
  let hit = null
  canvases.forEach(function (c) {
    if (hit) return
    if (c && c.type === 'scratch' && c.scratch && c.scratch.pinCode === pinCode) hit = c
  })
  return hit
}

// ═══ AI 改动记录（喂给画布端的「跳过去给我看」）══════════════════════
// 需求（主人 2026-09-15）：AI 改完文档后，画布自动跳到改动处，让主人当场核对。
//
// 为什么要在这里记：applyWrite 是所有改动的必经之路，而且它手里同时握着
// **改前**（before）与**改后**（after）两份完整内容 —— 只有这里才知道"改在哪了"。
//
// 为什么只记 source==='ai'：同一条路还走用户的输入（'human'：界面自动保存、
// 外部回写）。那些是**主人自己**在改，跳给自己看毫无意义，还会打断输入。
// [[CCV-CHANGE-BEGIN]]
var AI_CHANGES_MAX = 20   // 队列上限，防失控（画布端按 seq 增量取，取过的就不再要）
var aiChanges = []
var aiChangeSeq = 0

// 锚点长度。为什么是 40：太短容易在正文里撞到别的地方（撞了就跳错位置），
// 太长则可能横跨被改动的内容 —— 锚点**必须改前改后都存在**才可靠，
// 所以只能从"公共前缀/后缀"里取（那部分逐字相同）。
var ANCHOR_CHARS = 40
// 新内容最多带多少字给画布端。太长对"找地方"没有帮助，只增加传输。
var ADDED_MAX = 160
// 搜索键**最少**几个字。见 widenSpan 的注释：不撑开的话，
// AI 只改一个字时搜索键就只有 1 个字，在全文里太容易撞到别处。
var MIN_SPAN = 8

// 找 before / after 的最长公共前缀与后缀，中间那段就是改动区间。
//
// 为什么不用正经的逐行 diff：AI 改话布绝大多数是**整篇 replace、实际只动几处**，
// 公共前后缀能**精确圈出**那几处。
// 它唯一的偏差是"改动分散在两处以上"时会圈得偏大（从第一处一直圈到最后一处），
// 但那种情况跳过去仍然看得见（跳到第一处），可以接受 —— 先用最简的换最稳的。
function diffSpan(before, after) {
  var p = 0
  var minLen = Math.min(before.length, after.length)
  while (p < minLen && before.charAt(p) === after.charAt(p)) p++
  var s = 0   // 从末尾往前数的公共长度
  var maxS = Math.min(before.length - p, after.length - p)
  while (s < maxS
    && before.charAt(before.length - 1 - s) === after.charAt(after.length - 1 - s)) s++
  return { start: p, end: after.length - s, beforeEnd: before.length - s }
}

// 把改动区间往两边撑开到至少 min 个字。
//
// 🔴 为什么非撑不可（实测踩到的）：公共前后缀算出来的是**最小**区间。
//    「散步」→「跑步」只会圈出「散」→「跑」，因为「步」被算成公共后缀；
//    只换一个字时区间更是只有 1 个字。而画布端是拿这个区间的文字**去全文里找**的
//    —— 1 个字的键到处都能撞上，它会跳到错的地方，主人看到一段没变的文字，
//    还以为 AI 改错了。**我们只需要"跳对地方"，不需要"精确到字"**，
//    所以宁可多圈几个字。
function widenSpan(start, end, len, min) {
  var need = min - (end - start)
  if (need <= 0) return { start: start, end: end }
  var ns = Math.max(0, start - Math.ceil(need / 2))
  var ne = Math.min(len, end + (need - (start - ns)))
  if (ne - ns < min) ns = Math.max(0, ne - min)   // 右边先顶到头了，剩下的额度补给左边
  return { start: ns, end: ne }
}

/**
 * 记一笔「AI 把这篇文档改在哪了」。
 * @returns {object|null} 记录；没变化或出错都返回 null（调用方不关心，静默）
 */
function noteAiChange(c, before, after) {
  try {
    if (before === after) return null        // 内容没变 → 不记，免得画布端白跳一次
    var d = diffSpan(before, after)          // 最小区间（纯计算，别在这里动手脚）
    var w = widenSpan(d.start, d.end, after.length, MIN_SPAN)   // 搜索键要撑开，理由见上
    var rec = {
      seq: ++aiChangeSeq,
      at: Date.now(),
      canvasId: c.id,
      title: c.title,
      version: c.version,
      // 改动点**之前**的文字（取自公共前缀 → 改前改后都在，可靠）
      head: after.slice(Math.max(0, d.start - ANCHOR_CHARS), d.start),
      // 改动点**之后**的文字（取自公共后缀 → 同理）
      tail: after.slice(d.end, d.end + ANCHOR_CHARS),
      // ⚠️ added 是**撑开过**的，它的长度**不等于** addedChars —— 两个数用途不同：
      //    · added      给画布端"去全文里找地方"（越长越不容易撞，见 widenSpan）
      //    · addedChars 报"真实改了几个字"（老实数，给日志和判断用）
      //    别把它们当成同一个数，也别据此以为撑开是 bug。
      added: after.slice(w.start, w.end).slice(0, ADDED_MAX),
      // 规模。注意这里是**最小**改动量，不是撑开后的长度
      removedChars: d.beforeEnd - d.start,
      addedChars: d.end - d.start
    }
    aiChanges.push(rec)
    if (aiChanges.length > AI_CHANGES_MAX) aiChanges.shift()
    return rec
  } catch (e) { return null }                // 记录失败绝不影响写入本身
}
// [[CCV-CHANGE-END]]

function applyWrite(c, content, mode, baseVersion, source) {
  if (typeof baseVersion === 'number' && baseVersion !== c.version) {
    return { conflict: true, currentVersion: c.version, currentContent: c.content }
  }
  const before = c.content
  if (!mode || mode === 'replace') c.content = content
  else if (mode === 'append') c.content = before + content
  else if (mode === 'prepend') c.content = content + before
  else return { badMode: true }
  c.version += 1
  c.dirty = true
  c.updatedAt = Date.now()
  pushHistory(c, before, c.content, source, c.version)
  // 只记 AI 的改动 —— 主人自己打字/自动保存不该触发"跳过去给你看"
  if (source === 'ai') {
    noteAiChange(c, before, c.content)
    // 🔴 AI 的改动**立刻落盘**，不等那 1.5 秒防抖。
    // 为什么要区别对待：防抖是为「人在连续打字」准备的（合并成一次写），
    // 而 AI 一次改动就是一次，没有可合并的东西，等 1.5 秒只有坏处 ——
    // 主人改完马上去看磁盘、或让别的工具读这个文件，看到的还是上一版，
    // 会以为「根本没写进去」（2026-09-15 实测报告过）。这是**静默的误导**。
    // 失败不影响内存结果（内存里已经是新内容），防抖那次还会兜底重试一遍。
    saveSerial(c).then(function () { return persistMeta() }).catch(function (e) {
      console.error('[collab-canvas] ai 立即落盘失败（防抖那次会重试）:', c.title, e && e.message)
    })
  }
  debouncedFlush()
  return { version: c.version }
}

async function loadFileDoc(filePath, title) {
  const target = await fs.resolve(filePath)
  let key
  try { key = path.resolve(String(target)) } catch (_) { key = String(target) }
  // ⚠️ 同一文件已经有画布 → 直接复用，绝不再新建一条。
  // 否则每加载一次就多一条指向同一 filePath 的记录，两条各自持有内存内容：
  // 旧的那条是过期的，它一旦保存就把文件覆盖回旧内容 ——
  // 用户以为改好了，实际被静默回滚（2026-09-13 另一会话实测到的重复画布即此）。
  let existing = null
  canvases.forEach(function (x) {
    if (existing || !x.filePath) return
    let k2
    try { k2 = path.resolve(String(x.filePath)) } catch (_) { k2 = String(x.filePath) }
    if (k2 === key) existing = x
  })
  if (existing) {
    activeId = existing.id
    return existing
  }
  const content = await fs.readText(target)
  const id = 'cv-' + Date.now().toString(36) + '-' + (++idSeq)
  const t = title || baseName(filePath).replace(/\.[^.]+$/, '') || 'loaded'
  const c = { id: id, title: t, type: 'document', content: content, version: 1, filePath: filePath, history: [], redoStack: [], dirty: false, updatedAt: Date.now() }
  canvases.set(id, c)
  activeId = id
  persistMeta()
  return c
}

// ─── 把「任意目录的 .md」收进话布文档（POST /api/canvas/import）──────────
// 主人 2026-11-28：查看器已经接管了**所有** .md 预览（标签页上写着「话布文档」），
//   但「话布文档清单」只认 canvas-docs 里**已登记**的画布 ✗
//   → 剑三桌宠\CatMusician研究\06-剑三乐器音域实测.md 这种打开了也不进清单 ✗
//   预期：打开了就应该能在话布文档里看到 ✓（落在客户端的「未归属」组）
//
// 三条纪律（任务书）：
//   ① 幂等：同一个文件（filePath 归一化后比对）只登记一次 ✓
//   ② **不**加进任何会话组、**不**改 activeId → 保持「未归属」✓
//   ③ id 算法必须与 04-persistence.js 的 autoRegisterLooseDocs **同一个函数** ★
//      为什么是硬要求：同一文件两条记录 = 各自持有一份内存内容，
//      旧的那条一旦保存就把文件覆盖回旧内容（2026-09-13 实测过，见 loadFileDoc 注释）✗✗
//      → 所以下面这个函数被两边共用，谁也别再复制一份算法（会漂移）
function fileCanvasIdFor(absPath) {
  let key
  try { key = path.resolve(String(absPath)) } catch (_) { key = String(absPath) }
  // djb2（与 autoRegisterLooseDocs 一字不差：初始 5381、尾 7 位 base36）
  let h = 5381
  for (let i = 0; i < key.length; i++) h = (((h << 5) + h + key.charCodeAt(i)) | 0)
  return { id: 'cv-file-' + ('0000000' + (h >>> 0).toString(36)).slice(-7), key: key }
}
// filePath 归一化比较键：同一文件换个斜杠写法 / 大小写（Windows）不该登记成两条
function canvasFileKey(p) {
  let key
  try { key = path.resolve(String(p)) } catch (_) { key = String(p) }
  return (typeof process !== 'undefined' && process.platform === 'win32') ? key.toLowerCase() : key
}
const IMPORT_MAX_BYTES = 2 * 1024 * 1024   // 上限 2MB（任务书）

// 返回 { ok:true, id, title, existed, path? } 或 { ok:false, code, error }
async function importCanvasFromPath(rawPath) {
  const raw = String(rawPath == null ? '' : rawPath).trim()
  if (!raw) return { ok: false, code: 400, error: '缺少 path（要收进来的绝对路径）' }
  // ① 必须是绝对路径 —— 相对路径会随"当前工作目录"漂移，不能拿来当身份
  if (!path.isAbsolute(raw)) return { ok: false, code: 400, error: '必须是绝对路径' }
  let resolved = ''
  try { resolved = path.resolve(raw) } catch (_) { resolved = '' }
  if (!resolved) return { ok: false, code: 400, error: '路径无法解析' }
  // resolve 之后必须还是"它自己"（不能是靠 cwd 拼出来的另一条路径）
  //   ⚠️ 比较前去掉尾部路径分隔符：'H:/a/b.md/' 与 resolve 出来的 'H:\a\b.md'
  //      语义上是同一个文件，不该在这里被挡 ✗
  const trimSep = function (p) { return String(p || '').replace(/[\\/]+$/, '') }
  let normalized = raw
  try { normalized = path.normalize(raw) } catch (_) {}
  if (canvasFileKey(trimSep(resolved)) !== canvasFileKey(trimSep(normalized))) {
    return { ok: false, code: 400, error: '路径必须先 resolve 成绝对路径再传' }
  }
  // ② 只收 markdown（.md / .markdown）
  if (!/\.(md|markdown)$/i.test(resolved)) return { ok: false, code: 400, error: '只能收 .md / .markdown 文件' }
  // ③ 必须存在、是文件、可读、≤ 2MB
  let st = null
  try { st = nodefs.statSync(resolved) } catch (_) { return { ok: false, code: 400, error: '文件不存在' } }
  if (!st || !st.isFile()) return { ok: false, code: 400, error: '不是文件' }
  if (st.size > IMPORT_MAX_BYTES) return { ok: false, code: 400, error: '文件超过 2MB 上限' }
  // ④ 幂等：已登记（按归一化 filePath 比对）就直接回已有的 id
  const key = canvasFileKey(resolved)
  let existing = null
  canvases.forEach(function (c) {
    if (existing || !c || !c.filePath) return
    if (canvasFileKey(c.filePath) === key) existing = c
  })
  if (existing) return { ok: true, id: existing.id, title: existing.title, existed: true }
  // ⑤ 读内容（读不出来 = 不可读 → 400，绝不登记半截记录）
  let content = ''
  try { content = nodefs.readFileSync(resolved, 'utf8') } catch (e) {
    return { ok: false, code: 400, error: '文件读不出来：' + (e && e.message) }
  }
  // ⑥ 登记
  const fid = fileCanvasIdFor(resolved)
  if (canvases.has(fid.id)) {
    // 极罕见：不同路径哈希撞了同一个 id。**绝不覆盖已有记录**，明确报错更好排查
    const c0 = canvases.get(fid.id)
    return { ok: false, code: 409, error: '画布 id 冲突：' + fid.id + '（已属于《' + ((c0 && c0.title) || '?') + '》）' }
  }
  const title = baseName(resolved).replace(/\.(md|markdown)$/i, '') || '未命名'
  const c = {
    id: fid.id, title: title, type: 'document', content: content, version: 1,
    // 存正斜杠（与 canvasMdPath / autoRegisterLooseDocs 一致；Windows 下照常能读）
    filePath: String(resolved).replace(/\\/g, '/'),
    history: [], redoStack: [], dirty: false, updatedAt: Date.now(),
  }
  canvases.set(c.id, c)
  // ⚠️ 刻意**不**调 sessAdd / sessAddExclusive、**不**动 activeId（任务书：保持未归属）✓
  try { await persistMeta() } catch (e) {
    console.error('[collab-canvas] import 后写 meta 失败（内存里已收进来）:', e && e.message)
  }
  return { ok: true, id: c.id, title: c.title, existed: false, path: canvasMdPath(c) }
}

// ─── 删除文档（安全删除：能进回收站的进回收站，外部文件只注销）──────────
// 主人 2026-11-30：「话布文档缺少删除文档的功能」。
// 语义（任务书 task-37）：
//   · docsDir 内的文件 → 移到 canvas-docs/.trash/<YYYYMMDD-HHmmss>/<原相对路径>，**不硬删**
//   · docsDir 外的文件（外部导入，比如 剑三桌宠 那篇）→ **只注销登记，绝不删原文件**
//   · 注销要一起做干净：canvases / **所有** .sessions/*.json 的 ids / activeId / persistMeta
//   · 注销前先记下它所属的会话组（manifest.sess / 墓碑.sess）→ 恢复时插回原分组
//   · 幂等：再删同一个 id → 404（已经不存在）
//
// ⚠️ 两处容易写错、这里刻意写死：
//   ① 判断「在不在 docsDir 内」必须用 path.relative，不能拿字符串 startsWith ——
//      `canvas-docs2/x.md` 与 `canvas-docs/x.md` 前缀相同，startsWith 会误判成"内部文件"✗
//   ② 移动文件**先做**、失败就直接失败、**不注销**：文件没搬走却把登记删了 =
//      主人再也找不到这篇文档（比"删不掉"严重得多）✗
function docsDirAbsPath() {
  try { return path.resolve(String(docsDir())) } catch (_) { return '' }
}
// absPath 是否落在 docsDir 之内（含子目录；docsDir 目录本身不算"目录内的文件"）
function pathInsideDocs(absPath) {
  const root = docsDirAbsPath()
  if (!root || !absPath) return false
  const rel = path.relative(root, absPath)
  if (!rel || rel === '..' || path.isAbsolute(rel)) return false
  return rel.indexOf('..' + path.sep) !== 0
}
// 这篇画布对应的文件是不是「外部导入」（在 docsDir 之外）。
// 客户端拿它决定确认文案：外部文件必须明说「不会删除原文件」。
function canvasFileIsExternal(c) {
  if (!c || !c.filePath) return false
  let abs = ''
  try { abs = path.resolve(String(c.filePath)) } catch (_) { return false }
  return !pathInsideDocs(abs)
}
// 回收站目录名：YYYYMMDD-HHmmss（本地时间，主人一眼能对上是哪天删的）
function deleteTrashStamp(d) {
  const p = function (n) { return String(n).padStart(2, '0') }
  return String(d.getFullYear()) + p(d.getMonth() + 1) + p(d.getDate())
    + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds())
}
// 把文件移到 <docsDir>/.trash/<时间戳>/<原相对路径>，返回「相对 canvas-docs 的路径」（正斜杠）。
// 失败抛错 —— 调用方据此**放弃注销**，保证文件与登记不会只丢一半。
function moveCanvasFileToTrash(absFile) {
  const root = docsDirAbsPath()
  const rel = path.relative(root, absFile)
  const stamp = deleteTrashStamp(new Date())
  const dest = path.join(root, '.trash', stamp, rel)
  nodefs.mkdirSync(path.dirname(dest), { recursive: true })
  try {
    nodefs.renameSync(absFile, dest)
  } catch (e) {
    // 极少数情况（docsDir 与 .trash 不在一块盘上）rename 会 EXDEV → 复制后删源
    if (!e || e.code !== 'EXDEV') throw e
    nodefs.copyFileSync(absFile, dest)
    nodefs.unlinkSync(absFile)
  }
  return ['.trash', stamp, String(rel).replace(/\\/g, '/')].join('/')
}
// 从**所有**会话清单里摘掉这个 id，并顺手算出「同会话里下一篇」。
// ⚠️ 直接读盘，不用 sessState / sessLoad：sessLoad 会把已经不存在的 id 过滤掉，
//    而这里要的正是"删除前"的归属关系。
// 返回 { groups: [被改过的会话键], nextActive: string|null }
function detachFromAllSessions(id) {
  const dir = sessDirPath()
  let files = []
  try { files = nodefs.readdirSync(dir).filter(function (f) { return /\.json$/i.test(f) }).sort() } catch (_) {}
  const groups = []
  let nextActive = null
  for (const f of files) {
    const fp = joinPath(dir, f)
    let j = null
    try { j = JSON.parse(nodefs.readFileSync(fp, 'utf8')) } catch (_) { continue }
    if (!j || !Array.isArray(j.ids)) continue
    const idInList = j.ids.indexOf(id) >= 0
    // 只要「id 在 ids 里」或「activeId 正好是它」都得处理（后者可能是历史留下的不一致状态）
    if (!idInList && j.activeId !== id) continue
    const keep = j.ids.filter(function (x) { return x !== id })
    // activeId 命中被删的这篇 → 换成本组剩下的第一篇；否则原样保留（含 null）
    const groupNext = (j.activeId === id) ? (keep[0] || null) : (j.activeId || null)
    try {
      nodefs.writeFileSync(fp, JSON.stringify({ activeId: groupNext, ids: keep }, null, 2))
    } catch (_) { /* 单个组写不进去不影响别的组 */ }
    const key = String(f).replace(/\.json$/i, '')
    groups.push(key)
    if (!nextActive && groupNext) nextActive = groupNext
  }
  return { groups: groups, nextActive: nextActive }
}
// 会话键合法性：从 manifest / 墓碑里读回来的 sess 可能是手改过的 →
// **绝不能**拼进文件路径。与 09-http.js 的 sessSafe 输出口径一致
// （sessSafe 只留 \w / 中文 / 连字符，最长 80）。
function sessKeyIsSafe(key) {
  return typeof key === 'string' && /^[A-Za-z0-9_\u4e00-\u9fa5-]{1,80}$/.test(key)
}
// 扫描 .sessions/*.json：哪些会话的 ids 里**确实含**这篇文档。
// 删除时把它记进 manifest.sess / 墓碑.sess，恢复时据此放回原分组
// （2026-11-30 主人：「从回收站恢复后，文档掉进了『未归属』组 —— 应该回到它原来所属的会话组」）。
// ⚠️ 只读、不写盘；必须在 detachFromAllSessions **之前**调用（摘完就查不到归属了）。
// ⚠️ 只认 ids 里有的（历史遗留的 activeId 指向但 ids 里没有，不算归属）。
function sessionsContainingId(id) {
  if (!id) return []
  const dir = sessDirPath()
  let files = []
  try { files = nodefs.readdirSync(dir).filter(function (f) { return /\.json$/i.test(f) }).sort() } catch (_) { return [] }
  const out = []
  for (const f of files) {
    const fp = joinPath(dir, f)
    let j = null
    try { j = JSON.parse(nodefs.readFileSync(fp, 'utf8')) } catch (_) { continue }
    if (!j || !Array.isArray(j.ids) || j.ids.indexOf(id) < 0) continue
    const key = String(f).replace(/\.json$/i, '')
    if (sessKeyIsSafe(key)) out.push(key)
  }
  return out
}
// 把 id 放回这些会话组的**最前面**（去重；会话文件已不存在则跳过）。
// 返回真正放回去的组数 —— 0 表示没找回原分组（历史条目 / 原会话文件被删）。
// ⚠️ 只动 .sessions/*.json 的 ids；activeId 保持原样（恢复 ≠ 切换会话）。
function reattachToSessions(sessKeys, id) {
  if (!Array.isArray(sessKeys) || !sessKeys.length || !id) return 0
  const dir = sessDirPath()
  let restored = 0
  for (const rawKey of sessKeys) {
    const key = String(rawKey == null ? '' : rawKey)
    if (!sessKeyIsSafe(key)) continue
    const fp = joinPath(dir, key + '.json')
    let j = null
    try { j = JSON.parse(nodefs.readFileSync(fp, 'utf8')) } catch (_) { continue }
    if (!j || !Array.isArray(j.ids)) continue
    const keep = j.ids.filter(function (x) { return x !== id })
    keep.unshift(id)                                  // ★ 插回最前面（清单排序/默认打开都靠它）
    try {
      nodefs.writeFileSync(fp, JSON.stringify({ activeId: j.activeId || null, ids: keep }, null, 2))
    } catch (_) { continue }
    try { sessStore.delete(key) } catch (_) {}        // 缓存必须清：否则内存里还是「摘掉后」的旧清单
    restored++
  }
  return restored
}
// 删除一篇文档。
// 返回 { ok:true, id, title, movedTo?, fileKept?, activeId } 或 { ok:false, code, error }
async function deleteCanvasDoc(rawId) {
  if (typeof rawId !== 'string') return { ok: false, code: 400, error: '缺少或无效的文档 id' }
  const id = rawId.trim()
  if (!id) return { ok: false, code: 400, error: '缺少或无效的文档 id' }
  const c = canvases.get(id)
  if (!c) return { ok: false, code: 404, error: '文档不存在（可能已经被删除）' }
  const title = c.title || id
  // ★ 2026-11-30：先记下它原来属于哪些会话组 —— detachFromAllSessions 摘除之后就查不到了。
  //   恢复时按这份清单把它插回原分组（主人：「恢复后掉进『未归属』」）。
  const sessKeys = sessionsContainingId(id)
  let absFile = ''
  if (c.filePath) {
    try { absFile = path.resolve(String(c.filePath)) } catch (_) { absFile = '' }
  }
  let movedTo = ''
  let fileKept = false
  if (absFile && pathInsideDocs(absFile)) {
    const root = docsDirAbsPath()
    let rel = ''
    try { rel = path.relative(root, absFile) } catch (_) { rel = '' }
    if (rel && rel.split(path.sep)[0].toLowerCase() === '.trash') {
      // 已经躺在回收站里（比如从 .trash 里又收进来的）→ 不重复搬，也不删
      fileKept = true
    } else {
      // 先把未落盘的内容补进文件：回收站里保存的要是用户最后看到的那一版
      try {
        if (c.dirty) await saveSerial(c)
      } catch (e) {
        console.error('[collab-canvas] 删除前落盘失败（继续移动磁盘上那一份）:', title, e && e.message)
      }
      if (nodefs.existsSync(absFile)) {
        // 移动前记尺寸 —— 移动后原位置就 stat 不到了，而回收站列表要显示大小
        let sizeBefore = 0
        try { const st = nodefs.statSync(absFile); if (st && st.isFile()) sizeBefore = st.size } catch (_) {}
        try {
          movedTo = moveCanvasFileToTrash(absFile)
          // ★ 2026-11-30：同批目录写 manifest.json（回收站要能列出/恢复/永久删除）★
          //   originalRel：相对 canvas-docs 的原路径（恢复时按它放回去）
          //   fileRel    ：相对批次目录的路径（文件真正躺在回收站里的位置）
          //   写失败不影响删除本身 —— 没有 manifest 的批次会走「历史批次」扫描，
          //   仍然能列出/恢复（只是 id/title 要从文件名和批次时间合成）
          try {
            const parts = String(movedTo).split('/')          // ['.trash', <stamp>, ...]
            const batchAbs = path.join(root, '.trash', parts[1])
            appendTrashManifestItem(batchAbs, {
              key: trashRandomKey(),
              id: id,
              title: title,
              kind: 'internal',
              // ★ 记下删除前所属的会话组 → 恢复时放回原分组（2026-11-30 主人）
              sess: sessKeys,
              originalRel: String(rel).replace(/\\/g, '/'),
              fileRel: parts.slice(2).join('/'),
              size: sizeBefore,
              at: trashNowIso(new Date()),
            })
          } catch (e2) {
            console.error('[collab-canvas] 写回收站 manifest 失败（文件已在回收站，稍后靠历史批次扫描）:', e2 && e2.message)
          }
        } catch (e) {
          console.error('[collab-canvas] 移到回收站失败（不注销，文件和登记都保留）:', title, absFile, e && e.message)
          return { ok: false, code: 500, error: '移到回收站失败，未删除任何登记：' + (e && e.message) }
        }
        console.log('[collab-canvas] 已移入回收站:', absFile, '->', movedTo, '（' + title + '）')
      }
    }
  } else if (absFile) {
    // 外部导入：只注销登记，原文件一个字节都不碰
    fileKept = true
    // ★ 2026-11-30：记一条墓碑（回收站里能看见、能恢复；永久删除也**只删墓碑**）★
    //   原文件路径写进 absPath —— 恢复时按它重新读文件、重新登记（不搬动文件）
    try {
      let sizeExt = 0
      try { const st = nodefs.statSync(absFile); if (st && st.isFile()) sizeExt = st.size } catch (_) {}
      appendExternalTombstone({
        key: trashRandomKey(),
        id: id,
        title: title,
        kind: 'external',
        // ★ 记下删除前所属的会话组 → 恢复时放回原分组（2026-11-30 主人）
        sess: sessKeys,
        absPath: String(absFile).replace(/\\/g, '/'),
        at: trashNowIso(new Date()),
        size: sizeExt,
      })
    } catch (e) {
      console.error('[collab-canvas] 写回收站外部墓碑失败（只影响回收站可见性，原文件不受影响）:', e && e.message)
    }
  }
  // 注销：会话清单 → 内存登记表 → activeId → meta
  const det = detachFromAllSessions(id)
  det.groups.forEach(function (key) { try { sessStore.delete(key) } catch (_) {} })
  canvases.delete(id)
  if (activeId === id) activeId = det.nextActive || null
  await persistMeta()
  return {
    ok: true, id: id, title: title,
    movedTo: movedTo || undefined,
    fileKept: fileKept || undefined,
    activeId: activeId,
  }
}

// ─── 回收站（2026-11-30 主人：「点叉进回收站，回收站里能恢复、永久删除、清空」）──
// 数据都在 <docsDir>/.trash/ 下，分两种：
//   ① 内部文件（原本就在 canvas-docs 里）：真的被移到
//      .trash/<删除批次时间戳>/<原相对路径>，同批目录里留 manifest.json。
//   ② 外部文件（导入的，原文件在 canvas-docs 外）：原文件**一个字节都不动**，
//      只在 .trash/external.json 里记一条墓碑（absPath 指回原文件）。
// 历史批次（上一版删除留下的、没有 manifest）也必须能列出/恢复：
//   扫批次目录里的每个文件，用「批次时间 + 相对路径」**确定性地**合成 key。
//   ⚠️ 同一份数据每次算出的 key 必须一致 —— 恢复/永久删除只拿到 key，
//      算不出原来的条目就再也定位不到那个文件了。
var TRASH_MANIFEST_NAME = 'manifest.json'
var TRASH_EXTERNAL_NAME = 'external.json'
function trashRootAbs() { return path.join(docsDirAbsPath(), '.trash') }

// 本地时区的 ISO 字符串（形如 2026-11-30T18:30:00+08:00）—— 给人看、按时间排序都用它
function trashNowIso(d) {
  d = d || new Date()
  const p = function (n) { return String(n).padStart(2, '0') }
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const ao = Math.abs(off)
  return String(d.getFullYear()) + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
    + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds())
    + sign + p(Math.floor(ao / 60)) + ':' + p(ao % 60)
}
// 批次目录名 -> 时间：20260102-030405 -> 2026-01-02T03:04:05+08:00（历史批次没有 manifest，只能这样还原时间）
function trashStampToIso(stamp) {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(String(stamp || ''))
  if (!m) return ''
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]))
  return isNaN(d.getTime()) ? '' : trashNowIso(d)
}
// 随机 key：t- + 8 位 base36（同一批里也几乎不可能撞）
function trashRandomKey() {
  return 't-' + Math.random().toString(36).slice(2, 10).padEnd(8, '0')
}
// 历史批次条目的确定性 key（不能随机：每次列出来的必须还能再定位到同一个文件）
function trashLegacyKey(batchName, rel) {
  let h = 5381
  const s = String(batchName) + '/' + String(rel)
  for (let i = 0; i < s.length; i++) h = (((h << 5) + h + s.charCodeAt(i)) | 0)
  return 't-h' + ('0000000' + (h >>> 0).toString(36)).slice(-7)
}
// 回收站条目里的相对路径必须是「干净的相对路径」：拒绝绝对路径 / ../ / 空段
function isSafeTrashRel(rel) {
  if (typeof rel !== 'string' || !rel) return false
  const s = rel.replace(/\\/g, '/')
  if (!s || s.charAt(0) === '/' || /^[A-Za-z]:/.test(s)) return false
  const parts = s.split('/')
  for (const p of parts) {
    if (!p || p === '.' || p === '..') return false
  }
  return true
}
// rootAbs 下的 rel 解析成绝对路径；越界（../、绝对路径、正好落到根上）返回 ''
function resolveInsideAbs(rootAbs, rel) {
  if (!rootAbs || !isSafeTrashRel(rel)) return ''
  const abs = path.resolve(rootAbs, String(rel).replace(/\\/g, '/'))
  let back = ''
  try { back = path.relative(rootAbs, abs) } catch (_) { return '' }
  if (!back || back === '..' || path.isAbsolute(back) || back.indexOf('..' + path.sep) === 0) return ''
  return abs
}
function readJsonSafe(abs) {
  try { return JSON.parse(nodefs.readFileSync(abs, 'utf8')) } catch (_) { return null }
}
function writeJsonSafe(abs, obj) {
  try { nodefs.mkdirSync(path.dirname(abs), { recursive: true }) } catch (_) {}
  nodefs.writeFileSync(abs, JSON.stringify(obj, null, 2), 'utf8')
}
// 回收站里的批次目录（名字就是删除时间 YYYYMMDD-HHmmss，按名倒序 = 按时间新→旧）
function trashBatchDirsNewestFirst() {
  let names = []
  try { names = nodefs.readdirSync(trashRootAbs(), { withFileTypes: true }) } catch (_) { return [] }
  return names.filter(function (e) {
    return e && typeof e.isDirectory === 'function' && e.isDirectory() && /^\d{8}-\d{6}$/.test(e.name)
  }).map(function (e) { return e.name }).sort().reverse()
}
function readTrashManifest(batchAbs) {
  const j = readJsonSafe(path.join(batchAbs, TRASH_MANIFEST_NAME))
  if (!j || !Array.isArray(j.items)) return null
  return j
}
// 追加/覆盖一条（同一批次同一秒可能有多次删除 → 必须合并，不能覆盖别人的条目）
function appendTrashManifestItem(batchAbs, item) {
  const mp = path.join(batchAbs, TRASH_MANIFEST_NAME)
  let man = { at: item.at, items: [] }
  try {
    const j = JSON.parse(nodefs.readFileSync(mp, 'utf8'))
    if (j && Array.isArray(j.items)) man = j
  } catch (_) { /* 第一次写这个批次 */ }
  if (!man.at) man.at = item.at
  man.items = (man.items || []).filter(function (x) { return !x || x.key !== item.key })
  man.items.push(item)
  writeJsonSafe(mp, man)
  return true
}
function readExternalTombstones() {
  const j = readJsonSafe(path.join(trashRootAbs(), TRASH_EXTERNAL_NAME))
  if (!j || !Array.isArray(j.items)) return []
  return j.items.filter(function (x) { return x && typeof x === 'object' })
}
function writeExternalTombstones(items) {
  writeJsonSafe(path.join(trashRootAbs(), TRASH_EXTERNAL_NAME), { items: items || [] })
}
function appendExternalTombstone(item) {
  const items = readExternalTombstones().filter(function (x) { return x.key !== item.key })
  items.push(item)
  writeExternalTombstones(items)
  return true
}
// 递归列出批次目录里的文件（跳过 manifest / external.json 这类元数据文件）
function walkTrashFiles(dirAbs, baseRel, out) {
  let ents = []
  try { ents = nodefs.readdirSync(dirAbs, { withFileTypes: true }) } catch (_) { return out }
  ents.sort(function (a, b) { return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0) })
  for (const ent of ents) {
    const name = ent.name
    if (name === TRASH_MANIFEST_NAME || name === TRASH_EXTERNAL_NAME) continue
    const abs = path.join(dirAbs, name)
    const rel = baseRel ? (baseRel + '/' + name) : name
    if (ent.isDirectory()) walkTrashFiles(abs, rel, out)
    else if (ent.isFile()) out.push({ abs: abs, rel: rel })
  }
  return out
}
// 回收站列表（外部墓碑 + 内部批次），按删除时间倒序。
// 兼容历史：批次目录没有 manifest（上一版删除留下的）→ 扫目录合成条目。
function listTrashItems() {
  const out = []
  // ① 外部墓碑
  readExternalTombstones().forEach(function (t) {
    if (!t || !t.key) return
    out.push({
      key: String(t.key),
      title: String(t.title || baseName(String(t.absPath || '')) || '外部文件'),
      kind: 'external',
      deletedAt: String(t.at || ''),
      size: (typeof t.size === 'number' && t.size >= 0) ? t.size : 0,
      id: t.id || null,
      absPath: String(t.absPath || ''),
    })
  })
  // ② 内部批次（新 → 旧）
  const root = docsDirAbsPath()
  for (const batch of trashBatchDirsNewestFirst()) {
    const batchAbs = path.join(root, '.trash', batch)
    const man = readTrashManifest(batchAbs)
    if (man && man.items.length) {
      for (const it of man.items) {
        if (!it || !it.key) continue
        let size = (typeof it.size === 'number' && it.size >= 0) ? it.size : 0
        if (!size && isSafeTrashRel(it.fileRel)) {
          const fAbs = resolveInsideAbs(batchAbs, it.fileRel)
          try { if (fAbs) { const st = nodefs.statSync(fAbs); if (st && st.isFile()) size = st.size } } catch (_) {}
        }
        out.push({
          key: String(it.key),
          title: String(it.title || (it.fileRel ? baseName(String(it.fileRel)).replace(/\.(md|markdown)$/i, '') : '')),
          kind: 'internal',
          deletedAt: String(it.at || man.at || trashStampToIso(batch)),
          size: size,
          id: it.id || null,
        })
      }
      continue
    }
    // 历史批次：没有 manifest（或 manifest 是空壳）→ 扫目录里的文件
    const legacyIso = trashStampToIso(batch)
    for (const f of walkTrashFiles(batchAbs, '', [])) {
      let size = 0
      try { const st = nodefs.statSync(f.abs); if (st && st.isFile()) size = st.size } catch (_) {}
      out.push({
        key: trashLegacyKey(batch, f.rel),
        title: baseName(f.rel).replace(/\.(md|markdown)$/i, '') || f.rel,
        kind: 'internal',
        deletedAt: legacyIso,
        size: size,
        id: null,
      })
    }
  }
  out.sort(function (a, b) { return (Date.parse(b.deletedAt) || 0) - (Date.parse(a.deletedAt) || 0) })
  return out
}
// 按 key 找回条目：外部墓碑 → 内部 manifest → 历史批次（确定性 key）
function findTrashEntry(rawKey) {
  const key = String(rawKey == null ? '' : rawKey).trim()
  if (!key) return { error: { code: 400, error: '缺少回收站条目 key' } }
  const tomb = readExternalTombstones()
  const ti = tomb.findIndex(function (x) { return x && x.key === key })
  if (ti >= 0) return { kind: 'external', item: tomb[ti] }
  const root = docsDirAbsPath()
  const batches = trashBatchDirsNewestFirst()
  for (const batch of batches) {
    const batchAbs = path.join(root, '.trash', batch)
    const man = readTrashManifest(batchAbs)
    if (!man) continue
    const idx = man.items.findIndex(function (x) { return x && x.key === key })
    if (idx >= 0) return { kind: 'internal', batch: batch, batchAbs: batchAbs, item: man.items[idx], legacy: false }
  }
  for (const batch of batches) {
    const batchAbs = path.join(root, '.trash', batch)
    for (const f of walkTrashFiles(batchAbs, '', [])) {
      if (trashLegacyKey(batch, f.rel) !== key) continue
      return {
        kind: 'internal', batch: batch, batchAbs: batchAbs, legacy: true,
        fileRel: f.rel, abs: f.abs,
        title: baseName(f.rel).replace(/\.(md|markdown)$/i, '') || f.rel,
        deletedAt: trashStampToIso(batch), size: 0,
      }
    }
  }
  return { error: { code: 404, error: '回收站里没有这条记录（可能已被恢复或清空）' } }
}
function removeTrashManifestItem(batchAbs, key) {
  const mp = path.join(batchAbs, TRASH_MANIFEST_NAME)
  const man = readTrashManifest(batchAbs)
  if (!man) return false
  const keep = man.items.filter(function (x) { return !x || x.key !== key })
  if (keep.length === man.items.length) return false
  if (!keep.length) {
    try { nodefs.unlinkSync(mp) } catch (_) {}
  } else writeJsonSafe(mp, { at: man.at, items: keep })
  return true
}
function removeExternalTombstone(key) {
  const list = readExternalTombstones()
  const keep = list.filter(function (x) { return x && x.key !== key })
  if (keep.length === list.length) return false
  writeExternalTombstones(keep)
  return true
}
// 条目清空后把空批次目录收掉（.trash 本身保留）
function cleanupEmptyTrashBatch(batchAbs) {
  try {
    if (!nodefs.readdirSync(batchAbs).length) nodefs.rmdirSync(batchAbs)
  } catch (_) {}
}
// 同名冲突 → xxx-恢复1.md / xxx-恢复2.md …（绝不覆盖已存在的文件）
function uniqueRestoreAbs(destAbs) {
  if (!nodefs.existsSync(destAbs)) return destAbs
  const dir = path.dirname(destAbs)
  const ext = path.extname(destAbs)
  const stem = path.basename(destAbs, ext)
  for (let n = 1; n <= 999; n++) {
    const cand = path.join(dir, stem + '-恢复' + n + ext)
    if (!nodefs.existsSync(cand)) return cand
  }
  return path.join(dir, stem + '-恢复-' + Date.now() + ext)
}
// 恢复 = 重新登记成画布：**沿用原 id**；原 id 已被占用 → 用路径哈希 id（仍被占则新 id）
// ⚠️ 这里只登记画布；「放回原会话组」由调用方在登记后调 reattachToSessions 完成
//    （2026-11-30：恢复后要回到删除前所属的会话组，不再一律掉进「未归属」）。
function registerRestoredCanvas(preferId, title, content, absPath) {
  const fp = String(absPath).replace(/\\/g, '/')
  // 同一文件已经登记过（比如回收站还开着时有人又 import 了它）→ 直接复用那条记录。
  // 绝不能再造第二条指向同一 filePath 的记录：两条各持一份内存内容，旧的那条
  // 一旦保存就会把文件覆盖回旧内容（2026-09-13 实测过的重复画布事故）。
  const fileKey = canvasFileKey(fp)
  let same = null
  canvases.forEach(function (c) {
    if (same || !c || !c.filePath) return
    if (canvasFileKey(c.filePath) === fileKey) same = c
  })
  if (same) return same.id
  let id = ''
  const pid = String(preferId || '').trim()
  if (pid && pid !== 'scratch' && !canvases.has(pid)) id = pid
  if (!id) {
    const fid = fileCanvasIdFor(fp)
    if (!canvases.has(fid.id)) id = fid.id
  }
  if (!id) id = 'cv-' + Date.now().toString(36) + '-' + (++idSeq)
  const t = String(title || baseName(absPath).replace(/\.(md|markdown)$/i, '') || '未命名')
  canvases.set(id, {
    id: id, title: t, type: 'document', content: String(content == null ? '' : content),
    version: 1, filePath: fp, history: [], redoStack: [], dirty: false, updatedAt: Date.now(),
  })
  return id
}
// 从回收站恢复一条。版本失序/并发只在宿主内部发生，所以这里直接同步改盘后再落 meta。
async function restoreTrashItem(rawKey) {
  const key = String(rawKey == null ? '' : rawKey).trim()
  const hit = findTrashEntry(key)
  if (hit.error) return { ok: false, code: hit.error.code, error: hit.error.error }
  if (hit.kind === 'external') {
    // 外部文件：原文件必须还在（不在就明确告诉用户，不能假装恢复成功）
    const absRaw = String(hit.item.absPath || '')
    let abs = ''
    try { abs = path.resolve(absRaw) } catch (_) { abs = '' }
    if (!abs || !nodefs.existsSync(abs)) return { ok: false, code: 404, error: '原文件已不在了，无法恢复' }
    let st = null
    try { st = nodefs.statSync(abs) } catch (_) {}
    if (!st || !st.isFile()) return { ok: false, code: 404, error: '原文件已不在了，无法恢复' }
    let content = ''
    try { content = nodefs.readFileSync(abs, 'utf8') } catch (e) {
      return { ok: false, code: 400, error: '原文件读不出来：' + ((e && e.message) || e) }
    }
    const title = String(hit.item.title || baseName(abs).replace(/\.(md|markdown)$/i, '') || '未命名')
    const id = registerRestoredCanvas(hit.item.id, title, content, abs)
    removeExternalTombstone(key)
    // ★ 2026-11-30：把 id 插回删除时记下的会话组最前面（历史墓碑没有 sess → 保持未归属）
    const sessRestored = reattachToSessions(hit.item.sess, id) > 0
    try { await persistMeta() } catch (e) { console.error('[collab-canvas] 恢复后写 meta 失败:', e && e.message) }
    console.log('[collab-canvas] 已从回收站恢复（外部）:', abs, '（' + title + '）'
      + (sessRestored ? '' : ' ｜ 未找回原分组'))
    return {
      ok: true, id: id, title: title, path: String(abs).replace(/\\/g, '/'),
      kind: 'external', sessRestored: sessRestored,
    }
  }
  // 内部文件：先校验路径（manifest 可能被手改，绝不能让 ../ 越过 .trash），再搬回去
  const item = hit.item || {}
  const fileRel = hit.legacy ? hit.fileRel : item.fileRel
  if (!isSafeTrashRel(fileRel)) return { ok: false, code: 400, error: '回收站记录路径非法（拒绝越界访问）' }
  const srcAbs = resolveInsideAbs(hit.batchAbs, fileRel)
  if (!srcAbs) return { ok: false, code: 400, error: '回收站记录路径非法（拒绝越界访问）' }
  if (!nodefs.existsSync(srcAbs)) return { ok: false, code: 404, error: '回收站里的文件不在了（可能已被永久删除）' }
  const root = docsDirAbsPath()
  let origRel = String(hit.legacy ? hit.fileRel : (item.originalRel || fileRel)).replace(/\\/g, '/')
  if (!isSafeTrashRel(origRel)) return { ok: false, code: 400, error: '原路径非法，拒绝恢复' }
  if (origRel.split('/')[0].toLowerCase() === '.trash') return { ok: false, code: 400, error: '原路径非法（不能恢复到回收站里）' }
  const destAbs0 = resolveInsideAbs(root, origRel)
  if (!destAbs0) return { ok: false, code: 400, error: '原路径非法，拒绝恢复' }
  const destAbs = uniqueRestoreAbs(destAbs0)
  try { nodefs.mkdirSync(path.dirname(destAbs), { recursive: true }) } catch (_) {}
  try {
    nodefs.renameSync(srcAbs, destAbs)
  } catch (e) {
    if (!e || e.code !== 'EXDEV') return { ok: false, code: 500, error: '恢复失败：' + ((e && e.message) || e) }
    nodefs.copyFileSync(srcAbs, destAbs)
    nodefs.unlinkSync(srcAbs)
  }
  let content = ''
  try { content = nodefs.readFileSync(destAbs, 'utf8') } catch (_) {}
  const baseTitle = baseName(fileRel).replace(/\.(md|markdown)$/i, '')
  const title = String(hit.legacy ? (baseTitle || '未命名') : (item.title || baseTitle || '未命名'))
  const id = registerRestoredCanvas(hit.legacy ? null : item.id, title, content, destAbs)
  if (!hit.legacy) removeTrashManifestItem(hit.batchAbs, key)
  cleanupEmptyTrashBatch(hit.batchAbs)
  // ★ 2026-11-30：把 id 插回删除时记下的会话组最前面。
  //   历史条目（没有 sess）→ 不猜归属，保持未归属，返回 sessRestored:false 让客户端提示
  const sessRestored = hit.legacy ? false : (reattachToSessions(item.sess, id) > 0)
  try { await persistMeta() } catch (e) { console.error('[collab-canvas] 恢复后写 meta 失败:', e && e.message) }
  console.log('[collab-canvas] 已从回收站恢复:', destAbs, '（' + title + '）'
    + (sessRestored ? '' : ' ｜ 未找回原分组'))
  return {
    ok: true, id: id, title: title, path: String(destAbs).replace(/\\/g, '/'),
    kind: 'internal', sessRestored: sessRestored,
  }
}
// 永久删除：内部文件才真删；外部条目**只删墓碑**，原文件绝不碰。
// 路径穿越的条目直接拒（400），不碰 .trash 之外的任何文件。
function purgeTrashItem(rawKey) {
  const key = String(rawKey == null ? '' : rawKey).trim()
  const hit = findTrashEntry(key)
  if (hit.error) return { ok: false, code: hit.error.code, error: hit.error.error }
  if (hit.kind === 'external') {
    const title = String((hit.item && hit.item.title) || '')
    removeExternalTombstone(key)
    console.log('[collab-canvas] 已永久删除回收站记录（外部墓碑，原文件未动）:', title)
    return { ok: true, key: key, kind: 'external', deletedFile: false }
  }
  const fileRel = hit.legacy ? hit.fileRel : (hit.item && hit.item.fileRel)
  if (!isSafeTrashRel(fileRel)) return { ok: false, code: 400, error: '回收站记录路径非法（拒绝越界删除）' }
  const abs = hit.legacy ? hit.abs : resolveInsideAbs(hit.batchAbs, fileRel)
  if (!abs) return { ok: false, code: 400, error: '回收站记录路径非法（拒绝越界删除）' }
  let deletedFile = false
  try {
    if (nodefs.existsSync(abs)) { nodefs.unlinkSync(abs); deletedFile = true }
  } catch (e) {
    return { ok: false, code: 500, error: '永久删除失败：' + ((e && e.message) || e) }
  }
  if (!hit.legacy) removeTrashManifestItem(hit.batchAbs, key)
  cleanupEmptyTrashBatch(hit.batchAbs)
  console.log('[collab-canvas] 已永久删除回收站文件:', abs, '（deletedFile=' + deletedFile + '）')
  return { ok: true, key: key, kind: 'internal', deletedFile: deletedFile }
}
// 清空回收站：所有批次里的文件全删 + 墓碑清空。confirm 必须是布尔 true（防误点）。
function emptyTrash(rawConfirm) {
  if (rawConfirm !== true) return { ok: false, code: 400, error: '清空回收站需要 confirm:true' }
  const items = listTrashItems()
  const root = docsDirAbsPath()
  for (const batch of trashBatchDirsNewestFirst()) {
    const batchAbs = path.join(root, '.trash', batch)
    for (const f of walkTrashFiles(batchAbs, '', [])) {
      try { nodefs.unlinkSync(f.abs) } catch (_) { /* 单个删不掉也继续，尽量清干净 */ }
    }
    try { nodefs.rmSync(batchAbs, { recursive: true, force: true }) } catch (_) {}
  }
  if (readExternalTombstones().length) writeExternalTombstones([])
  console.log('[collab-canvas] 已清空回收站：', items.length, '条')
  return { ok: true, removed: items.length }
}

async function setRootDoc(newRoot) {
  const oldBase = docsDirBase()
  setRoot(newRoot)
  let migrated = 0
  for (const c of Array.from(canvases.values())) {
    if (c.filePath && oldBase && c.filePath.indexOf(oldBase) === 0) {
      try {
        const np = joinPath(joinPath(newRoot, 'canvas-docs'), baseName(c.filePath))
        await writeFile(np, c.content)
        c.filePath = np
        migrated++
      } catch (e) { console.error('[collab-canvas] migrate fail:', c.title, e && e.message) }
    }
  }
  await persistMeta()
  return { root: docsDirBase(), migrated: migrated }
}
