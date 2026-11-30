    // ══════════════════════════════════════════════════════════════════
    //  功能 · 话布文档（src/client/features/doc-canvas.js）
    //
    //  职责：markdown ↔ HTML 转换、草稿、选区编辑区、按会话分组的清单、文档视图。
    //  自注册：ccvRegisterFeature({ id: 'docs', view: CcvDocsView, card, prefetch })
    //  壳通过 ccvViewOf('docs') 查表挂载，完全不认识这里的任何符号。
    //
    //  hook 迁移（docs/CLIENT-SPLIT-PLAN.md 第 5 节）：
    //    原来数据层的 4 个 hook 里，2 个（sessionId / prefetch）上移到壳，
    //    剩下 2 个随 CcvDocsView 走（自身 state + 按 rev 拉清单）。
    //    open（分组展开态）提到模块级 ccvDocOpenState —— 视图会卸载，状态不能跟着丢。
    //
    //  ⚠️ 本文件是**零件**：没有模块包装、不许 require 别的功能；被拼进唯一那个闭包。
    // ══════════════════════════════════════════════════════════════════

    // ─── 草稿（未保存内容的本地兜底）—— 唯一实现在这里 ───
    var CCV_DRAFT_KEY = "ccv-draft-cache";    // { [canvasId]: { content, at, base } }

    var ccvLiveVer = 0;                       // 本机已知的服务端版本号（组件内 versionRef 的镜像）
    function ccvDrafts() {
      try { var o = JSON.parse(localStorage.getItem(CCV_DRAFT_KEY) || "{}"); return o && typeof o === "object" ? o : {}; } catch (_) { return {}; }
    }
    function draftGet(id) {
      if (!id) return null;
      var d = ccvDrafts()[id];
      return d && typeof d.content === "string" ? d : null;
    }
    // 大文档（画布内嵌图片时动辄几百 KB）不进 localStorage：写配额报错比丢草稿更烦人。
    var CCV_DRAFT_MAX = 400 * 1024;
    // base = 这份草稿是基于服务端哪一版写出来的。**必须记**：
    // loadCanvas 恢复草稿后会补写回服务端，若拿服务端的「当前版本」当 knownVer，
    // 一份基于旧版本的草稿就会被当成合法写入、直接覆盖新内容 ——
    // 话布优化文档两次被整段抹掉都是这个路径干的。
    function draftSet(id, content, base) {
      if (!id || typeof content !== "string") return;
      if (content.length > CCV_DRAFT_MAX) return;
      var b = (typeof base === "number") ? base : (typeof ccvLiveVer === "number" ? ccvLiveVer : null);
      // notified 每次写新草稿都归零：新内容可能又是一份会过期的草稿，该提示还得提示
      try { var all = ccvDrafts(); all[id] = { content: content, at: Date.now(), base: b, notified: false }; localStorage.setItem(CCV_DRAFT_KEY, JSON.stringify(all)); } catch (_) {}
    }
    function draftDrop(id) {
      if (!id) return;
      try { var all = ccvDrafts(); if (all[id]) { delete all[id]; localStorage.setItem(CCV_DRAFT_KEY, JSON.stringify(all)); } } catch (_) {}
    }
    // 只有「存盘成功的那一版」才清草稿：如果这期间用户又敲了新内容，草稿得更新，不能清。
    function draftDropIf(id, md) {
      var d = draftGet(id);
      if (d && d.content === md) draftDrop(id);
    }

    // 窄屏（手机/平板竖屏）：分栏拖拽没法用，话布一律全屏铺满。
    // 阈值 768 是常见断点；同时认 coarse pointer（触屏）兜底。
      // ── 建「选区编辑区」（规格：canvas-docs/话布选区编辑区方案.md）──────────
      // 点「问AI」时，除了照旧插一条引用，还把这一笔选区交给 host：
      // 开一个临时画布（编辑区），AI 改它、**从不碰主文档**；这一轮结束时自动拼回去。
      //
      // 🔴 **两个入口必须共用这一份**（面板的划词栏 / 查看器的划词按钮）——
      //    2026-10-11 主人报"我每次都是打开的老话布"：那时只有查看器接了建区 ✗，
      //    从面板点「问AI」压根不建区 → 注入没有、拼接也不会发生 ✗。
      //    两条入口做的是同一件事，写两遍必然走偏（今晚 CSS 那次就是教训）。
      //    所以这份是**唯一实现**，并挂在 __ccvKit 上给查看器用（见 lib/viewer-md.js）。
      function ccvCreateScratch(rec) {
        try {
          if (!rec || !rec.code) return;
          var path = "";
          try {
            // rec.doc.mention 是主模块按官方引号规则算好的 @"绝对路径"
            path = String((rec.doc && rec.doc.mention) || "").replace(/^@"?/, "").replace(/"$/, "");
          } catch (_) {}
          fetch("/api/canvas/scratch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              pinCode: rec.code,
              docId: (rec.doc && rec.doc.id) || "",
              docPath: path,
              quote: rec.selected || "",
              ordinal: rec.ordinal || 0,
              dupCount: rec.dupCount || 0,
            }),
          }).then(function (r) { return r.json(); })
            .then(function (d) { ccvLog("编辑区：" + JSON.stringify(d)); })
            .catch(function (e) { ccvLog("编辑区建立失败：" + (e && e.message)); });
        } catch (e) { ccvLog("编辑区建立异常：" + (e && e.message)); }
      }

    var NARROW_MAX = 768;

    // ─── Markdown ↔ HTML 转换（纯函数）────────────────────
    // 2026-09-12 从 CanvasPanel 里搬到这里。理由：这两个只依赖传进来的 DOM / 字符串，
    // 不碰任何组件状态，却被写在组件内部 —— 组件每渲染一次就重新创建一遍它们，
    // 而组件在打字时每次输入都会重渲染。搬出来同时让巨型组件少了 413 行。
    // 搬动有等价性测试守着（工作区 _md_test.js：改前改后 22 个用例的产物逐字节一致）。
    // ⚠️ 别再搬回组件里 —— 它们和组件状态无关，放回去只会重新引入上面的浪费。
    function htmlToMd(root) {
      var fnDefs = [];
      // 对齐：execCommand('justifyCenter'/'justifyRight') 会在块元素上留 align 属性
      // 或 text-align 内联样式。markdown 没有对齐语法，存成 ::: center/right 围栏，
      // 渲染端 renderBlocks 负责转回 <div style="text-align:...">
      function blockAlign(el) {
        if (!el || !el.getAttribute) return "";
        var a = (el.getAttribute("align") || "").toLowerCase();
        if (a === "center" || a === "right") return a;
        var m = (el.getAttribute("style") || "").match(/text-align\s*:\s*(center|right)/i);
        if (m) return m[1].toLowerCase();
        try { var ta = el.style && el.style.textAlign; if (ta === "center" || ta === "right") return ta; } catch (_) {}
        return "";
      }
      function withAlign(al, md) {
        if (!al) return md;
        return "::: " + al + "\n" + md.replace(/\n*$/, "\n") + ":::\n";
      }
      function withFence(kind, md) {
        return "::: " + kind + "\n" + md.replace(/\n*$/, "\n") + ":::\n";
      }
      // 编辑器里 <img>/<a> 的 src/href 是 host 读文件接口地址（插入时就要能显示）；
      // 存盘换回 attachments/ 相对路径，md 文件保持可携带、跟着画布文件夹走
      function assetMdPath(u) {
        var m = String(u).match(/^\/api\/canvas\/file\?name=([^&]+)$/);
        if (m) {
          try {
            var d = decodeURIComponent(m[1]);
            if (d.indexOf("attachments/") === 0) return d;
          } catch (_) {}
        }
        return u;
      }
      function w(n) {
        if (n.nodeType === 3) return n.nodeValue.replace(/\u00a0/g, " ");
        if (n.nodeType !== 1) return "";
        // ⚠️ 脚注区域必须在 switch 之前拦截：.footnotes 是 <div>，
        // 走 case "div" 会把它当普通正文输出，脚注定义就退化成
        // "脚注 1 的内容 [↩](#fnref-1)" 这种半 markdown 的残渣。
        if (n.classList && n.classList.contains('footnotes')) {
          var lis = n.querySelectorAll('li');
          for (var li2 = 0; li2 < lis.length; li2++) {
            var liId = lis[li2].getAttribute('id') || '';
            var liLabel = liId.indexOf('fn-') === 0 ? liId.slice(3) : '';
            if (!liLabel) continue;
            // 逐子节点序列化，跳过返回链接 ↩（href="#fnref-*"），保留其余行内格式
            var parts = [];
            var kids = lis[li2].childNodes || [];
            for (var ki = 0; ki < kids.length; ki++) {
              var kid = kids[ki];
              if (kid.nodeType === 1) {
                var kh = (kid.getAttribute && kid.getAttribute('href')) || '';
                if (kh.indexOf('#fnref-') === 0) continue;
              }
              parts.push(w(kid));
            }
            var liContent = parts.join('').replace(/\s*↩\s*$/, '').trim();
            fnDefs.push('[^' + liLabel + ']: ' + liContent);
          }
          return '';
        }
        var t = n.tagName ? n.tagName.toLowerCase() : "";
        if (t === "br") return "\n";
        var inner = Array.prototype.map.call(n.childNodes || [], w).join("");
        switch (t) {
          case "div": case "p": {
            // 高亮块：mdToHtml 渲染 ::: highlight 时打的 class，序列化回围栏
            if (t === "div" && n.classList && n.classList.contains("ccv-hl")) {
              return withFence("highlight", inner);
            }
            return withAlign(blockAlign(n), inner + "\n");
          }
          case "h1": return withAlign(blockAlign(n), "# " + inner + "\n");
          case "h2": return withAlign(blockAlign(n), "## " + inner + "\n");
          case "h3": return withAlign(blockAlign(n), "### " + inner + "\n");
          case "h4": return withAlign(blockAlign(n), "#### " + inner + "\n");
          case "h5": return withAlign(blockAlign(n), "##### " + inner + "\n");
          case "h6": return withAlign(blockAlign(n), "###### " + inner + "\n");
          case "img": {
            var iSrc = n.getAttribute && n.getAttribute("src") || "";
            var iAlt = n.getAttribute && n.getAttribute("alt") || "";
            return iSrc ? "![" + iAlt + "](" + assetMdPath(iSrc) + ")" : "";
          }
          case "ul": case "ol": return renderListMd(n, "");
          case "li": {
            var pN = n.parentNode;
            var pOrdered = pN && pN.tagName && pN.tagName.toLowerCase() === "ol";
            return serializeLi(n, pOrdered ? "1. " : "- ", "", pOrdered ? "   " : "  ");
          }
          case "strong": case "b": return inner ? "**" + inner + "**" : "";
          case "em": case "i": return inner ? "*" + inner + "*" : "";
          // markdown 没有下划线语法，用 ++文字++ 扩展标记存（渲染端 im 负责转回 <u>）。
          // 之前直接存 <u> 原始标签，mdToHtml 的 esc 会把它转义成字面文字，重开画布就露馅
          case "u": case "ins": return inner ? "++" + inner + "++" : "";
          // 高亮：==文字== ↔ <mark>
          case "mark": return inner ? "==" + inner + "==" : "";
          case "strike": case "s": case "del": return inner ? "~~" + inner + "~~" : "";
          case "code": return "`" + inner + "`";
          case "pre": {
            // 语言标记从 mdToHtml 打在 <pre data-lang> 上取回；没有就是裸围栏
            var pLang = (n.getAttribute && n.getAttribute("data-lang")) || "";
            return "\n```" + pLang + "\n" + (n.textContent || "") + "\n```\n";
          }
          case "blockquote": return inner.trim() ? inner.trim().split("\n").map(l => "> " + l).join("\n") + "\n" : "";
          case "table": {
            // <table> 必须显式序列化成 markdown 表格；走 default 会把单元格文本
            // 压成一坨（含 ` 的 code 单元格混在一起），重新打开就没格式了
            var tblTrs = n.querySelectorAll ? n.querySelectorAll("tr") : [];
            if (!tblTrs.length) return "";
            var tblRows = [], tblW = 0;
            for (var trI = 0; trI < tblTrs.length; trI++) {
              var tds = tblTrs[trI].querySelectorAll("th,td");
              if (!tds.length) continue;
              var rowArr = [];
              for (var tdI = 0; tdI < tds.length; tdI++) {
                var cellMd = Array.prototype.map.call(tds[tdI].childNodes || [], w).join("");
                cellMd = cellMd.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|").trim();
                rowArr.push(cellMd);
              }
              if (rowArr.length > tblW) tblW = rowArr.length;
              tblRows.push(rowArr);
            }
            if (!tblRows.length) return "";
            var tblOut = [];
            for (var trJ = 0; trJ < tblRows.length; trJ++) {
              while (tblRows[trJ].length < tblW) tblRows[trJ].push("");
              tblOut.push("| " + tblRows[trJ].join(" | ") + " |");
              if (trJ === 0) {
                var sepArr = [];
                for (var scI = 0; scI < tblW; scI++) {
                  // 对齐（2026-10-15 加）：从**第一行**对应单元格的 inline text-align 读 ✓
                  //   （单元格里的块级元素也可能带 text-align —— execCommand('justifyCenter')
                  //     就是写在那上面的 ✗ 所以两处都看 ✓）
                  //   左 / 默认 → 写裸 --- ✓（左是 markdown 的默认 ✓ 文件更干净 ✓）
                  var al = "";
                  try {
                    var c0 = tblTrs[0].querySelectorAll("th,td")[scI];
                    var stA = (c0 && c0.getAttribute("style")) || "";
                    var amA = stA.match(/text-align:\s*(left|center|right)/);
                    if (!amA && c0 && c0.firstElementChild) {
                      var stB = c0.firstElementChild.getAttribute("style") || "";
                      var amB = stB.match(/text-align:\s*(left|center|right)/);
                      if (amB) amA = amB;
                    }
                    if (amA) al = amA[1];
                  } catch (_) {}
                  sepArr.push(al === "center" ? ":---:" : (al === "right" ? "---:" : "---"));
                }
                tblOut.push("| " + sepArr.join(" | ") + " |");
              }
            }
            var tblMd = "\n" + tblOut.join("\n") + "\n";
            // ── 列宽（2026-10-15 加）──────────────────────────────────
            // 拖动列边界之后 DOM 里会有 <colgroup><col style="width:40%"> ✓
            // 把它序列化成紧随表格的一行注释：<!-- ccv-table: 40,60 -->
            // mdToHtml 读它并把 <colgroup> 放回去 ✓（往返保真 ✓）
            // 全是 auto（没有 colgroup / 宽度都是 auto）就不写注释 ✓ 保持文件干净 ✓
            try {
              var colEls = n.querySelectorAll ? n.querySelectorAll("colgroup col") : [];
              var colWs = [];
              for (var ci2 = 0; ci2 < colEls.length; ci2++) {
                var st2 = colEls[ci2].getAttribute("style") || "";
                var mw = st2.match(/width:\s*([\d.]+)%/);
                colWs.push(mw ? Math.round(parseFloat(mw[1])) : 0);
              }
              var hasW = false;
              for (var wi = 0; wi < colWs.length; wi++) { if (colWs[wi] > 0) { hasW = true; break; } }
              if (hasW) tblMd += "<!-- ccv-table: " + colWs.join(",") + " -->\n";
            } catch (_) {}
            // ── 行高（2026-10-15 加）──────────────────────────────────
            // 拖过行边界之后 <tr> 上会有 style="height:32px" ✓
            // 序列化成另一行注释：<!-- ccv-table-h: 32,auto -->
            // auto = 没拖过（由内容撑开 ✓）→ 一个都没拖过就不写注释 ✓ 保持文件干净 ✓
            try {
              var trEls = n.querySelectorAll ? n.querySelectorAll("tr") : [];
              var rowHs = [];
              var hasH = false;
              for (var ri2 = 0; ri2 < trEls.length; ri2++) {
                var st3 = trEls[ri2].getAttribute("style") || "";
                var mh = st3.match(/height:\s*(\d+(?:\.\d+)?)px/);
                var hv = mh ? Math.round(parseFloat(mh[1])) : 0;
                if (hv > 0) hasH = true;
                rowHs.push(hv > 0 ? hv : "auto");
              }
              if (hasH) tblMd += "<!-- ccv-table-h: " + rowHs.join(",") + " -->\n";
            } catch (_) {}
            return tblMd;
          }
          case "a":
            var href = n.getAttribute && n.getAttribute("href") || "";
            // 脚注引用链接：<a href="#fn-label">...</a> → [^label]
            if (href.indexOf("#fn-") === 0) {
              return "[^" + href.replace("#fn-", "") + "]";
            }
            return "[" + inner + "](" + assetMdPath(href) + ")";
          case "hr": return "\n---\n";
          case "sup":
            // 脚注引用：<sup><a href="#fn-label">[label]</a></sup>
            var aTag = n.querySelector ? n.querySelector('a[href^="#fn-"]') : null;
            if (!aTag) {
              // 兼容：遍历子节点找 a
              var children = Array.prototype.slice.call(n.childNodes);
              for (var ci = 0; ci < children.length; ci++) {
                if (children[ci].nodeType === 1 && children[ci].tagName.toLowerCase() === 'a') {
                  var h = children[ci].getAttribute('href') || '';
                  if (h.indexOf('#fn-') === 0) { aTag = children[ci]; break; }
                }
              }
            }
            if (aTag) {
              var href2 = aTag.getAttribute('href') || '';
              var label = href2.replace('#fn-', '');
              return '[^' + label + ']';
            }
            return inner;
          default:
            // 脚注引用 span：<span id="fnref-label">...</span> → [^label]
            if (n.id && n.id.indexOf("fnref-") === 0) {
              return "[^" + n.id.replace("fnref-", "") + "]";
            }
            return inner;
        }
      }
      // 列表递归序列化：把 <ul>/<ol>（含嵌套子列表、任务列表复选框）还原成带缩进的 Markdown
      function renderListMd(node, pad) {
        var isOl = node.tagName.toLowerCase() === "ol";
        var unit = isOl ? "   " : "  ";
        var childPad = pad + unit;
        var liOut = [];
        var liNum = 0;
        var kids = node.childNodes || [];
        for (var x = 0; x < kids.length; x++) {
          var el = kids[x];
          if (!el || el.nodeType !== 1) continue;
          var lt = el.tagName.toLowerCase();
          if (lt === "ul" || lt === "ol") {
            // 子列表作为兄弟节点（contentEditable 偶尔这样存）→ 整体缩进并入上一级
            var sub = renderListMd(el, childPad).replace(/^\n+/, "").replace(/\n+$/, "");
            if (sub) liOut.push(sub);
            continue;
          }
          if (lt !== "li") continue;
          liNum++;
          var marker = isOl ? (liNum + ". ") : "- ";
          liOut.push(serializeLi(el, marker, pad, childPad));
        }
        if (!liOut.length) return "";
        return "\n" + liOut.join("\n") + "\n";
      }
      function serializeLi(liEl, marker, pad, childPad) {
        // 任务列表：<li> 内含 <input type="checkbox"> → 还原成 - [ ] / - [x]
        var cb = liEl.querySelector ? liEl.querySelector('input[type="checkbox"],input[type=checkbox]') : null;
        var isTask = !!cb;
        var checked = isTask && (cb.hasAttribute("checked") || cb.checked);
        var parts = [];
        var kids = liEl.childNodes || [];
        for (var k = 0; k < kids.length; k++) {
          var kid = kids[k];
          if (kid.nodeType === 1) {
            var kn = kid.tagName.toLowerCase();
            if (kn === "input") continue; // 跳过复选框本身
            if (kn === "ul" || kn === "ol") {
              parts.push("\n" + renderListMd(kid, childPad).replace(/^\n+/, "").replace(/\n+$/, ""));
              continue;
            }
          }
          parts.push(w(kid));
        }
        var inner = parts.join("").replace(/^\n+/, "").replace(/\n+$/, "");
        // 任务列表：mdToHtml 渲染成 `<input …> 内容`，跳过 input 后那个前导空格
        // 会留在文本节点里，拼出来就是 "- [ ]  内容"（两个空格）。这里吃掉它。
        if (isTask) inner = inner.replace(/^[ \t]+/, "");
        var lns = inner.split("\n");
        var out = pad + (isTask ? ("- [" + (checked ? "x" : " ") + "] ") : marker) + lns[0];
        for (var j = 1; j < lns.length; j++) {
          var ln = lns[j];
          // ⚠️ 嵌套列表已经由 renderListMd(kid, childPad) 按 childPad 缩进过了，
          //    这里再加一次 pad 会变成双倍缩进（三级列表 4 空格漂成 6 空格）。
          //    判据：已带前导空白 = 自己管好了缩进，直接原样输出；空行保持空。
          out += "\n" + (ln === "" ? "" : (/^[ \t]/.test(ln) ? ln : pad + ln));
        }
        return out;
      }
      var md = w(root).replace(/\n{3,}/g, "\n\n").trim();
      // 追加脚注定义
      if (fnDefs.length > 0) {
        md += '\n\n' + fnDefs.join('\n');
      }
      return md;
    }

    function mdToHtml(src) {
      if (!src) return "";
      function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
      // 附件相对路径（attachments/…）重写成 host 读文件接口；编辑器里才能显示。
      // 存盘的 md 始终保持相对路径，画布文件夹整个挪走/换机器都不断链
      function resolveAssetUrl(u) {
        if (/^attachments\//.test(u)) return "/api/canvas/file?name=" + encodeURIComponent(u)
        return u
      }
      function im(s) {
        // ⚠️ 行内代码必须「先抽出、后还原」。
        //    代码跨度里的 * ~ = + 等字符不是标记。若先把代码换成 <code> HTML、
        //    再跑强调规则，`\*([^*]+)\*` 会跨过 <code> 边界配对，生成非法嵌套
        //    （<em>…<code>…</em>…</code>）；浏览器纠正该 DOM 后，htmlToMd 再把它
        //    序列化回 markdown，反引号位置就错乱了 —— 文档被静默破坏。
        //    实例：**移除全部 `emit(EV.*)` 调用** 会变成 **移除全部 `emit(EV.`*`)` 调用**。
        //    做法：先把代码替换成不含标记字符的占位符，跑完全部行内规则再还原。
        var codes = []
        var body = esc(s).replace(/`([^`]+)`/g, function (_mc, code) {
          codes.push(code)
          return '\u0000C' + (codes.length - 1) + '\u0000'
        })
        var out = body
          // 兼容旧版直接存进 md 的 <u> 原始标签（已被 esc 转义成 &lt;u&gt;）→ 转回真下划线
          .replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/g, '<u>$1</u>')
          // 兼容旧版 htmlToMd 产生的 [[label]](#fn-label) 手写链接 → 转成规范脚注引用
          .replace(/\[\[([^\]]+)\]\]\(#fn-([^)]+)\)/g, '<a href="#fn-$2" id="fnref-$2" contenteditable="false" style="vertical-align:super;font-size:.75em;color:#3b82f6;cursor:pointer;text-decoration:none">[$2]</a>')
          // ⚠️ 图片必须先于链接规则处理：!\[alt\](src) 里的 [alt](src) 会被链接
          // 规则啃掉，渲染成 !<a href="src">alt</a> 这种残骸
          .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, function (_m0, alt, src) {
            return '<img src="' + resolveAssetUrl(src) + '" alt="' + alt + '" style="max-width:100%;height:auto;vertical-align:middle"/>'
          })
          .replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (_m1, txt, href) {
            // title 悬停显示 md 里写的原始地址；esc 不管引号，title 属性里自己补 &quot;
            return '<a href="' + resolveAssetUrl(href) + '" title="' + String(href).replace(/"/g, '&quot;') + '">' + txt + '</a>'
          })
          // 注：代码跨度已在上面抽走，这里的 * 只可能是真标记，不会跨界误配对
          .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
          .replace(/\*([^*]+)\*/g, "<em>$1</em>")
          .replace(/~~([^~]+)~~/g, "<del>$1</del>")
          .replace(/\+\+([^+]+)\+\+/g, "<u>$1</u>")
          .replace(/==([^=]+)==/g, "<mark>$1</mark>")
          .replace(/\[\^([^\]]+)\](?!:)/g, '<a href="#fn-$1" id="fnref-$1" contenteditable="false" style="vertical-align:super;font-size:.75em;color:#3b82f6;cursor:pointer;text-decoration:none">[$1]</a>')
        // 还原代码跨度（内容在 esc 阶段已转义，直接放回）
        return out.replace(/\u0000C(\d+)\u0000/g, function (_mr, idx) {
          return '<code>' + codes[Number(idx)] + '</code>'
        })
      }
      // 块级渲染（可递归：blockquote 内部再走一遍同样的块解析，支持引用里套表格/列表）
      function buildTable(ls) {
        var rows = [];
        for (var k = 0; k < ls.length; k++) {
          if (k === 1) continue; // 第二行是 |---|---| 分隔行
          var raw = ls[k].trim().replace(/^\|/, "").replace(/\|$/, "");
          var cells = raw.split("|").map(function (c) { return im(c.trim()); });
          rows.push(cells);
        }
        var tbl = "<table>";
        for (var k2 = 0; k2 < rows.length; k2++) {
          var tag = k2 === 0 ? "th" : "td";
          tbl += "<tr>" + rows[k2].map(function (c) { return "<" + tag + ">" + c + "</" + tag + ">"; }).join("") + "</tr>";
        }
        return tbl + "</table>";
      }
      function renderBlocks(src2) {
        var lines = String(src2).split("\n"), out = [], i = 0, inCode = false, codeBuf = [];
        // 开围栏那一行本身不进 codeBuf，但它尾巴上的语言标记（```js）必须留下 ——
        // 否则往返一次语言就没了（htmlToMd 只能输出裸围栏）。
        // 存在 <pre data-lang> 上，htmlToMd 的 case "pre" 再读回来。
        var codeLang = "";
        while (i < lines.length) {
          var l = lines[i];
          if (/^```/.test(l)) {
            if (!inCode) { inCode = true; codeBuf = []; codeLang = String(l).replace(/^```/, "").trim(); }
            else { out.push("<pre" + (codeLang ? ' data-lang="' + esc(codeLang) + '"' : "") + "><code>" + esc(codeBuf.join("\n")) + "</code></pre>"); inCode = false; codeLang = ""; }
            i++; continue;
          }
          if (inCode) { codeBuf.push(l); i++; continue; }
          var t = l.trim(); if (!t) { i++; continue; }
          var h2 = t.match(/^(#{1,6})\s+(.*)$/); if (h2) { out.push("<h" + h2[1].length + ">" + im(h2[2]) + "</h" + h2[1].length + ">"); i++; continue; }
          if (/^(-{3,}|\*{3,})$/.test(t)) { out.push("<hr/>"); i++; continue; }
          // ::: 围栏：center/right/left 对齐 + highlight 高亮块，同一套机制，
          // 支持嵌套（depth 计数），内部递归渲染，标题/列表/引用放进去都行
          var alM = t.match(/^:::\s*(center|right|left|highlight)\s*$/i);
          if (alM) {
            var alInner = [], alDepth = 1;
            i++;
            while (i < lines.length) {
              var alT = lines[i].trim();
              if (/^:::\s*$/.test(alT)) { alDepth--; if (!alDepth) { i++; break; } }
              else if (/^:::\s*(center|right|left|highlight)\s*$/i.test(alT)) alDepth++;
              alInner.push(lines[i]); i++;
            }
            var alKind = alM[1].toLowerCase();
            out.push(alKind === "highlight"
              ? '<div class="ccv-hl">' + renderBlocks(alInner.join("\n")) + "</div>"
              : '<div style="text-align:' + alKind + '">' + renderBlocks(alInner.join("\n")) + "</div>");
            continue;
          }
          // 表格：本行含 |，且下一行是 |---|---| 形式的分隔行 → 收集连续 | 行成表
          if (t.indexOf("|") >= 0 && i + 1 < lines.length) {
            var next = lines[i + 1].trim();
            if (next.indexOf("|") >= 0 && next.indexOf("-") >= 0 && /^\|?[\s:|-]+\|?$/.test(next)) {
              var tblLines = [t];
              // ⚠️ 只 i+=1：分隔行也要进 tblLines（buildTable 靠 ls[1] 是分隔行来跳过它），
              // 若在这里 i+=2 跳过分隔行，第一行正文会被 buildTable 当分隔行吃掉
              i += 1;
              while (i < lines.length && lines[i].trim() && lines[i].indexOf("|") >= 0) { tblLines.push(lines[i].trim()); i++; }
              var tblHtml = buildTable(tblLines);
              // ── 列宽（2026-10-15 加）────────────────────────────────
              // 拖过列边界的表格，紧跟一行注释：<!-- ccv-table: 40,60 -->
              // 用注释而不是内嵌 HTML 表格：**表格保持 markdown 的可读形式** ✓
              // 注释在渲染时不可见 ✓ 也不会被当成正文 ✓
              // （markdown 表格语法本身没有宽高 ✗ —— 成熟 markdown 工具也是靠外挂信息 ✓）
              var wm = (lines[i] || "").trim().match(/^<!--\s*ccv-table:\s*([\d.,\s]+?)\s*-->$/);
              if (wm) {
                var ws = wm[1].split(",").map(function (x) { return parseFloat(x) || 0; });
                if (ws.length) {
                  var cg = "<colgroup>" + ws.map(function (x) {
                    return x > 0 ? '<col style="width:' + x + '%">' : "<col>";
                  }).join("") + "</colgroup>";
                  tblHtml = tblHtml.replace("<table>", "<table>" + cg);
                  i++;   // 吃掉注释行 ✓（别让它渲染出来）
                }
              }
              // ── 行高（2026-10-15 加）────────────────────────────────
              // 同一套思路，另一个标记：<!-- ccv-table-h: 32,auto -->
              // auto = 由内容撑开（成熟产品的默认行为 ✓）→ 不写 style ✓
              var hm = (lines[i] || "").trim().match(/^<!--\s*ccv-table-h:\s*([\d.,auto\s]+?)\s*-->$/);
              if (hm) {
                var hs = hm[1].split(",").map(function (x) {
                  var v = String(x).trim();
                  return (v === "auto" || v === "" || !(parseFloat(v) > 0)) ? 0 : Math.round(parseFloat(v));
                });
                if (hs.length) {
                  var trIdx = -1;
                  tblHtml = tblHtml.replace(/<tr>/g, function () {
                    trIdx++;
                    var h = hs[trIdx] || 0;
                    return h > 0 ? '<tr style="height:' + h + 'px">' : "<tr>";
                  });
                  i++;   // 吃掉注释行 ✓
                }
              }
              // ── 单元格对齐（2026-10-15 加）──────────────────────────
              // markdown 的**分隔行自带对齐语法** ✓ —— 这是标准 markdown ✓ 不用外挂注释 ✓
              //   | :--- | :---: | ---: |   →   左 / 中 / 右
              //   （只有左是默认，所以左可以不写冒号；中间/右边必须写 ✓）
              var sepLine = String(tblLines[1] || "").trim().replace(/^\|/, "").replace(/\|$/, "");
              var aligns = sepLine.split("|").map(function (cc) {
                var s2 = cc.trim();
                var lf = s2.charAt(0) === ":";
                var rt = s2.charAt(s2.length - 1) === ":";
                return (lf && rt) ? "center" : (rt ? "right" : (lf ? "left" : ""));
              });
              var anyAlign = false;
              for (var ai3 = 0; ai3 < aligns.length; ai3++) { if (aligns[ai3]) { anyAlign = true; break; } }
              if (anyAlign) {
                var cellIdx = -1;
                tblHtml = tblHtml.replace(/<(th|td)>/g, function (m0, tag) {
                  cellIdx++;
                  var a0 = aligns[cellIdx % Math.max(1, aligns.length)];
                  return a0 ? "<" + tag + ' style="text-align:' + a0 + '">' : m0;
                });
              }
              out.push(tblHtml);
              continue;
            }
          }
          // 引用：连续 > 行合并为一个 blockquote，内部递归块渲染
          if (/^>\s?/.test(t)) {
            var bqLines = [];
            while (i < lines.length && /^\s*>\s?/.test(lines[i])) { bqLines.push(lines[i].replace(/^\s*>\s?/, "")); i++; }
            out.push("<blockquote>" + renderBlocks(bqLines.join("\n")) + "</blockquote>");
            continue;
          }
          // 列表（支持嵌套缩进 + 任务列表 - [ ]/- [x]）：连续列表项（含缩进子项）合成嵌套 <ul>/<ol>
          if (/^\s*[-*+]\s+/.test(t) || /^\s*\d+[.)]\s+/.test(t)) {
            var listLines = [];
            while (i < lines.length) {
              var lm = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
              if (lm) { listLines.push(lines[i]); i++; continue; }
              break;
            }
            out.push(parseList(listLines));
            continue;
          }
          out.push("<p>" + im(t) + "</p>"); i++;
        }
      if (inCode) out.push("<pre" + (codeLang ? ' data-lang="' + esc(codeLang) + '"' : "") + "><code>" + esc(codeBuf.join("\n")) + "</code></pre>");
      return out.join("\n");
    }
      // 列表解析：把一组列表行（含缩进子项）解析成嵌套树，再渲染成 <ul>/<ol>。
      // 支持 - * + 无序、1. 有序、以及任务列表 - [ ] / - [x]（渲染成复选框）。
      function parseList(listLines) {
        var items = [];
        for (var k = 0; k < listLines.length; k++) {
          var m = listLines[k].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
          if (!m) continue;
          var indent = m[1].replace(/\t/g, "  ").length;
          items.push({ indent: indent, ordered: /\d/.test(m[2]), content: m[3] });
        }
        if (!items.length) return "";
        // 栈式嵌套：indent 严格大于栈顶才作为子项
        var root = { children: [] };
        var stack = [{ indent: -1, node: root }];
        for (var a = 0; a < items.length; a++) {
          var it = items[a];
          while (stack.length > 1 && it.indent <= stack[stack.length - 1].indent) stack.pop();
          var parent = stack[stack.length - 1].node;
          var node = { ordered: it.ordered, content: it.content, children: [] };
          parent.children.push(node);
          stack.push({ indent: it.indent, node: node });
        }
        function renderNodes(ns) {
          if (!ns.length) return "";
          var tag = ns[0].ordered ? "ol" : "ul";
          var html = "<" + tag + ">";
          for (var i = 0; i < ns.length; i++) html += "<li>" + renderItem(ns[i]) + "</li>";
          return html + "</" + tag + ">";
        }
        function renderItem(n) {
          var inner = renderItemContent(n.content);
          if (n.children && n.children.length) inner += renderNodes(n.children);
          return inner;
        }
        function renderItemContent(content) {
          var tm = content.match(/^\[([ xX])\]\s+(.*)$/);
          if (tm) {
            var ck = tm[1].toLowerCase() === "x" ? " checked" : "";
            return '<input type="checkbox"' + ck + '> ' + im(tm[2]);
          }
          return im(content);
        }
        return renderNodes(root.children);
      }
      // 第一遍：收集脚注定义（[^label]: 内容），不进正文
      var lines0 = String(src).split("\n");
      var footnotes = {}, mainLines = [];
      var i0 = 0;
      while (i0 < lines0.length) {
        var l0 = lines0[i0];
        var fnDef = l0.match(/^\[\^([^\]]+)\]:\s*(.*)$/);
        if (fnDef) {
          var label0 = fnDef[1], content0 = fnDef[2];
          // 多行脚注定义：后续缩进行属于同一脚注
          while (i0 + 1 < lines0.length && /^\s+/.test(lines0[i0 + 1]) && !/^\[\^/.test(lines0[i0 + 1].trim())) {
            i0++;
            content0 += " " + lines0[i0].trim();
          }
          footnotes[label0] = content0;
          i0++;
          continue;
        }
        mainLines.push(l0);
        i0++;
      }
      var bodyHtml = renderBlocks(mainLines.join("\n"));
      // 渲染脚注区域
      var fnKeys = Object.keys(footnotes);
      if (fnKeys.length > 0) {
        var fnOut = ['<div class="footnotes"><hr/><ol>'];
        fnKeys.forEach(function(label, idx) {
          fnOut.push('<li id="fn-' + label + '">' + im(footnotes[label]) + ' <a href="#fnref-' + label + '" contenteditable="false">↩</a></li>');
        });
        fnOut.push('</ol></div>');
        bodyHtml += "\n" + fnOut.join("\n");
      }
      return bodyHtml;
    }

    // ─── 把话布文档专属能力挂回 __ccvKit（公共骨架在 00-core.js）───
    //   查看器（lib/viewer-md.js）按老口径取用这些函数；实现仍然只有这一份。
    //   ⚠️ 这里不许出现"壳"的逻辑：只是把本文件的函数接到公共对象上。
    try {
      if (window.__ccvKit) {
        window.__ccvKit.mdToHtml = function (md) { try { return mdToHtml(md); } catch (_) { return ""; } };
        window.__ccvKit.htmlToMd = function (el) { try { return htmlToMd(el); } catch (_) { return null; } };
        window.__ccvKit.createScratch = function (rec) { try { ccvCreateScratch(rec); } catch (_) {} };
        window.__ccvKit.draftGet = function (id) { try { return draftGet(id); } catch (_) { return null; } };
        window.__ccvKit.draftSet = function (id, content, base) { try { draftSet(id, content, base); } catch (_) {} };
        window.__ccvKit.draftDropIf = function (id, md) { try { draftDropIf(id, md); } catch (_) {} };
        window.__ccvKit.draftDrop = function (id) { try { draftDrop(id); } catch (_) {} };
      }
    } catch (_) {}

      // ─── 两行顶栏样式 ────────────────────────────
      // 上行管话布（＋新建 / 文件名切换 / 全屏），下行管当前文档（保存 / 重载 / 关闭）。
      // hover 与 disabled 用内联 style 表达不了（内联优先级还会盖掉 CSS 的 hover），
      // 所以走 className + 注入 CSS；选择器统一带 .ccv-panel 前缀提权（面板根自己的
      // class，悬浮/停靠两种摆法都命中），因此不需要 !important。
      ensureStyle('ccv-hdr2-style',
         [
          '.ccv-panel .ccv-head{display:flex;flex-direction:column;flex:0 0 auto;min-width:0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.25))}',
          '.ccv-panel .ccv-row{display:flex;align-items:center;gap:6px;padding:5px 8px;flex-wrap:nowrap;overflow:visible;min-width:0}',
          '.ccv-panel .ccv-row-top{position:relative}',
          '.ccv-panel .ccv-row-doc{border-top:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.14))}',
          '.ccv-panel .ccv-ibtn{width:26px;height:26px;display:flex;align-items:center;justify-content:center;background:transparent;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:6px;color:inherit;cursor:pointer;font-size:13px;font-family:inherit;line-height:1;padding:0;flex:0 0 auto;white-space:nowrap}',
          '.ccv-panel .ccv-ibtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.15))}',
          '.ccv-panel .ccv-ibtn:disabled{opacity:.35;cursor:default}',
          '.ccv-panel .ccv-ibtn:disabled:hover{background:transparent}',
          '.ccv-panel .ccv-tbtn{padding:4px 9px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:6px;background:transparent;color:inherit;font-size:12px;font-family:inherit;cursor:pointer;flex:0 0 auto;white-space:nowrap;line-height:1.4}',
          '.ccv-panel .ccv-tbtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.15))}',
          '.ccv-panel .ccv-tbtn:disabled{opacity:.35;cursor:default}',
          '.ccv-panel .ccv-tbtn:disabled:hover{background:transparent}',
          '.ccv-panel .ccv-chip{display:flex;align-items:center;gap:6px;padding:4px 6px 4px 8px;background:rgba(128,128,128,.08);border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.3));border-radius:7px;max-width:240px;min-width:56px;flex:0 1 auto;font-size:13px;color:inherit;cursor:pointer;user-select:none}',
          '.ccv-panel .ccv-chip:hover{filter:brightness(1.06)}',
          '.ccv-panel .ccv-chipwrap{position:relative;display:flex;min-width:0;flex:0 1 auto}',
          '.ccv-panel .ccv-chip-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1 1 auto;min-width:0}',
          '.ccv-panel .ccv-chip-caret{flex:0 0 auto;font-size:10px;line-height:1;opacity:.65}',
          '.ccv-panel .ccv-spacer{flex:1 1 0%;min-width:6px}',
          '.ccv-panel .ccv-ninput{width:150px;flex:0 1 auto;min-width:64px;padding:4px 8px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.35));border-radius:6px;background:transparent;color:inherit;font-size:13px;font-family:inherit;outline:none;line-height:1.4}',
          '.ccv-panel .ccv-drop{position:absolute;top:calc(100% + 3px);left:0;z-index:60;min-width:200px;max-width:min(260px,80vw);max-height:52vh;overflow-y:auto;background:var(--dsw-alias-bg-layer-2,#fff);border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:8px;padding:4px;box-shadow:0 4px 14px rgba(0,0,0,.12)}',
          '.ccv-panel .ccv-drop-item{display:block;width:100%;text-align:left;padding:6px 8px;border:none;background:transparent;color:inherit;font-size:13px;font-family:inherit;cursor:pointer;border-radius:5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-sizing:border-box}',
          '.ccv-panel .ccv-drop-item:hover{background:rgba(128,128,128,.12)}',
          '.ccv-panel .ccv-drop-item[data-on="1"]{font-weight:600;background:rgba(128,128,128,.1)}',
          '.ccv-panel .ccv-drop-row{display:flex;align-items:center;gap:4px}',
          '.ccv-panel .ccv-drop-row .ccv-drop-item{flex:1 1 auto;min-width:0}',
          '.ccv-panel .ccv-drop-x{flex:0 0 auto;width:20px;height:24px;border:none;background:transparent;color:inherit;opacity:.45;cursor:pointer;font-size:14px;line-height:1;border-radius:4px}',
          '.ccv-panel .ccv-drop-x:hover{opacity:1;background:rgba(128,128,128,.18)}',
          '.ccv-panel .ccv-drop-empty{padding:8px;opacity:.6;font-size:12px;text-align:center}',
          '.ccv-panel .ccv-meter{font-size:11px;opacity:0;transition:opacity .15s ease;white-space:nowrap;user-select:none;font-variant-numeric:tabular-nums;flex:0 0 auto}',
          // 脚注区域样式
          '.ccv-panel .ccv-editor .footnotes{margin-top:16px;padding-top:8px;font-size:13px;color:var(--dsw-alias-label-secondary,rgba(128,128,128,.85))}',
          '.ccv-panel .ccv-editor .footnotes hr{border:none;border-top:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.25));margin:0 0 8px}',
          '.ccv-panel .ccv-editor .footnotes ol{margin:0;padding-left:20px}',
          '.ccv-panel .ccv-editor .footnotes li{margin:4px 0;line-height:1.6}',
          '.ccv-panel .ccv-editor .footnotes a{color:#3b82f6;text-decoration:none}'
        ].join('\n')
      );
      // ─── Markdown 渲染样式（新 editor 用 .ccv-editor；旧 03-styles.js 的 .ccv-wysiwyg 已弃用）
      // ⚠️ 这份 CSS 文本要**借给查看器**用（见 lib/viewer-md.js）：
      //   面板的 markdown 样式作用域是 `.ccv-panel .ccv-editor`，而查看器的正文
      //   是 `[data-ccv-md-body]` —— 两处渲染用的是**同一个 mdToHtml**，
      //   所以差别只在样式：同一份 <table>，有边框就是表格，没边框就看起来像纯文本。
      //   2026-10-04 主人正是拿两张截图问"为什么两边显示不一样"。
      //   做法：**一份规则两处用**（换掉作用域前缀），不复制、不会漂移。
      var ccvMdCss = [
          '.ccv-panel .ccv-editor > *:first-child{margin-top:0}',
          '.ccv-panel .ccv-editor > *:last-child{margin-bottom:0}',
          '.ccv-panel .ccv-editor h1{font-size:1.6em;border-bottom:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));padding-bottom:.2em;margin:.6em 0 .4em;font-weight:600;line-height:1.3}',
          '.ccv-panel .ccv-editor h2{font-size:1.35em;margin:.7em 0 .45em;font-weight:600;line-height:1.35}',
          '.ccv-panel .ccv-editor h3{font-size:1.18em;margin:.7em 0 .45em;font-weight:600;line-height:1.35}',
          '.ccv-panel .ccv-editor h4{font-size:1.05em;margin:.7em 0 .45em;font-weight:600;line-height:1.35}',
          '.ccv-panel .ccv-editor h5{font-size:1em;margin:.7em 0 .45em;font-weight:600;line-height:1.35}',
          '.ccv-panel .ccv-editor h6{font-size:.95em;margin:.7em 0 .45em;font-weight:600;line-height:1.35;color:var(--dsw-alias-label-secondary,rgba(0,0,0,.65))}',
          '.ccv-panel .ccv-editor p{margin:.5em 0}',
          // 空段落不显示。2026-10-11 主人报「查看器里引用块行距很大」：
          //   引用块原文是带空行的（`> **依据**…` / `> ` / `> **本文件回答一件事**…`），
          //   块渲染器**每一行都变成一个 <p>**（见 renderBlocks 末尾），空行就变成空段落
          //   → 每处多出一整行 + 边距 ≈ 52px，而正常行距只有 24.5px。
          //   面板里看不出来，是因为编辑区是 contentEditable —— 浏览器会把空段落吃掉/合并；
          //   查看器是纯静态 HTML，空段落原样保留，于是全暴露出来。
          //   两条都写上：`:empty` 管 `<p></p>`，`:has(> br:only-child)` 管 `<p><br></p>`。
          '.ccv-panel .ccv-editor p:empty{display:none}',
          '.ccv-panel .ccv-editor p:has(> br:only-child){display:none}',
          '.ccv-panel .ccv-editor blockquote{border-left:3px solid var(--dsw-alias-border-l2,rgba(128,128,128,.4));margin:.6em 0;padding:4px 12px;opacity:.9;color:var(--dsw-alias-label-secondary,rgba(0,0,0,.7))}',
          '.ccv-panel .ccv-editor blockquote > *:first-child{margin-top:0}',
          '.ccv-panel .ccv-editor blockquote > *:last-child{margin-bottom:0}',
          '.ccv-panel .ccv-editor mark{background:rgba(250,204,21,.45);color:inherit;padding:0 2px;border-radius:3px}',
          '.ccv-panel .ccv-editor .ccv-hl{background:rgba(250,204,21,.16);border-left:3px solid rgba(234,179,8,.55);border-radius:6px;padding:8px 14px;margin:.6em 0}',
          '.ccv-panel .ccv-editor .ccv-hl > *:first-child{margin-top:0}',
          '.ccv-panel .ccv-editor .ccv-hl > *:last-child{margin-bottom:0}',
          // ⚠️ 2026-10-29 主人：「现在高亮块有问题」
          //   高亮块在**查看器**里没有任何样式 ✗
          //   上面那三条规则写在"面板样式表"（ccvStyle）里 ✗
          //   而查看器拿的是 mdCss（mdCssFor → 作用域替换）✗ → .ccv-hl 变成普通 div ✓
          //   → 高亮块在右侧文档里"没底色、没左边线"，看起来就是普通段落 ✓
          //   所以这里在 **mdCss** 里再写一份（面板与查看器共用同一条规则 ✓）
          '.ccv-panel .ccv-editor .ccv-hl{background:rgba(250,204,21,.16);border-left:3px solid rgba(234,179,8,.55);border-radius:6px;padding:8px 14px;margin:.6em 0}',
          '.ccv-panel .ccv-editor .ccv-hl p{margin:.2em 0}',
          // 行内高亮（==文字== ↔ <mark>）：查看器同样没有这条规则 ✗ → 浏览器默认的
          // 纯黄底 + 黑字，在深色主题里像一块"荧光砖" ✓ 一并收进来 ✓
          '.ccv-panel .ccv-editor mark{background:rgba(250,204,21,.28);color:inherit;padding:0 3px;border-radius:3px}',
          '.ccv-panel .ccv-editor input[type="checkbox"]{cursor:pointer}',
          '.ccv-panel .ccv-editor pre{background:var(--dsw-alias-markdown-code-block,rgba(128,128,128,.12));padding:10px 12px;border-radius:6px;overflow-x:auto;white-space:pre-wrap;margin:.6em 0;font-family:var(--font-mono,ui-monospace,Menlo,monospace);font-size:.95em}',
          '.ccv-panel .ccv-editor code{background:var(--dsw-alias-markdown-inline-code,rgba(128,128,128,.16));padding:1px 4px;border-radius:3px;font-family:var(--font-mono,ui-monospace,Menlo,monospace);font-size:.95em}',
          '.ccv-panel .ccv-editor pre code{background:transparent;padding:0;border-radius:0}',
          '.ccv-panel .ccv-editor ul,.ccv-panel .ccv-editor ol{padding-left:1.6em;margin:.5em 0}',
          '.ccv-panel .ccv-editor li{margin:.25em 0}',
          '.ccv-panel .ccv-editor ul ul,.ccv-panel .ccv-editor ol ol,.ccv-panel .ccv-editor ul ol,.ccv-panel .ccv-editor ol ul{margin:.2em 0}',
          '.ccv-panel .ccv-editor li input[type="checkbox"]{margin-right:.45em;vertical-align:middle;width:1em;height:1em}',
          '.ccv-panel .ccv-editor li:has(> input[type="checkbox"]){list-style:none;margin-left:-.2em}',
          '.ccv-panel .ccv-editor table{border-collapse:separate;border-spacing:0;margin:.8em 0;width:100%;max-width:100%;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.55));border-radius:6px;overflow:hidden}',
          '.ccv-panel .ccv-editor th,.ccv-panel .ccv-editor td{border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.55));padding:8px 12px;text-align:left;vertical-align:top}',
          '.ccv-panel .ccv-editor th{background:var(--dsw-alias-interactive-bg-active,rgba(128,128,128,.18));font-weight:600}',
          // ⚠️ 2026-10-29 主人（截图）：插入表格后**正文行高度塌成一条线**、表头却很高
          //   原因：空的 <td></td> 在 contentEditable 里没有行高 ✗（有文字的 <th> 有 ✓）
          //   双重保险：① 插入时给单元格放 <br>（viewer 的 insertTableHtml 已改）
          //            ② 这里给 :empty 补一条零宽字符 —— 就算 <br> 被删掉也不会塌 ✓
          '.ccv-panel .ccv-editor td:empty::after,.ccv-panel .ccv-editor th:empty::after{content:"\\200b"}',
          '.ccv-panel .ccv-editor tr:nth-child(even){background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.08))}',
          '.ccv-panel .ccv-editor tr:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(59,130,246,.08))}',
          '.ccv-panel .ccv-editor hr{border:none;border-top:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.3));margin:1em 0}',
          '.ccv-panel .ccv-editor a{color:#3b82f6;text-decoration:underline;cursor:pointer}',
          // 脚注引用 [1] 和文末 ↩ 不是网页链接，保持无下划线、不做手型
          '.ccv-panel .ccv-editor a[href^="#fn"]{text-decoration:none;cursor:default}',
          '.ccv-panel .ccv-editor img{max-width:100%;height:auto;vertical-align:middle}',
          '.ccv-panel .ccv-editor strong{font-weight:600}',
          '.ccv-panel .ccv-editor em{font-style:italic}',
          '.ccv-panel .ccv-editor del{text-decoration:line-through;opacity:.75}'
        ].join('\n')
      ensureStyle('ccv-md-style', ccvMdCss);
      // 借给查看器：把作用域前缀换成它正文的标记，同一份规则直接复用
      try {
        if (window.__ccvKit) {
          window.__ccvKit.mdCssFor = function (scope) {
            return ccvMdCss.split('.ccv-panel .ccv-editor').join(scope);
          };
        }
      } catch (_) {}

    // ─── 文档地址 / 打开文档 / 清单行（原 ccvMakeCanvasKit 区段，逐字搬运）───
    //   只有文档功能用得到：把磁盘路径拼成 dsh-resource 地址、点行打开文档、
    //   文档清单的每一行（CcvRow）。壳与 UI 话布都不认识这些。
      // ─── 文件路径 → dsh-resource 地址（2026-10-24 重写，照官方算法）───────
      //   ⚠️ 上一版的做法是"等查看器打开过文档后把地址模板登记到 window"✗
      //     → **先有鸡还是先有蛋** ✗ 没打开过文档就永远点不动 ✓
      //       （日志实测：反复报"还没拿到 dsh-resource 地址模板"✓）
      //
      //   ★ 正路：地址可以**自己拼** ✓ 官方源码里就有现成的算法 ★
      //     出处：@deepseek-ai/dsh-client-ui-sidebar-files/lib/client.js
      //       FILE_ADDRESS_PREFIX = "dsh-resource://file/"
      //       encodeSegment(s) = encodeURIComponent(s).replace(/%3A/gi, ":")   ← 盘符冒号保留
      //       encodePath(p)    = p.split("/").map(encodeSegment).join("/")
      //       sessionFileAddress(sid, p) =
      //         PREFIX + "session/" + encodeSegment(sid) + "/" + encodePath(p)
      //       fileAddressFor(sid, cwd, path)：
      //         绝对路径且**在 workspace 根之内** → 转成【相对根】的路径 ✓
      //         否则（根未知 / 在根之外）→ **保留绝对路径** ✓
      //
      //   ★ sessionId 从哪来：不用猜 ✓
      //     官方 FilesBody 的 props 就是 { useTabInfo, sessionId, useStore, actions, … }
      //     —— 也就是说 `sidebar.right.pane.tab` 这个槽**本来就把 sessionId 传给组件** ✓
      //     我原来的 CcvFeatureTab 没接 props ✗ 所以拿不到 ✓（这是第二处疏漏 ✓）
      //
      //   ⚠️ 反斜杠一律用 split/join ✓ 不用正则字面量 ✗（2026-10-22 就是这么崩的 ✓）
      //   ⚠️ 2026-10-26：编码/拼装本体已搬进 lib/ccv-logic.js ✓ 这里只做委托
      //      好处：同一套算法有 60 条 Node 断言守着 ✓ 不再靠"看着像对的" ✓
      var CCV_FILE_PREFIX = 'dsh-resource://file/'
      function ccvSessionFileAddress(sessionId, absPath) {
        var L = ccvLogic()
        if (L) return L.sessionFileAddress(sessionId, absPath)
        // 逻辑层没到（极早期）→ 明确报错并返回空 ✓ 不静默拼错 ✗
        ccvLog('拼地址失败：逻辑层未加载 ✗')
        return ''
      }
      // 打开一篇话布文档 ✓（主人要的"点一下跳过去"✓）
      //   ⚠️ 失败必须**说出来** ✗ 不能静默 ✓（这一轮就是静默才查了半天 ✓）
      // 「最近打开的那篇文档」——删的正好是它时，自动打开同组下一篇并提示（任务书第 4 条）
      var ccvLastOpenedDoc = null
      // 轻提示条（统一从公共件取；取不到就静默 —— 提示失败不能影响回收本身）
      function ccvToast(msg, id) {
        try { if (window.__ccvKit && window.__ccvKit.toast) window.__ccvKit.toast(msg, id) } catch (_) {}
      }
      function ccvOpenDoc(absPath, title, sessionId, docId) {
        var t0 = Date.now()
        var p = String(absPath || '').trim()
        if (!p) { ccvLog('打开失败：这篇没有磁盘路径（还没落盘）✗'); return }
        var addr = ''
        try {
          addr = ccvSessionFileAddress(sessionId, p)
        } catch (e) { ccvLog('拼地址出错: ' + (e && e.message)) }
        if (!addr) {
          ccvLog('打开失败：拿不到 sessionId ✗（这个标签页的 props.sessionId 是空的 ✓）')
          return
        }
        // ★ 先把真实地址打出来 ✓ 出问题一眼能对照官方的编码形式 ★
        ccvLog('准备打开：' + (title || '') + ' ｜ session=' + String(sessionId).slice(0, 14)
          + '… ｜ 地址=' + addr)
        try {
          ccvCtx.sidebarRight.openResource(addr)
          // 记住「最近打开的」是哪一篇：回收它时要自动打开同组下一篇并提示（任务书第 4 条）
          if (docId) ccvLastOpenedDoc = { id: String(docId), path: p, title: title || '', sid: sessionId || '', at: Date.now() }
          ccvLog('已请求打开文档 ✓ ' + (title || '') + ' ｜ 调用耗时 ' + (Date.now() - t0) + 'ms')
        } catch (e) {
          // 官方注释：地址不合法 / 没人认领 → 抛异常（那是接线错误）
          ccvLog('打开文档失败 ✗ ' + ((e && e.message) || e) + ' ｜ 地址=' + addr)
          try {
            if (window.__ccvKit && window.__ccvKit.toast) {
              window.__ccvKit.toast('打开失败：' + ((e && e.message) || '地址没被认领'), 'ccv-open-doc')
            }
          } catch (_) {}
        }
      }

      // ★ 清单每一行 = **独立子组件** ✓（2026-10-23 修空白）★
      //   ⚠️ 原来把 React.useState 写在了 .map() 回调里 ✗✗
      //     React 铁律：**Hooks 只能在组件顶层调用** ✗ 不能在循环/回调/条件里 ✓
      //     → 清单条数一变，hook 数量就变 ✗
      //     → 报「Rendered more hooks than during the previous render」✗
      //     → **这个标签页整个崩掉 → 只剩空白** ✓✓
      //   做法：抽成子组件 → 每个子组件自己管自己的 hover ✓
      //     它也是官方 dsh-client-ui-sidebar-files 的做法 ✓（树节点都是独立组件 ✓）
      // ★ 文件图标（16px，照官方文件树用 FileTypeIcon 的尺寸/颜色）★
      //   官方行里是 primitives 的 FileTypeIcon(size 16) + className fileIcon ✓
      //   我们的侧模块拿不到 primitives ✗ 所以画一个同风格的"文档纸"图标 ✓
      function CcvFileGlyph(props) {
        var size = (props && props.size) || 16
        return h('svg', {
          width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.6,
          strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
        },
          h('path', { d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z' }),
          h('path', { d: 'M14 3v5h5' }))
      }

      function CcvRow(props) {
        var c = props.canvas || {}
        var sessionId = props.sessionId || ''
        // ⚠️ 清单里那个字段叫 **filePath** ✓ 不是 path ✗
        //   （host 的 canvas.list 原来只回 hasFile ✗ → 前端根本拿不到路径 ✓
        //     2026-10-22 一并补上了 filePath ✓ 见 src/host/06-rpc.js ✓）
        var fp = c.filePath || c.path || ''
        var canOpen = !!String(fp).trim()
        var hover = React.useState(false)      // ← 组件顶层 ✓ 合法 ✓
        var hv = hover[0], setHv = hover[1]
        // 回收确认条：null = 正常行；{ busy } = 就地确认。**不用 window.confirm**（任务书）
        var cfBox = React.useState(null)
        var cf = cfBox[0], setCf = cfBox[1]
        var delErrBox = React.useState('')
        var delErr = delErrBox[0], setDelErr = delErrBox[1]
        var stopEv = function (e) {
          try { e.stopPropagation(); e.preventDefault() } catch (_) {}
        }
        var startDel = function (e) {
          stopEv(e)
          setDelErr('')
          setCf({ busy: false })
        }
        var cancelDel = function (e) {
          stopEv(e)
          setCf(null)
          setDelErr('')
        }
        // 真删：POST /api/canvas/delete —— 宿主负责移回收站 / 外部文件只注销
        var doDel = function (e) {
          stopEv(e)
          if (cf && cf.busy) return
          setCf({ busy: true })
          var delTitle = c.title || c.id || ''
          fetch('/api/canvas/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: c.id }),
            cache: 'no-store',
          })
            .then(function (r) {
              return r.json().then(function (d) { return { status: r.status, d: d } })
            })
            .then(function (x) {
              var d = x && x.d
              if (!d || d.ok !== true) {
                var msg = (d && d.error) || ('宿主返回 HTTP ' + (x && x.status))
                setCf({ busy: false })
                setDelErr(String(msg))
                ccvLog('回收失败 ✗ ' + delTitle + ' ｜ ' + msg)
                return
              }
              ccvLog('已回收：' + delTitle + ' ｜ ' + (d.movedTo ? ('移到 ' + d.movedTo) : (d.fileKept ? '外部文件只注销（原文件保留）' : '只注销登记')))
              try { draftDrop(c.id) } catch (_) {}
              setCf(null)
              // 成功 → 交给清单层：清缓存 + 立刻从当前数据里摘掉 + 刷新
              if (props && typeof props.onDeleted === 'function') props.onDeleted(c, d, props.groupSid || '')
            })
            .catch(function (e2) {
              setCf({ busy: false })
              setDelErr('请求失败：' + ((e2 && e2.message) || '网络错误'))
              ccvLog('回收请求失败 ✗ ' + delTitle + ' ｜ ' + ((e2 && e2.message) || ''))
            })
        }
        // 就地确认条：点 ✕ 后这一行自己变成确认条，不再弹窗 ✓
        //   文案必须说清文件去哪了：内部文件 → canvas-docs/.trash/；
        //   外部文件 → 只注销登记，**不会删除原文件**（任务书第 5 条）
        if (cf) {
          // ★ 2026-11-30 主人：「按钮/文案要叫『回收』—— 文件是移进回收站，不是真删」
          //   内部文件说清去哪（canvas-docs/.trash/）+ 能在回收站恢复；
          //   外部文件说清只注销登记、**不会删除原文件**（任务书第 5 条）
          var confirmText = (c.external === true)
            ? ('回收《' + (c.title || c.id) + '》？这是外部文件：只注销登记，不会删除原文件')
            : ('回收《' + (c.title || c.id) + '》？文件会移到 canvas-docs/.trash/，可在回收站恢复')
          return h('div', {
            'data-ccv-doc-delete-box': c.id,
            style: Object.assign({}, CCV_ROW_BASE, {
              flexWrap: 'wrap', rowGap: '4px',
              background: 'var(--dsw-alias-bg-layer-2,rgba(128,128,128,.10))',
            }),
            onClick: function (e) { try { e.stopPropagation() } catch (_) {} },
          },
            h('span', {
              style: { flex: '1 1 100%', minWidth: 0, fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-label-primary,#1a1a1a)' },
            }, confirmText),
            delErr ? h('span', {
              'data-ccv-doc-delete-error': c.id,
              style: { flex: '1 1 100%', fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-state-error-primary,#d33)' },
            }, '回收失败：' + delErr) : null,
            h('button', {
              type: 'button', 'data-ccv-doc-delete-ok': c.id,
              disabled: !!cf.busy,
              onClick: doDel,
              style: {
                marginLeft: 'auto', flex: 'none',
                height: '22px', padding: '0 10px',
                fontSize: '12px', lineHeight: '22px',
                color: 'var(--dsw-alias-bg-overlay,#fff)',
                background: 'var(--dsw-alias-state-error-primary,#d33)',
                border: 'none', borderRadius: 'var(--dsw-radius-sm,4px)',
                cursor: cf.busy ? 'default' : 'pointer', opacity: cf.busy ? 0.6 : 1,
              },
            }, cf.busy ? '回收中…' : '回收'),
            h('button', {
              type: 'button', 'data-ccv-doc-delete-cancel': c.id,
              onClick: cancelDel,
              style: {
                flex: 'none', height: '22px', padding: '0 10px',
                fontSize: '12px', lineHeight: '22px',
                color: 'var(--dsw-alias-label-primary,#1a1a1a)',
                background: '0 0',
                border: '.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.4))',
                borderRadius: 'var(--dsw-radius-sm,4px)', cursor: 'pointer',
              },
            }, '取消'))
        }
        return h('div', {
          onClick: canOpen ? function () { ccvOpenDoc(fp, c.title, sessionId, c.id) } : undefined,
          onMouseEnter: canOpen ? function () { setHv(true) } : undefined,
          onMouseLeave: canOpen ? function () { setHv(false) } : undefined,
          title: canOpen ? ('打开：' + fp + '\n（可以拖到别的分组里）') : '（还没落盘，打不开）',
          role: 'button',
          // ★ 可拖动（2026-10-24 主人要「自由拖动改分组」）★
          //   只带 id ✓ 主机端按 id 改 .sessions/*.json 的 id 数组 ✓ 文件不动 ✓
          draggable: canOpen ? 'true' : 'false',
          onDragStart: canOpen ? function (e) {
            try {
              e.dataTransfer.setData('text/plain', c.id)
              e.dataTransfer.effectAllowed = 'move'
              e.currentTarget.style.opacity = '0.5'
            } catch (_) {}
          } : undefined,
          onDragEnd: canOpen ? function (e) {
            try { e.currentTarget.style.opacity = '1' } catch (_) {}
          } : undefined,
          style: Object.assign({}, CCV_ROW_BASE, {
            cursor: canOpen ? 'pointer' : 'default',
            opacity: canOpen ? 1 : 0.55,
            background: (canOpen && hv) ? 'var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,rgba(128,128,128,.12)))' : '0 0',
          }),
        },
          h('span', { style: { display: 'flex', flex: 'none', color: 'var(--dsw-alias-label-tertiary,#6b7280)' } },
            h(CcvFileGlyph, { size: 16 })),
          h('span', {
            style: {
              whiteSpace: 'nowrap', textOverflow: 'ellipsis',
              minWidth: 0, overflow: 'hidden',
            },
          }, c.title || c.id),
          // ★ 回收入口（2026-11-30）：悬停才现 ✕ ✓ 点它就地变成确认条（任务书第 1、2 条）★
          //   ⚠️ 口径是「回收」不是「删除」：文件只是移进 canvas-docs/.trash/，能恢复
          //   opacity 跟随 hover —— 常显会盖住标题、还会让"点行打开"变难点
          h('button', {
            type: 'button',
            'data-ccv-doc-delete': c.id,
            title: '移到回收站',
            'aria-label': '回收《' + (c.title || c.id) + '》',
            onClick: startDel,
            style: {
              marginLeft: 'auto', flex: 'none',
              width: '20px', height: '20px', padding: 0,
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              background: '0 0', border: 'none', cursor: 'pointer',
              borderRadius: 'var(--dsw-radius-sm,4px)',
              color: 'var(--dsw-alias-label-tertiary,#6b7280)',
              fontSize: '13px', lineHeight: 1,
              opacity: hv ? 1 : 0,          // 悬停才出现 ✓
              pointerEvents: hv ? 'auto' : 'none',
              transition: 'opacity .12s',
            },
            onMouseEnter: function (e) {
              try { e.currentTarget.style.color = 'var(--dsw-alias-state-error-primary,#d33)' } catch (_) {}
            },
            onMouseLeave: function (e) {
              try { e.currentTarget.style.color = 'var(--dsw-alias-label-tertiary,#6b7280)' } catch (_) {}
            },
          }, '✕'))
      }

    // ─── 清单数据层：按会话分组 / 缓存 / 预取（原 ccvMakeCanvasTab 区段逐字搬运）───

      // ─── 右侧栏「话布」标签页（2026-10-24 改成两级）───────────────────
      //   主人原话：「这一页是话布功能选页，清单应该放到话布文档二级菜单里」
      //   → 一级页 = **功能入口**（话布文档 / 规划中的功能）
      //     二级页 = **话布文档**（文档清单 ✓ 点一下跳到那篇 ✓ + 返回）
      //   ⚠️ 用组件内一个 view 状态切页 ✓ 不需要路由 ✓ 简单可靠 ✓
      //   ⚠️ **必须接 props** ✗ —— sessionId 就在这里 ✓（官方 FilesBody 同款 ✓）
      //      我原来写成 CcvFeatureTab() 不带参数 → 永远拿不到 sessionId ✓
      //
      // ★ 2026-10-24 第二轮：清单**按会话分组** ★
      //   主人原话：「清单页做分组，按会话名来分组，把当前会话的组置顶并展开，
      //              别的会话默认收起」
      //   数据：/api/canvas/list?scope=groups ✓（本轮新增的分支 ✓）
      //         groups: [{ sid, activeId, ids }]  canvases: 全量元数据
      //   会话名：ccvCtx.sessions.list.getSnapshot().byId[sid].displayTitle ✓
      //     —— 官方里就是这么命令式读的（client.js 里到处是
      //        `ccvCtx.sessions.list.getSnapshot().byId[...]`）✓
      //     ⚠️ 不用 useSessions 那个 hook ✓ 免得在"可能不存在"的 prop 上
      //        做条件式 hook 调用（那会违反 hook 规则 ✓ 上次就是这么白的 ✓）
      //   默认展开：**只有当前会话**（s.open 里没有这个 sid 时，看它是不是当前会话 ✓）
      //     → 这样不需要在数据到达时初始化状态 ✓ 少一处时序 bug ✓
      // 把接口数据按会话分好组 ✓（当前会话置顶 ✓ 其余按最新更新倒序 ✓）
      //
      // ★ 2026-10-24：旧哈希键「反着撞一遍」★
      //   老键 = "sess-" + hash(侧栏里那行会话名) ✓ 哈希虽单向，
      //   但**名字我这儿有**（ccvCtx.sessions.list 里就有 displayTitle）✓
      //   → 对每个已知会话算一遍 hash(displayTitle)，撞上哪个旧键，那组就是它 ✓
      //   算法与输入已被日志实证（hash("DeepSeek Harness") = qberq7 ✓
      //   hash("默认会话") = 1nbvho8 ✓ 都对上了）✓
      //   撞不上的（default、老命名 xxx-hash）→ 显示「旧记录」✓ 由拖动解决 ✓
      function ccvSessionsSnapshot() {
        try {
          var snap = ccvCtx.sessions && ccvCtx.sessions.list && ccvCtx.sessions.list.getSnapshot
            ? ccvCtx.sessions.list.getSnapshot() : null
          return (snap && snap.byId) || null
        } catch (_) { return null }
      }
      function ccvSessionTitleOf(byId, sid) {
        try {
          var row = byId ? byId[sid] : null
          if (row) return row.displayTitle || row.title || ''
        } catch (_) {}
        return ''
      }
      // 旧哈希键 → 真 sessionId（用已知会话名反算）
      //   ⚠️ 2026-10-26：算法已搬进 lib/ccv-logic.js ✓ 这里只做委托
      function ccvHashKeyMap(byId) {
        var L = ccvLogic()
        return L ? L.hashKeyMap(byId) : {}
      }
      // 分组拼装（当前会话置顶 / 旧键反查合并 / 未归属垫底）
      //   ⚠️ 同样是委托 ✓ 同一套规则有 60 条 Node 断言守着 ✓
      function ccvBuildGroups(data, curSid, byId) {
        var L = ccvLogic()
        if (!L) return { groups: [], total: (data && data.canvases || []).length }
        return L.buildGroups(data, curSid, byId, function (sid) { return ccvSessionTitleOf(byId, sid) })
      }

      // ★ 清单数据缓存 + 预取（2026-10-24 修「别的会话里要十多秒」）★
      //   实测证据：
      //     当前会话 清单加载耗时   11ms ✓
      //     刚换会话 清单加载耗时 9288ms ✗（同样的 14 组 / 20 篇 ✓ 接口一样快 ✓）
      //   机制：**换会话那一刻请求被排在队尾** ✓（宿主/浏览器主线程正忙 ✓）
      //         —— 不是我们的接口慢 ✓ 也不是渲染慢 ✓
      //   但有一个事实可以利用：`?scope=groups` 的返回**与会话无关** ✓
      //     （主机端这个分支压根不看 sid ✓ 全部会话 + 全部文档 ✓）
      //   → 于是：① 进标签页就【预取】✓ 不等点开二级页
      //           ② 20 秒内再用【直接用缓存】✓ 不再发请求
      //           ③ 缓存过期也先显示旧数据 ✓ 后台静默刷新 ✓（不让人对着"读取中"✓）
      var CCV_GROUPS_TTL = 20000
      var ccvGroupsCache = { at: 0, data: null, err: '' }
      function ccvFetchGroups(force) {
        var now = Date.now()
        if (!force && ccvGroupsCache.data && (now - ccvGroupsCache.at) < CCV_GROUPS_TTL) {
          return Promise.resolve({ data: ccvGroupsCache.data, err: '', ms: 0, cached: true })
        }
        var t0 = Date.now()
        return fetch('/api/canvas/list?scope=groups', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (d) {
            var data = { canvases: (d && d.canvases) || [], groups: (d && d.groups) || [] }
            var err = (d && d.ok === false) ? (d.error || '读不到') : ''
            ccvGroupsCache = { at: Date.now(), data: data, err: err }
            return { data: data, err: err, ms: Date.now() - t0, cached: false }
          })
          .catch(function (e) {
            return { data: null, err: (e && e.message) || '读不到', ms: Date.now() - t0, cached: false }
          })
      }

    // ─── 文档视图组件（原 CcvFeatureTab 里的 docs 分支，逐字搬运）───
    //   与原实现唯一的差别：state 归自己（2 个 hook），视图切换由壳负责；
    //   open（展开态）放模块级，切回首页再进来不丢。
    var ccvDocOpenState = {}

    // 从一份 list?scope=groups 数据里摘掉某篇：回收成功后**立刻**从界面消失。
    //   ⚠️ 服务端已经删了，这里只是把"本地这一份"同步掉 —— 随后还会强制刷新拿权威数据。
    function ccvDropDoc(data, id) {
      if (!data || !id) return data
      var canvases = (data.canvases || []).filter(function (x) { return x && x.id !== id })
      var groups = (data.groups || []).map(function (g) {
        var ids = (g.ids || []).filter(function (x) { return x !== id })
        var activeId = (g.activeId === id) ? (ids[0] || null) : (g.activeId || null)
        return Object.assign({}, g, { ids: ids, activeId: activeId })
      })
      return Object.assign({}, data, {
        canvases: canvases,
        groups: groups,
        activeId: data.activeId === id ? null : data.activeId,
      })
    }
    // 同组里的「下一篇」：优先后面那篇，没有就前面那篇；都没有 → null
    function ccvNextDocInGroup(model, sid, id) {
      var groups = (model && model.groups) || []
      for (var i = 0; i < groups.length; i++) {
        var g = groups[i]
        if (!g || g.sid !== sid) continue
        var items = g.items || []
        for (var k = 0; k < items.length; k++) {
          if (!items[k] || items[k].id !== id) continue
          return items[k + 1] || items[k - 1] || null
        }
      }
      return null
    }

    // ─── 回收站视图（2026-11-30 主人：「点叉进回收站，回收站里能恢复、永久删除、清空」）──
    //   数据：GET /api/canvas/trash
    //   宿主把两种条目一起返回，用 kind 区分。界面必须**说清**两种永久删除的后果完全不同：
    //     · 内部文件（真的被搬进了 .trash）→ 文件将不能恢复
    //     · 外部文件（原文件一直在原地没动）→ 只移除回收站记录，原文件（路径）不会被删
    function ccvTrashTime(s) {
      var d = new Date(String(s || ''))
      if (isNaN(d.getTime())) return String(s || '')
      var p = function (n) { return String(n).padStart(2, '0') }
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
        + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
    }
    function ccvTrashSize(n) {
      n = Number(n) || 0
      if (n < 1024) return n + ' B'
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
      return (n / 1024 / 1024).toFixed(1) + ' MB'
    }
    // 回收站里的小按钮（与清单里回收确认条的视觉一致；不引入新样式依赖）
    function ccvTrashBtnStyle(danger) {
      return {
        flex: 'none', height: '22px', padding: '0 10px',
        fontSize: '12px', lineHeight: '22px',
        color: danger ? 'var(--dsw-alias-bg-overlay,#fff)' : 'var(--dsw-alias-label-primary,#1a1a1a)',
        background: danger ? 'var(--dsw-alias-state-error-primary,#d33)' : '0 0',
        border: danger ? 'none' : '.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.4))',
        borderRadius: 'var(--dsw-radius-sm,4px)', cursor: 'pointer',
      }
    }
    function CcvTrashRow(props) {
      var it = (props && props.item) || {}
      var key = String(it.key || '')
      var title = String(it.title || key)
      var isExternal = (it.kind === 'external')
      var cfBox = React.useState(false)        // 永久删除的就地二次确认（不用 window.confirm）
      var cf = cfBox[0], setCf = cfBox[1]
      var busyBox = React.useState('')         // '' | 'restore' | 'purge'
      var busy = busyBox[0], setBusy = busyBox[1]
      var errBox = React.useState('')
      var err = errBox[0], setErr = errBox[1]
      var stopEv = function (e) {
        try { e.stopPropagation(); e.preventDefault() } catch (_) {}
      }
      var done = function (action, d) {
        setBusy('')
        setCf(false)
        setErr('')
        if (props && typeof props.onDone === 'function') props.onDone(action, it, d)
      }
      var fail = function (x) {
        var d = x && x.d
        var msg = (d && d.error) || ('宿主返回 HTTP ' + (x && x.status))
        setBusy('')
        setErr(String(msg))
        ccvLog('回收站操作失败 ✗ ' + title + ' ｜ ' + msg)
      }
      var doRestore = function (e) {
        stopEv(e)
        if (busy) return
        setErr('')
        setBusy('restore')
        fetch('/api/canvas/trash/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: key }),
          cache: 'no-store',
        })
          .then(function (r) { return r.json().then(function (d) { return { status: r.status, d: d } }) })
          .then(function (x) {
            if (!x || !x.d || x.d.ok !== true) { fail(x); return }
            done('restore', x.d)
          })
          .catch(function (e2) { fail({ status: 0, d: { error: (e2 && e2.message) || '网络错误' } }) })
      }
      var startPurge = function (e) {
        stopEv(e)
        if (busy) return
        setErr('')
        setCf(true)
      }
      var cancelPurge = function (e) {
        stopEv(e)
        setCf(false)
        setErr('')
      }
      var doPurge = function (e) {
        stopEv(e)
        if (busy) return
        setErr('')
        setBusy('purge')
        fetch('/api/canvas/trash/purge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: key }),
          cache: 'no-store',
        })
          .then(function (r) { return r.json().then(function (d) { return { status: r.status, d: d } }) })
          .then(function (x) {
            if (!x || !x.d || x.d.ok !== true) { fail(x); return }
            done('purge', x.d)
          })
          .catch(function (e2) { fail({ status: 0, d: { error: (e2 && e2.message) || '网络错误' } }) })
      }
      if (cf) {
        // 文案按 kind 分开：内部是真删；外部绝不碰原文件，还要把路径摊开给主人看
        var confirmText = isExternal
          ? ('永久删除《' + title + '》？只会移除回收站记录，原文件（' + (it.absPath || '外部文件') + '）不会被删')
          : ('永久删除《' + title + '》？文件将不能恢复')
        return h('div', {
          'data-ccv-doc-trash-confirm': key,
          style: Object.assign({}, CCV_ROW_BASE, {
            flexWrap: 'wrap', rowGap: '4px',
            background: 'var(--dsw-alias-bg-layer-2,rgba(128,128,128,.10))',
          }),
        },
          h('span', { style: { flex: '1 1 100%', fontSize: '12px', lineHeight: 1.5 } }, confirmText),
          err ? h('span', {
            'data-ccv-doc-trash-error': key,
            style: { flex: '1 1 100%', fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-state-error-primary,#d33)' },
          }, '操作失败：' + err) : null,
          h('button', {
            type: 'button', 'data-ccv-doc-trash-purge-ok': key,
            disabled: busy === 'purge',
            onClick: doPurge,
            style: Object.assign(ccvTrashBtnStyle(true), { marginLeft: 'auto', opacity: busy === 'purge' ? 0.6 : 1 }),
          }, busy === 'purge' ? '删除中…' : '永久删除'),
          h('button', {
            type: 'button', 'data-ccv-doc-trash-purge-cancel': key,
            onClick: cancelPurge,
            style: ccvTrashBtnStyle(false),
          }, '取消'))
      }
      return h('div', {
        'data-ccv-doc-trash-row': key,
        style: Object.assign({}, CCV_ROW_BASE, { flexWrap: 'wrap', rowGap: '2px' }),
      },
        h('span', { style: { display: 'flex', flex: 'none', color: 'var(--dsw-alias-label-tertiary,#6b7280)' } },
          h(CcvFileGlyph, { size: 16 })),
        h('span', {
          title: title,
          style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        }, title),
        h('span', {
          style: {
            flex: 'none', marginLeft: '6px', padding: '0 5px',
            fontSize: '11px', lineHeight: '16px', borderRadius: '3px',
            color: isExternal
              ? 'var(--dsw-alias-state-warning-primary,#b45309)'
              : 'var(--dsw-alias-label-secondary,#6b7280)',
            background: isExternal ? 'rgba(180,83,9,.10)' : 'rgba(128,128,128,.10)',
            border: '.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.4))',
          },
        }, isExternal ? '外部' : '内部'),
        h('span', {
          style: {
            flex: 'none', paddingLeft: '8px', fontSize: '12px',
            color: 'var(--dsw-alias-label-tertiary,#6b7280)',
          },
        }, ccvTrashTime(it.deletedAt) + ' · ' + ccvTrashSize(it.size)),
        err ? h('span', {
          'data-ccv-doc-trash-error': key,
          style: { flex: '1 1 100%', fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-state-error-primary,#d33)' },
        }, '操作失败：' + err) : null,
        h('button', {
          type: 'button', 'data-ccv-doc-trash-restore': key,
          title: '恢复：文件回到原来位置，并重新登记成话布文档（删除前属于哪个分组就放回哪个）',
          disabled: !!busy,
          onClick: doRestore,
          style: Object.assign(ccvTrashBtnStyle(false), { marginLeft: 'auto', opacity: busy ? 0.6 : 1 }),
        }, busy === 'restore' ? '恢复中…' : '恢复'),
        h('button', {
          type: 'button', 'data-ccv-doc-trash-purge': key,
          title: isExternal ? '只移除回收站记录，不删原文件' : '永久删除文件（不可恢复）',
          disabled: !!busy,
          onClick: startPurge,
          style: Object.assign(ccvTrashBtnStyle(true), { opacity: busy ? 0.6 : 1 }),
        }, '永久删除'))
    }

    function CcvDocsView(props) {
      var sessionId = (props && props.sessionId) || ''
      // 初始就吃缓存 ✓（第二次进二级页 = 立刻有内容 ✓ 不用等 ✓）
      var st = React.useState({
        loading: !ccvGroupsCache.data, err: ccvGroupsCache.err,
        data: ccvGroupsCache.data, open: ccvDocOpenState, rev: 0,
        // ★ 回收站（2026-11-30）：清单标题栏「🗑 回收站（N）」→ 回收站视图
        //   trashN 是条目数（0 时入口禁用）；trashView 打开时清单区域整块换成回收站
        trash: [], trashN: 0, trashView: false, trashLoading: false, trashErr: '',
        trashRev: 0, emptyAsk: false, emptyBusy: false, emptyErr: '',
      })
      var s = st[0], setS = st[1]
      // 切到二级页 + 拖动后刷新 ✓（有缓存就直接显示 ✓ 过期才真去拉 ✓）
      //   视图切换由壳负责：本组件只在 view==='docs' 时挂载 → 不再判断 s.view
      React.useEffect(function () {
          var alive = true
          var force = !!s.rev                      // 拖动后必须真拉 ✓
          ccvFetchGroups(force).then(function (r) {
            if (!alive) return
            ccvLog('清单加载耗时 ' + r.ms + 'ms' + (r.cached ? '（缓存）' : '')
              + ' ｜ 组 ' + ((r.data && r.data.groups) || []).length
              + ' 个 ｜ 文档 ' + ((r.data && r.data.canvases) || []).length + ' 篇'
              + (r.err ? (' ✗ ' + r.err) : ''))
            setS(function (p) {
              if (!r.data) return Object.assign({}, p, { loading: false, err: r.err })
              return Object.assign({}, p, { data: r.data, loading: false, err: r.err })
            })
          })
          return function () { alive = false }
      }, [s.rev])
      // ★ 回收站列表（2026-11-30）★
      //   进标签页就拉一次（标题栏要显示 N）；打开回收站与每次操作后靠 trashRev 再拉。
      //   失败不阻塞清单：只在回收站视图里显示红字，标题栏计数保持上一次的值。
      React.useEffect(function () {
        var alive = true
        fetch('/api/canvas/trash', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (d) {
            if (!alive) return
            var items = (d && d.ok !== false && Array.isArray(d.items)) ? d.items : []
            setS(function (p) {
              return Object.assign({}, p, {
                trash: items, trashN: items.length, trashLoading: false,
                trashErr: (d && d.ok === false) ? (d.error || '读不到') : '',
              })
            })
            ccvLog('回收站：' + items.length + ' 条' + ((d && d.ok === false) ? (' ✗ ' + (d.error || '')) : ''))
          })
          .catch(function (e) {
            if (!alive) return
            setS(function (p) {
              return Object.assign({}, p, { trashLoading: false, trashErr: (e && e.message) || '读不到' })
            })
          })
        return function () { alive = false }
      }, [s.trashRev])

        // ★ 拖动改分组（2026-10-24 主人要求「我要能自由拖动改分组」）★
        //   只调一个主机端点 ✓ 主机端只改 .sessions/*.json 的 id 数组 ✓
        //   **文件、路径、内容一律不碰** ✓（主人已确认这条 ✓）
        var moveTo = function (docId, toSid) {
          if (!docId) return
          ccvLog('拖动分组：' + docId + ' → ' + (toSid || '（移出所有组）'))
          fetch('/api/canvas/move-group', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: docId, toSid: toSid || '' }),
            cache: 'no-store',
          })
            .then(function (r) { return r.json() })
            .then(function (d) {
              if (d && d.ok === false) ccvLog('拖动失败 ✗ ' + (d.error || ''))
              else ccvLog('拖动完成 ✓ 从 ' + ((d && d.removed) || 0) + ' 个组移出')
              setS(function (p) { return Object.assign({}, p, { rev: (p.rev || 0) + 1 }) })
            })
            .catch(function (e) {
              ccvLog('拖动请求失败 ✗ ' + (e && e.message))
              setS(function (p) { return Object.assign({}, p, { rev: (p.rev || 0) + 1 }) })
            })
        }
        // ★ 回收成功后的收尾（2026-11-30 主人：「缺少删除文档的功能」）★
        //   ① 清缓存：下一次一定真拉 —— 否则 20 秒缓存里那篇"删了还在"
        //   ② 先把 id 从当前数据里摘掉：**立刻**从清单消失（不等网络往返）
        //   ③ 回收的正是「最近打开的那篇」→ 打开同组下一篇 / 退回清单，并提示「已回收《标题》」
        var onDocDeleted = function (c, r, groupSid) {
          var id = (c && c.id) || ''
          var title = (c && c.title) || id
          ccvGroupsCache = { at: 0, data: null, err: '' }
          setS(function (p) {
            return Object.assign({}, p, { data: ccvDropDoc(p.data, id), rev: (p.rev || 0) + 1 })
          })
          ccvLog('回收完成：' + title + ' ｜ ' + (r && r.movedTo ? ('回收站 ' + r.movedTo) : (r && r.fileKept ? '外部文件保留，只注销登记' : '只注销登记')))
          var wasOpen = !!(ccvLastOpenedDoc && ccvLastOpenedDoc.id === id)
          if (!wasOpen) { ccvToast('已回收《' + title + '》', 'ccv-doc-deleted'); return }
          var next = ccvNextDocInGroup(model, groupSid, id)
          if (next && next.filePath) {
            ccvToast('已回收《' + title + '》，已打开下一篇《' + (next.title || next.id) + '》', 'ccv-doc-deleted')
            ccvOpenDoc(next.filePath, next.title, sessionId, next.id)
          } else {
            ccvToast('已回收《' + title + '》，已切回清单', 'ccv-doc-deleted')
          }
        }
        // ★ 回收站交互（2026-11-30）★
        //   进入回收站 = 清单区域整块替换；操作成功先本地摘行、计数减一，再后台刷新一次。
        var openTrash = function () {
          if (!s.trashN) return
          setS(function (p) {
            return Object.assign({}, p, {
              trashView: true, trashLoading: true, emptyAsk: false, emptyErr: '',
              trashRev: (p.trashRev || 0) + 1,
            })
          })
        }
        var closeTrash = function () {
          setS(function (p) { return Object.assign({}, p, { trashView: false, emptyAsk: false, emptyErr: '' }) })
        }
        // 单行操作成功：移除该行 + 计数减 1；恢复成功顺带作废清单缓存（回去就能看到它）
        var onTrashDone = function (action, item, d) {
          var key = (item && item.key) || ''
          var title = (item && item.title) || key
          setS(function (p) {
            var left = (p.trash || []).filter(function (x) { return x && x.key !== key })
            return Object.assign({}, p, {
              trash: left, trashN: left.length, emptyAsk: false,
              trashRev: (p.trashRev || 0) + 1,
            })
          })
          ccvGroupsCache = { at: 0, data: null, err: '' }
          setS(function (p) { return Object.assign({}, p, { rev: (p.rev || 0) + 1 }) })
          if (action === 'restore') {
            // ★ 2026-11-30：恢复后应回到原会话组（宿主按删除时记下的 sess 插回）。
            //   历史条目 / 原会话文件已删 → sessRestored:false，界面必须**说清**没找回分组，
            //   不能让主人以为它还在原来的组里（它会在「未归属」里，能看见）
            var backToGroup = !(d && d.sessRestored === false)
            ccvToast(backToGroup
              ? ('已恢复《' + title + '》')
              : ('已恢复《' + title + '》（未找回原分组）'), 'ccv-doc-restored')
            ccvLog('回收站恢复：' + title + ' → ' + ((d && d.path) || '')
              + (backToGroup ? '' : ' ｜ 未找回原分组（历史条目或原会话文件已不在）'))
          } else {
            ccvToast('已永久删除《' + title + '》', 'ccv-doc-purged')
            ccvLog('回收站永久删除：' + title + ' ｜ 原文件' + (d && d.deletedFile ? '已删除' : '未删除'))
          }
        }
        var startEmpty = function () {
          setS(function (p) { return Object.assign({}, p, { emptyAsk: true, emptyErr: '' }) })
        }
        var cancelEmpty = function () {
          setS(function (p) { return Object.assign({}, p, { emptyAsk: false, emptyErr: '' }) })
        }
        var doEmptyTrash = function () {
          if (s.emptyBusy) return
          setS(function (p) { return Object.assign({}, p, { emptyBusy: true, emptyErr: '' }) })
          fetch('/api/canvas/trash/empty', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ confirm: true }),
            cache: 'no-store',
          })
            .then(function (r) { return r.json().then(function (d) { return { status: r.status, d: d } }) })
            .then(function (x) {
              var d = x && x.d
              if (!d || d.ok !== true) {
                var msg = (d && d.error) || ('宿主返回 HTTP ' + (x && x.status))
                setS(function (p) { return Object.assign({}, p, { emptyBusy: false, emptyErr: String(msg) }) })
                ccvLog('清空回收站失败 ✗ ' + msg)
                return
              }
              ccvGroupsCache = { at: 0, data: null, err: '' }
              setS(function (p) {
                return Object.assign({}, p, {
                  trash: [], trashN: 0, trashLoading: false, emptyAsk: false, emptyBusy: false,
                  emptyErr: '', trashRev: (p.trashRev || 0) + 1, rev: (p.rev || 0) + 1,
                })
              })
              ccvToast('已清空回收站', 'ccv-doc-trash-empty')
              ccvLog('清空回收站：' + ((d && d.removed) || 0) + ' 条')
            })
            .catch(function (e) {
              setS(function (p) {
                return Object.assign({}, p, { emptyBusy: false, emptyErr: '请求失败：' + ((e && e.message) || '网络错误') })
              })
            })
        }
        var card = { border: '1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.3))', borderRadius: '8px', padding: '10px 12px', marginBottom: '8px' }
        var dim = { color: 'var(--dsw-alias-label-secondary,#6b7280)', fontSize: '12px', lineHeight: 1.6 }
      // 返回一级页：视图切换由壳负责（onHome 就是壳给的 go）
      var go = function (view) {
        if (props && typeof props.onHome === 'function') props.onHome(view)
      }

        // ── 二级页：话布文档（清单）──
        //   ★ 骨架照官方文件树（FilesBody）★（2026-10-24 主人要求"按这个文件列表的显示风格"）
        //     root   height:100%; min-height:0; display:flex; flex-direction:column;
        //            font-size: var(--dsh-content-font-size-secondary, 13px); line-height:1.5
        //     header height:38px; border-bottom:.5px solid border-l3;
        //            align-items:center; gap:4px; padding:0 6px 0 16px; flex:none
        //     body   flex:auto; min-height:0; overflow:auto;
        //            padding:8px 0 8px 8px; margin-right:2px;
        //            scrollbar-gutter:stable   ← 滚动条出现时不跳
        //   ⚠️ 不是居中卡片列 ✗ —— 文件树是**贴左、通栏**的 ✓
          // 按会话分组 ✓（当前会话置顶 ✓ 其余默认收起 ✓）
          // ★ 构建计时（只记慢的 ✓ 不刷屏）★
          var tb0 = Date.now()
          var model = ccvBuildGroups(s.data, sessionId, ccvSessionsSnapshot())
          var buildMs = Date.now() - tb0
          if (buildMs >= 30) ccvLog('清单构建耗时 ' + buildMs + 'ms ｜ 组 ' + model.groups.length + ' 个')
          var isOpen = function (sid) {
            if (Object.prototype.hasOwnProperty.call(s.open || {}, sid)) return !!s.open[sid]
            return sid === sessionId          // 默认只展开当前会话 ✓
          }
          // open 状态提到模块级（ccvDocOpenState）：视图从首页切回来时不再丢展开态
          //（原实现挂在不卸载的 CcvFeatureTab 上；现在 CcvDocsView 会卸载 ✓）
          var toggleGroup = function (sid) {
            var nx = Object.assign({}, ccvDocOpenState)
            nx[sid] = !isOpen(sid)
            ccvDocOpenState = nx
            setS(function (p) { return Object.assign({}, p, { open: nx }) })
          }
          var rows = model.groups.map(function (g) {
            var open = isOpen(g.sid)
            var isCur = (g.sid === sessionId)
            var isOrphan = (g.sid === '__orphan__')
            // 名字：真会话名 ✓；旧键反查成功的也用真名 ✓；
            //      认不出的 → 「旧记录 · <键>」✓ 不再截断成 _Harness 那种碎片 ✗
            var title = g.title
              || (isOrphan ? '未归属' : ('旧记录 · ' + g.sid))
            // 组头：chevron + 会话名 + 篇数（当前会话那组给个标记 ✓ 一眼能认出来 ✓）
            var head = h('div', {
              key: 'h:' + g.sid,
              onClick: function () { toggleGroup(g.sid) },
              title: isOrphan ? '不属于任何会话的文档' : (g.legacy ? ('旧键：' + g.sid + '（把文档拖到别的组即可）') : ('会话：' + (g.title || g.sid))),
              role: 'button',
              // ★ 拖到这里 = 归到这一组 ✓（未归属 = 移出所有组 ✓）
              onDragOver: function (e) {
                try {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  e.currentTarget.style.background = 'var(--dsw-alias-brand-primary,rgba(59,130,246,.18))'
                  e.currentTarget.style.outline = '.5px dashed var(--dsw-alias-brand-primary,#3b82f6)'
                } catch (_) {}
              },
              onDragLeave: function (e) {
                try {
                  e.currentTarget.style.background = '0 0'
                  e.currentTarget.style.outline = 'none'
                } catch (_) {}
              },
              onDrop: function (e) {
                try {
                  e.preventDefault()
                  e.currentTarget.style.background = '0 0'
                  e.currentTarget.style.outline = 'none'
                  var id = e.dataTransfer.getData('text/plain')
                  if (!id) return
                  // ⚠️ 落盘目标优先用【真会话 id】✓（2026-10-24）
                  //   旧哈希组若已反查出真会话（g.matched），就写到真会话名下 ✓
                  //   —— 否则拖进去的文档还挂在老哈希键里 ✗ 名字永远救不回来 ✗
                  var dest
                  if (isOrphan) dest = ''                                    // 移出所有组 ✓
                  else if (g.matched || (g.sid && String(g.sid).indexOf('session-') === 0)) dest = g.sid
                  else dest = (g.key || g.sid)                               // 认不出的旧组：按原键写 ✓
                  moveTo(id, dest)
                } catch (_) {}
              },
              style: Object.assign({}, CCV_ROW_BASE, { cursor: 'pointer' }),
              onMouseEnter: function (e) {
                try { e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,rgba(128,128,128,.12)))' } catch (_) {}
              },
              onMouseLeave: function (e) {
                try { e.currentTarget.style.background = '0 0' } catch (_) {}
              },
            },
              // chevron（收起 ▸ / 展开 ▾）—— 用文字三角，跟随主题色 ✓
              h('span', {
                style: {
                  flex: 'none', width: '12px', textAlign: 'center',
                  fontSize: '10px', lineHeight: 1,
                  color: 'var(--dsw-alias-label-tertiary,#6b7280)',
                },
              }, open ? '▾' : '▸'),
              h('span', {
                style: {
                  minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  fontWeight: isCur ? 600 : 400,
                  color: g.legacy ? 'var(--dsw-alias-label-secondary,#8b8b8b)' : undefined,
                },
              }, title),
              h('span', {
                style: {
                  marginLeft: 'auto', flex: 'none', paddingLeft: '8px',
                  fontSize: '12px', color: 'var(--dsw-alias-label-tertiary,#6b7280)',
                },
              }, String(g.items.length)))
            if (!open) return head
            // 展开：组内文档（官方嵌套缩进 18px ✓）
            return h('div', { key: g.sid },
              head,
              h('div', { style: { paddingLeft: '18px' } },
                g.items.map(function (c) {
                  return h(CcvRow, { key: c.id, canvas: c, sessionId: sessionId, groupSid: g.sid, onDeleted: onDocDeleted })   // ← 组件调用 ✓
                })))
          })
          // 正文内容：回收站视图整块替换清单（返回清单的按钮在表头上，文案「←」）
          var bodyKids
          if (s.trashView) {
            bodyKids = [
              h('div', {
                key: 'trash-top',
                style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '3px 10px 6px' },
              },
                h('span', {
                  style: { flex: '1 1 auto', minWidth: 0, fontSize: '12px', color: 'var(--dsw-alias-label-tertiary,#6b7280)' },
                }, s.trashLoading ? '读取中…' : (s.trashN + ' 项 · 回收的文件会先放在这里')),
                h('button', {
                  type: 'button',
                  'data-ccv-doc-trash-empty': s.emptyAsk ? 'confirm' : 'start',
                  disabled: !s.trashN || s.emptyBusy,
                  onClick: s.emptyAsk ? doEmptyTrash : startEmpty,
                  title: '永久清空回收站',
                  style: Object.assign(ccvTrashBtnStyle(true), {
                    opacity: (!s.trashN || s.emptyBusy) ? 0.55 : 1,
                  }),
                }, s.emptyBusy ? '清空中…' : '清空回收站')),
              s.emptyAsk ? h('div', {
                key: 'trash-empty-ask',
                'data-ccv-doc-trash-empty-ask': '1',
                style: Object.assign({}, CCV_ROW_BASE, {
                  flexWrap: 'wrap', rowGap: '4px',
                  background: 'var(--dsw-alias-bg-layer-2,rgba(128,128,128,.10))',
                }),
              },
                h('span', { style: { flex: '1 1 100%', fontSize: '12px', lineHeight: 1.5 } },
                  '清空回收站？回收站里的文件会被永久删除（外部文件的原文件不受影响）'),
                s.emptyErr ? h('span', {
                  'data-ccv-doc-trash-error': 'empty',
                  style: { flex: '1 1 100%', fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-state-error-primary,#d33)' },
                }, '清空失败：' + s.emptyErr) : null,
                h('button', {
                  type: 'button', 'data-ccv-doc-trash-empty-ok': '1',
                  disabled: s.emptyBusy,
                  onClick: doEmptyTrash,
                  style: Object.assign(ccvTrashBtnStyle(true), {
                    marginLeft: 'auto', opacity: s.emptyBusy ? 0.6 : 1,
                  }),
                }, s.emptyBusy ? '清空中…' : '清空'),
                h('button', {
                  type: 'button', 'data-ccv-doc-trash-empty-cancel': '1',
                  onClick: cancelEmpty,
                  style: ccvTrashBtnStyle(false),
                }, '取消')) : null,
              s.trashErr ? h('div', {
                key: 'trash-err',
                style: { padding: '3px 10px', fontSize: '12px', color: 'var(--dsw-alias-state-error-primary,#d33)' },
              }, '读回收站失败：' + s.trashErr) : null,
              h('div', { key: 'trash-list', 'data-ccv-doc-trash-view': '1' },
                (s.trash || []).map(function (it, idx) {
                  return h(CcvTrashRow, { key: (it && it.key) || ('trash-' + idx), item: it, onDone: onTrashDone })
                })),
              !s.trashLoading && !s.trashN ? h('div', {
                key: 'trash-empty',
                'data-ccv-doc-trash-empty-state': '1',
                style: { padding: '3px 10px', fontSize: '12px', color: 'var(--dsw-alias-label-tertiary,#6b7280)' },
              }, '回收站是空的') : null,
            ]
          } else {
            bodyKids = [
              !sessionId ? h('div', { key: 'sid-warn', style: { padding: '3px 10px', fontSize: '12px', color: 'var(--dsw-alias-state-error-primary,#d33)' } },
                '⚠ 这个标签页没拿到 sessionId，点了会打不开（已记日志）') : null,
              s.err ? h('div', { key: 'list-err', style: { padding: '3px 10px', fontSize: '12px', color: 'var(--dsw-alias-state-error-primary,#d33)' } },
                '读清单失败：' + s.err) : null,
              // 官方 .note：没有内容时的说明行 ✓
              !s.loading && !model.total ? h('div', { key: 'list-empty', style: { padding: '3px 10px', fontSize: '12px', color: 'var(--dsw-alias-label-tertiary,#6b7280)' } },
                '还没有话布文档') : null,
              rows,
            ]
          }
          return h('div', {
            style: {
              boxSizing: 'border-box', height: '100%', minHeight: 0,
              display: 'flex', flexDirection: 'column',
              color: 'var(--dsw-alias-label-primary,#1a1a1a)',
              fontSize: 'var(--dsh-content-font-size-secondary,13px)',
              lineHeight: 1.5,
            },
          },
            // ── 表头（官方 .header ✓ 38px + 半像素下边线）──
            h('div', {
              style: {
                boxSizing: 'border-box', flex: 'none',
                display: 'flex', alignItems: 'center', gap: '4px',
                height: '38px', padding: '0 6px 0 16px',
                borderBottom: '.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.28))',
              },
            },
              h('button', {
                type: 'button',
                onClick: function () { if (s.trashView) { closeTrash(); return } go('home') },
                title: s.trashView ? '返回清单' : '返回功能页',
                // 官方 .tool：28×28 / 圆角 sm / 悬停才有底色 ✓
                style: {
                  width: s.trashView ? 'auto' : '28px', height: '28px', flex: 'none',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  padding: s.trashView ? '0 6px 0 2px' : '6px', lineHeight: 1,
                  background: '0 0', border: 'none', cursor: 'pointer',
                  borderRadius: 'var(--dsw-radius-sm,4px)',
                  color: 'var(--dsw-alias-label-secondary,#8b8b8b)',
                  fontSize: s.trashView ? '13px' : '15px',
                },
                onMouseEnter: function (e) {
                  try {
                    e.currentTarget.style.color = 'var(--dsw-alias-label-primary,#1a1a1a)'
                    e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))'
                  } catch (_) {}
                },
                onMouseLeave: function (e) {
                  try {
                    e.currentTarget.style.color = 'var(--dsw-alias-label-secondary,#8b8b8b)'
                    e.currentTarget.style.background = '0 0'
                  } catch (_) {}
                },
              }, s.trashView ? '← 返回清单' : '‹'),
              h('span', { style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                s.trashView ? '回收站' : '话布文档'),
              // ★ 清单标题栏右侧：🗑 回收站（N）—— 0 条时禁用/灰（2026-11-30）★
              //   回收站视图里位置换成条目数，不再重复放入口
              s.trashView
                ? h('span', {
                  style: {
                    marginLeft: 'auto', paddingRight: '4px', flex: 'none',
                    fontSize: '12px', color: 'var(--dsw-alias-label-tertiary,#6b7280)',
                  },
                }, s.trashLoading ? '读取中…' : (s.trashN + ' 项'))
                : [
                  h('span', {
                    key: 'doc-count',
                    style: {
                      marginLeft: 'auto', paddingRight: '6px', flex: 'none',
                      fontSize: '12px', color: 'var(--dsw-alias-label-tertiary,#6b7280)',
                    },
                  }, (s.loading ? '读取中…' : (model.total + ' 篇'))),
                  h('button', {
                    key: 'trash-entry',
                    type: 'button',
                    'data-ccv-doc-trash-open': '1',
                    disabled: !s.trashN,
                    onClick: openTrash,
                    title: s.trashN ? '打开回收站（恢复 / 永久删除 / 清空）' : '回收站是空的',
                    style: {
                      flex: 'none', height: '24px', padding: '0 8px',
                      display: 'inline-flex', alignItems: 'center',
                      background: '0 0',
                      border: '.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.4))',
                      borderRadius: 'var(--dsw-radius-sm,4px)',
                      color: s.trashN ? 'var(--dsw-alias-label-primary,#1a1a1a)' : 'var(--dsw-alias-label-tertiary,#6b7280)',
                      fontSize: '12px', lineHeight: '22px',
                      cursor: s.trashN ? 'pointer' : 'default',
                      opacity: s.trashN ? 1 : 0.55,
                    },
                    onMouseEnter: function (e) {
                      try { if (s.trashN) e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))' } catch (_) {}
                    },
                    onMouseLeave: function (e) {
                      try { e.currentTarget.style.background = '0 0' } catch (_) {}
                    },
                  }, '🗑 回收站（' + s.trashN + '）'),
                ]),
            // ── 正文（官方 .body ✓ 内缩 8px，行自己带 5px 10px 内距）──
            h('div', {
              style: {
                flex: 'auto', minHeight: 0, overflow: 'auto',
                marginRight: '2px', padding: '8px 0 8px 8px',
                scrollbarGutter: 'stable',
              },
            }, bodyKids))
    }

    // ─── 预取：进标签页就拉清单（不等点开二级页）—— 由壳的 ccvPrefetchAll 调用 ───
    //   换会话那 10 秒里请求会排在队尾，所以在安静的时候先把它拿下来。
    function ccvDocsPrefetch() {
      ccvFetchGroups(false).then(function (r) {
        if (r.cached) return
        ccvLog('清单预取 ' + r.ms + 'ms' + (r.err ? (' ✗ ' + r.err) : ' ✓'))
      })
    }

    // ─── 功能自注册（壳只查表；卡片的 key/view 都是 'docs'）───
    ccvRegisterFeature({
      id: 'docs',
      view: CcvDocsView,
      card: {
        order: 10,
        view: 'docs',
        icon: '📄',
        title: '话布文档',
        desc: 'markdown：可编辑 · 自动保存 · 撤销重做 · 划词问 AI',
      },
      prefetch: ccvDocsPrefetch,
    })
