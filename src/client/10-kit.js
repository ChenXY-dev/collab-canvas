    // ══════════════════════════════════════════════════════════════════
    //  客户端壳 · 通用 UI 件（src/client/10-kit.js）
    //
    //  CcvTabGlyph / CCV_ROW_BASE / ccvGuideColumn / CcvEntry / CcvErrorBoundary。
    //  首页与两个功能都用这几个 —— 它们是"外观件"，不含业务、不碰任何端点。
    //  CcvRow（文档清单行）与 CcvFileGlyph 属于话布文档功能，不在这里。
    //
    //  ⚠️ 本文件是**零件**：没有模块包装；被拼进唯一那个 factory 闭包。
    // ══════════════════════════════════════════════════════════════════

      function CcvTabGlyph(props) {
        var size = (props && props.size) ? props.size : 16
        return h('svg', {
          width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.6,
          strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
        },
          h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 3 }),
          h('path', { d: 'M7.5 9.5h9M7.5 13h6' }))
      }

      // ★ 清单每一行 = 官方文件树的行样式（2026-10-24 主人要求）★
      //   出处：sidebar-files/lib/client.js 的 FilesBody.module.css ✓ 逐条照抄：
      //     .row  width:100%; min-width:0; color:inherit; font:inherit; text-align:left;
      //           border-radius:var(--dsw-radius-md); cursor:pointer;
      //           background:0 0; border:0; align-items:center; gap:6px;
      //           padding:5px 10px; display:flex
      //     .row:hover  background:var(--dsw-alias-interactive-bg-hover)
      //     .icon  color:var(--dsw-alias-label-tertiary); flex:none   ← 16px svg
      //     .name  white-space:nowrap; text-overflow:ellipsis; min-width:0; overflow:hidden
      //   ⚠️ **不是卡片** ✗ —— 没有边框、没有圆角边框、没有第二行路径 ✓
      //      路径挪到 title（悬停才看）✓ 与文件树一致 ✓
      var CCV_ROW_BASE = {
        width: '100%', minWidth: 0,
        display: 'flex', alignItems: 'center', gap: '6px',
        padding: '5px 10px', textAlign: 'left',
        font: 'inherit',
        color: 'inherit',
        background: '0 0', border: 0,
        borderRadius: 'var(--dsw-radius-md,6px)',
        boxSizing: 'border-box',
      }

      // ★ 视觉风格 = 照抄官方「开始」页（2026-10-24 主人要求）★
      //   主人原话：「话布选功能的页面风格跟开始页保持一致」
      //   出处：@deepseek-ai/dsh-client-ui-sidebar-right/lib/client.js 里的
      //         GuideBody.module.css —— 我把它的关键值原样搬过来 ✓
      //     · 容器：flex 纵向 **居中**（justify-content:center / align-items:center）
      //             gap 14px / min-height 100% / padding 0 24px
      //             末尾再来一个 **flex:0 10% 的占位**（官方 .guide:after ✓ 视觉重心略上）
      //     · 卡片：宽 **380px**（max-width 100%）/ min-height 56px / padding 14px 20px
      //             display:flex / align-items:center / gap:14px / text-align:left
      //             background: var(--dsw-alias-bg-layer-1)
      //             border: **.5px** solid var(--dsw-alias-border-l3)  ← 半像素是官方的做法
      //             border-radius: var(--dsw-radius-xl)
      //             hover → var(--dsw-alias-interactive-bg-hover)
      //     · 图标：26×26 / flex:none / color var(--dsw-alias-label-secondary)
      //     · 标题：**14px** / line-height 1.4 / 不换行 + 省略号
      //     · 描述：**11px** / 不换行 + 省略号 / color var(--dsw-alias-label-tertiary)
      //   ⚠️ 这几个 token（border-l3 / label-tertiary / interactive-bg-hover /
      //      radius-xl / static-neutral-*）**不在主题目录**里 ✓
      //      但官方自己就在用 ✓ 截图里也渲染正常 ✓
      //      → 照用，但都带兜底值 ✓（拿不到也不会变成透明/黑色 ✗）
      var CCV_GUIDE_MAXW = 380
      var CCV_ENTRY_BASE = {
        boxSizing: 'border-box',
        width: CCV_GUIDE_MAXW + 'px',
        maxWidth: '100%',
        minHeight: '56px',
        display: 'flex',
        alignItems: 'center',
        gap: '14px',
        padding: '14px 20px',
        textAlign: 'left',
        // font: inherit（官方写法）→ 这里显式给一遍，免得被默认 UA 字体覆盖
        fontFamily: 'inherit',
        color: 'var(--dsw-alias-label-primary,#1a1a1a)',
        background: 'var(--dsw-alias-bg-layer-1,rgba(255,255,255,.04))',
        border: '.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.28))',
        borderRadius: 'var(--dsw-radius-xl,12px)',
      }
      var CCV_ENTRY_ICON = {
        width: '26px', height: '26px', flex: 'none',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: 'var(--dsw-alias-label-secondary,#8b8b8b)',
      }
      var CCV_ENTRY_TEXT = {
        display: 'flex', flexDirection: 'column', flex: '1 1 auto',
        gap: '3px', minWidth: 0,
      }
      var CCV_ENTRY_TITLE = {
        fontSize: '14px', lineHeight: 1.4,
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      }
      var CCV_ENTRY_DESC = {
        fontSize: '11px', lineHeight: 1.4,
        color: 'var(--dsw-alias-label-tertiary,#6b7280)',
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      }
      // 官方 hover 底色（拿不到就退回 bg-layer-2 ✓）
      var CCV_ENTRY_HOVER_BG = 'var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,rgba(128,128,128,.12)))'
      // 居中的纵向容器（照官方 .guide ✓）
      function ccvGuideColumn(children) {
        return h('div', {
          style: {
            boxSizing: 'border-box',
            display: 'flex', flexDirection: 'column',
            justifyContent: 'center', alignItems: 'center',
            gap: '14px', minHeight: '100%', height: '100%',
            padding: '0 24px', overflow: 'auto',
          },
        },
          children,
          // 官方 .guide:after { flex: 0 10% } ✓ 视觉重心略上（照抄 ✓）
          h('div', { style: { flex: '0 10%', minHeight: 0 } }))
      }

      // ★ 功能入口卡（一级页用）—— 结构照官方 guide 的 entry ★
      function CcvEntry(props) {
        var hover = React.useState(false)      // ← 组件顶层 ✓
        var hv = hover[0], setHv = hover[1]
        var e = props.entry || {}
        return h('div', {
          onClick: e.disabled ? undefined : e.onClick,
          onMouseEnter: e.disabled ? undefined : function () { setHv(true) },
          onMouseLeave: e.disabled ? undefined : function () { setHv(false) },
          title: e.hint || '',
          role: 'button',
          style: Object.assign({}, CCV_ENTRY_BASE, {
            cursor: e.disabled ? 'default' : 'pointer',
            opacity: e.disabled ? 0.55 : 1,
            background: (!e.disabled && hv) ? CCV_ENTRY_HOVER_BG : CCV_ENTRY_BASE.background,
          }),
        },
          h('div', { style: CCV_ENTRY_ICON }, e.icon || '·'),
          h('div', { style: CCV_ENTRY_TEXT },
            h('div', { style: CCV_ENTRY_TITLE }, e.title || ''),
            h('div', { style: CCV_ENTRY_DESC }, e.desc || '')),
          // 官方 entry 右侧没有箭头 ✗ —— 但"能点进去"这件事要有提示 ✓
          //   用小号 chevron，颜色跟描述同级 ✓ 不抢眼 ✓
          e.disabled
            ? h('div', { style: { fontSize: '11px', flex: 'none', color: 'var(--dsw-alias-label-tertiary,#6b7280)' } }, '规划中')
            : h('div', { style: { fontSize: '15px', flex: 'none', color: 'var(--dsw-alias-label-secondary,#8b8b8b)' } }, '›'))
      }

      // ★ 错误边界（2026-10-23 加，10-24 挪到外面）★
      //   上一次标签页纯空白 ✗ —— 里面一点线索都没有 ✓ 查了半天 ✓
      //   有了它：组件崩了会显示"这里出错了：<原因>"✗ 而不是空白 ✓
      //   ⚠️ React 里**只有 class 组件能做错误边界** ✗ 函数组件做不了 ✓
      //      （要 static getDerivedStateFromError / componentDidCatch ✓）
      //   ⚠️ 拿不到 React.Component → 跳过边界 ✓（不能因此再崩一次 ✗）
      var CcvErrorBoundary = null
      try {
        if (React.Component) {
          CcvErrorBoundary = class extends React.Component {
            constructor(p) { super(p); this.state = { err: null } }
            static getDerivedStateFromError(e) { return { err: e } }
            componentDidCatch(e) {
              try { ccvLog('话布标签页渲染出错: ' + ((e && e.message) || e)) } catch (_) {}
            }
            render() {
              if (this.state && this.state.err) {
                return h('div', { style: { padding: '14px', fontSize: '13px', color: 'var(--dsw-alias-state-error-primary,#d33)', wordBreak: 'break-word' } },
                  '话布标签页出错了：' + ((this.state.err && this.state.err.message) || String(this.state.err)),
                  h('div', { style: { marginTop: '6px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary,#6b7280)' } },
                    '（详情见 %TEMP%\\ccv-selbar.log）'))
              }
              return this.props.children
            }
          }
        }
      } catch (e) { ccvLog('错误边界创建失败（跳过）: ' + (e && e.message)); CcvErrorBoundary = null }