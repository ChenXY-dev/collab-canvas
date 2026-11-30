会话：doc-dev
时间：2026/11/30 19:21:04
分支：main
HEAD：42938e0 fix(回收站): 文案改「回收」+ 恢复后回到原分组（不再掉进未归属）

## 这次做了什么
回收站两件事：① 删除确认的措辞从「删除」改成「回收」（文件是进回收站，不是真删）；
② 恢复时把文档放回它原来所属的会话组（之前会掉进「未归属」）。

## 改了哪些文件
- `src/features/doc-canvas/05-mutations.js`（删除时记 sess、恢复时插回会话 ids）
- `src/features/doc-canvas/09-http.js`（响应加 sessRestored）
- `src/client/features/doc-canvas.js`（文案、恢复提示）
- `tools/test-doc-trash.cjs`（+50 条）
- `tools/test-doc-delete.cjs`（1 行旧文案断言）
- `dist/host.js`（构建产物）

## 测试
`node tools/test-all.cjs`

```
32 份测试：32 通过 / 0 失败
断言合计：2,966 通过 / 0 失败
```

## 需要重启宿主吗
是（改了 host 的 HTTP 响应与删除逻辑；不重启新代码不生效）

## 风险 / 回滚点
- **数据风险**：删除会把 md 移到 `canvas-docs/.trash/<时间戳>/`，恢复要把文件搬回原位
  → 已覆盖"同名冲突自动加 -恢复1"、"恢复失败不注销"的测试
- **兼容性**：历史条目（manifest 里没有 sess）恢复后仍进未归属，接口返回 `sessRestored:false`（不瞎猜）
- 回滚：`git revert 42938e0` → 重建 host → 部署 → 重启
  ⚠️ 回滚前先确认回收站里没有尚未恢复的文件（旧代码不认新 manifest 的 sess 字段，但能读 manifest）

## 给总监的验收建议
1. 删一篇 canvas-docs 里的文档 → 确认条按钮是「回收」→ 回收站里出现
2. 回收站点「恢复」→ 文档回到**原来那个会话组**（不是未归属）
3. 删一篇外部导入的文档 → 回收站标签显示「外部」→ 永久删除后去文件夹确认原文件还在
4. 真 HTTP 抽查：`GET /api/canvas/trash` 返回条目数正确
