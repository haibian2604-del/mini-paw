# 随记开发计划

> 实施时使用 superpowers:executing-plans 或 superpowers:subagent-driven-development 逐项交付。

**目标**　用户从工作台随手记录文字，之后在随记页搜索、阅读、编辑或删除。

**架构**　使用现有 FastAPI 与本地 SQLite 保存独立笔记。React 随记页与工作台复用同一个编辑弹窗，通过现有本机 API 读写。

**技术栈**　Python、FastAPI、SQLite、uv，React、TypeScript、shadcn/ui、Tailwind CSS、pnpm。

**需求依据**　[PRD](../../product/mini-paw-prd.md#随记) 与两轮确认的五项产品选择。

## 范围与交互

- 「工作区 → 随记」入口使用 `#/notes`，提供列表、搜索、新建、编辑、删除与 Markdown 阅读。工作台快捷操作区新增「快速记录」，点击直接打开新建弹窗。
- 标题可选，正文填写后即可保存。输入上限拟定为标题 120 字符、正文 20,000 字符。标题去除首尾空白，正文保留 Markdown 空格和缩进，纯空白正文返回校验错误。无标题时列表使用正文首个非空行的前 80 个字符作为摘要。
- 保存成功后关闭弹窗、显示反馈并刷新当前列表。提交期间禁用重复提交，失败时保留输入并提示重试。编辑内容变化后，关闭按钮、Escape 和站内离开操作均需确认是否丢弃，浏览器关闭与刷新使用原生离开提示。确认继续编辑时保留现有输入。
- 列表按最近更新时间降序，时间相同时按 ID 稳定排序。搜索匹配标题或正文，允许中文，百分号与下划线按普通字符匹配。新增或修改后按当前搜索词更新列表。
- 删除逐条执行，对话框展示标题或摘要，确认后移除。失败时条目留在列表，供用户重试。笔记默认长期保留，重启可回查。
- 预览模式展示示例数据。阅读区使用项目已有 Markdown 渲染方式，忽略原始 HTML。远程图片以替代文字呈现，以便预览的网络请求仍限于本机 API。随记内容存放在本机数据库。

## 存储与接口

`notes` 表含 `id`（UUID）、`title`（可空）、`body`、`created_at`、`updated_at`，时间为 UTC，沿用短事务和迁移备份。列表返回 NoteSummary（id、title、excerpt、updated_at），详情 Note 返回 id、title、body、created_at、updated_at。请求采用 NoteInput（title、body）。

| 接口 | 契约 |
| --- | --- |
| GET /api/notes?q=&limit=&offset= | 200，{items: NoteSummary[], next_offset: number 或 null}。q 最大 200 字符，默认每批 30 条，limit 取 1–100，offset 为非负整数 |
| GET /api/notes/{id} | 200，Note |
| POST /api/notes | NoteInput，201，Note |
| PUT /api/notes/{id} | NoteInput，200，Note |
| DELETE /api/notes/{id} | 204，空响应 |

服务端对 ID、分页和内容校验。无效输入 422，记录不存在 404。复用项目错误结构、绑定地址与 Host/Origin 校验，响应使用 `Cache-Control: no-store`。列表按参数绑定查询，不将搜索词拼入 SQL。切换搜索词后从第一页加载，前端丢弃旧查询的迟到响应。

## 开发任务

### Task 1 · 本地存储与笔记 API

**文件**　新增 `server/notes/__init__.py`、`server/notes/routes.py`、`tests/test_notes.py` 及下一编号迁移，当前拟为 `server/storage/migrations/021_notes.sql`。修改 `server/app.py` 和断言最新迁移版本的测试。

- [ ] 用测试客户端覆盖无标题创建、中文与字面搜索、正文缩进、更新时间排序、分页、删除、校验和重启回查。以 v20 数据库验证迁移保留原记录和备份。
- [ ] 运行 `uv run pytest tests/test_notes.py`，确认新增功能缺失时测试失败。
- [ ] 完成迁移和接口，接入路由及 no-store。用 `rg -n 'user_version.*== 20' tests` 定位并更新仅用于断言最新版本的检查。
- [ ] 执行 `uv run pytest`，通过后提交本任务文件。

### Task 2 · 随记页与工作台快捷入口

**文件**　新增 `web/src/features/notes/api.ts`、`NotesPage.tsx`、`NoteEditor.tsx` 及相关测试。修改 `web/src/App.tsx`、`web/src/features/workspace/navigation.ts`、`web/src/features/dashboard/Dashboard.tsx`。

- [ ] 增加页面或控制器测试，覆盖保存失败保留草稿、取消丢弃、删除确认、搜索切换的迟到响应，以及预览零请求。运行 `pnpm --dir web exec vitest run src/features/notes`，确认新增行为缺失时测试失败。
- [ ] 接入列表、Markdown 阅读和共用弹窗，复用现有 Dialog、Input、Textarea 和按钮。让工作台快速记录使用同一个创建请求，随记页进入时可回查保存结果。
- [ ] 运行 `pnpm --dir web exec vitest run` 和 `pnpm --dir web build`。浏览器走完工作台无标题新建、侧栏回查、中文搜索、编辑、取消丢弃、刷新后可见、取消删除与确认删除。检查窄屏、键盘、保存失败反馈及 Markdown 预览。
- [ ] 记录结果到 `docs/testing/2026-11-27-quick-notes-acceptance.md`，通过后提交相关文件。
