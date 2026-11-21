  // ── UI 话布 · 保存版本指纹 rev（控制端与服务端必须同算法）──────────────
  //   rev = "<字符数>-<djb2 哈希 8 位十六进制>"，例："12043-3fa9c1b2"
  //   · 字符数取 JS 字符串 .length（UTF-16 码元数）—— Node 与浏览器**同口径**；
  //     ⚠️ 不要用 Buffer.byteLength/utf8 字节数：两端对非 BMP 字符的算法不同 ✗
  //   · 哈希逐码元混入（h = h*33 + charCodeAt(i)，按 int32 截断），不碰编码 →
  //     同一份文本在两端算出的 rev 必然相同
  //   · 客户端首屏没 rev 时：直接用 /api/canvas/ui/docs 返回的 rev（推荐），
  //     或按上面两行自己算；之后一律把服务端返回的 rev 原样回传 ✓
  function uiSaveRev(md) {
    const s = String(md == null ? '' : md)
    let h = 5381
    for (let i = 0; i < s.length; i++) h = (((h << 5) + h + s.charCodeAt(i)) | 0)
    return s.length + '-' + ('0000000' + (h >>> 0).toString(16)).slice(-8)
  }
  // 原子写：同目录 tmp → fsync → rename（rename 替换是原子的，读者看不到半截文件）
  //   失败一定清掉 tmp —— 否则 canvas-docs 里会攒 .tmp-* 垃圾（还会被登记表索引到）
  function uiSaveWriteAtomic(full, text) {
    const tmp = path.join(path.dirname(full),
      path.basename(full) + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 8))
    let fd = null
    try {
      fd = nodefs.openSync(tmp, 'w')
      nodefs.writeFileSync(fd, text, 'utf8')
      // 先 fsync 再改名：否则掉电后可能留下"名字已换、内容没落盘"的文件
      try { nodefs.fsyncSync(fd) } catch (e) { console.error('[collab-canvas] ui-save fsync 失败（继续）:', e && e.message) }
      nodefs.closeSync(fd)
      fd = null
      nodefs.renameSync(tmp, full)
    } catch (e) {
      if (fd !== null) { try { nodefs.closeSync(fd) } catch (_) {} }
      try { if (nodefs.existsSync(tmp)) nodefs.unlinkSync(tmp) } catch (_) {}
      throw e
    }
  }
  // 覆盖前备份：<画布目录>/.ui-save-backup/<name>.<YYYYMMDDTHHmmssSSS>.bak，只留最近 5 份
  //   失败**不影响保存**（少一层后悔药 ≠ 不能存），只留一行日志
  const UI_BACKUP_DIR = '.ui-save-backup'
  const UI_BACKUP_KEEP = 5
  function uiSaveBackup(full, oldText) {
    try {
      const dir = path.join(path.dirname(full), UI_BACKUP_DIR)
      nodefs.mkdirSync(dir, { recursive: true })
      const base = path.basename(full)
      const pad = function (n, w) { return String(n).padStart(w || 2, '0') }
      const d = new Date()
      const stamp = '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate())
        + 'T' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + pad(d.getMilliseconds(), 3)
      let file = path.join(dir, base + '.' + stamp + '.bak')
      // 同一毫秒内连存两次：加序号，别让后一份把前一份盖掉（会少一层后悔药）
      for (let n = 1; nodefs.existsSync(file) && n < 100; n++) file = path.join(dir, base + '.' + stamp + '-' + n + '.bak')
      nodefs.writeFileSync(file, oldText, 'utf8')
      // 清理：文件名里时间戳定宽 → 字典序就是时间序，从最旧开始删
      //   匹配串要连 base 一起转义再匹配 ✗ 否则「a.md」的清理会把「a.md.md.*.bak」也算进来
      const re = new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.\\d{8}T\\d{9}(-\\d+)?\\.bak$')
      let baks = []
      try { baks = nodefs.readdirSync(dir).filter(function (f) { return re.test(f) }).sort() } catch (_) {}
      for (let i = 0; i < baks.length - UI_BACKUP_KEEP; i++) {
        try { nodefs.unlinkSync(path.join(dir, baks[i])) } catch (_) {}
      }
    } catch (e) {
      console.error('[collab-canvas] ui-save 备份失败（不影响保存）:', e && e.message)
    }
  }
