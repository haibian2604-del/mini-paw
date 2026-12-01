# 一级资料库与 Agent 工作目录开发计划

> 实施时使用 superpowers:subagent-driven-development 或 superpowers:executing-plans，按复选框交付。

**Goal**　将资料库调整为一级文件夹，扩大资料阅读区，并使 Agent 每次任务直接绑定一个一级目录。

**Architecture**　保留现有资料库根记录作为「未分类」的存储归属，新增「全部资料」作为界面聚合视图。以一次增量迁移提升旧子目录，保留文件夹与文档 ID。资料页复用现有检索、预览及外发确认组件，Agent 继续通过后端校验任务范围。

**Tech Stack**　FastAPI、SQLite、uv，React、TypeScript、shadcn/ui、Tailwind CSS、pnpm。

**Spec**　[PRD](../../product/mini-paw-prd.md) 与本轮确认的四项要求。此计划更新[原文件夹计划](2026-11-29-document-folders-agent-workspace.md)中的目录层级和交互规则。

## Global Constraints

- 生产数据只允许「系统根 → 一级文件夹 → 资料」。文件夹与文件仍使用逻辑归属，资料操作通过现有本机存储层处理。
- 「全部资料」展示所有活跃资料和待归档文件。「未分类」只展示根目录资料及待归档文件。命名文件夹只展示分配给它的资料。
- 文档预览、搜索、状态和标签筛选、扫描导入、回收恢复、最多四份选材及简报／Chat 交接延用现有流程。
- Agent 只可把真实一级文件夹设为工作目录。现有无目录手动选材入口仍可使用。资料外发及文件变更仍须分别确认。
- 历史路径按快照展示。迁移保留原 ID、资料版本、标签、岗位及历史引用。

## Review Focus

1. 同名、长名称及多层旧目录提升后仍能区分，文档和回收站归属保持准确。由 Task 1 验证。
2. 移动资料到已有同名文件的目录时应提示冲突，原位置及所选片段不受影响。由 Task 1、2 验证。
3. 在「全部资料」上传时目标应明确为「未分类」，扫描文件只出现在全库与未分类。由 Task 2 验证。
4. 跨文件夹切换后已选项仍可查看和移除，抽屉可用键盘打开与关闭。由 Task 2 验证。
5. 旧任务的递归范围可能因提升目录而改变，执行前应要求重新规划，历史应可回查。由 Task 3 验证。

## Task 1 · 数据迁移、一级限制与资料移动

**文件**　新增 `server/storage/migrations/028_flat_document_folders.sql`（实施时复查序号）。修改 `server/documents/folders.py`、`catalog.py`，扩展 `tests/test_document_folders.py` 及最新迁移版本断言。

**接口**　文件夹 POST 可省略 parent_id，已有客户端提交根 ID 仍有效。POST 或 PATCH 指向非根父目录返回 422。文件夹 PATCH 用于改名。资料 `PATCH /api/documents/{id}` 新增可选 folder_id，使用根 ID 代表未分类，可与现有可用字段一并更新。同名返回 409，未知目标返回 404。

- [ ] 增加迁移测试。构造「项目 → 会议 → 纪要」及现有一级「项目 · 会议」，核对提升后名称唯一、都在根下，正常资料和回收站资料仍指向原 ID。覆盖 60 字符上限、不同分支同名和重复启动。
- [ ] 增加 API 测试。断言拒绝嵌套、允许改名和移动资料，409 时资料的原目录、版本、标签均保持，两个并发移动不能占用同一目录同名。运行 `uv run pytest tests/test_document_folders.py` 确认新用例按预期失败。
- [ ] 迁移先读取原路径再统一提升。用「父目录 · 子目录」形式保留路径辨识度，固定按旧路径和 ID 顺序分配。重名追加可用编号，截断时为后缀预留长度，各级引用使用原 ID。升级与版本号沿用现有事务和备份机制。
- [ ] 在服务端限制一级父目录。移动资料以写事务检查目标及显示名，复用 `name_taken`，保留文件路径和活跃版本。验证直接请求与页面路径使用同一规则。
- [ ] 运行文件夹测试及全量 pytest。核对迁移版本断言，按仓库规则提交本阶段文件。

## Task 2 · 双栏资料页与本轮选材抽屉

**文件**　修改 `web/src/features/documents/DocumentsPage.tsx`、`DocumentsPage.test.tsx`。按需调整 `web/src/index.css`，复用 `web/src/components/ui/dialog.tsx`。

**接口**　沿用 DocumentsPage 的 preview 和 onContinue。界面筛选值用 all 表示聚合，实际 API 写入时用根 ID 或真实文件夹 ID。使用现有资料 PATCH 移动文件。选材继续按现有唯一文件标识保存，显示名称可相同。

- [ ] 增加页面用例。断言聚合、未分类、命名目录三类列表与计数正确，目录内上传目标正确，移动失败保留当前行，同名资料跨目录选材仍能区分。执行 `pnpm --dir web exec vitest run src/features/documents` 验证新增断言先失败。
- [ ] 左栏显示「全部资料」「未分类」和自建目录，提供新建、改名、删除空目录。移除树缩进与移动文件夹操作。右栏以当前目录名为主标题，集中搜索、筛选、添加文件及逐条移动资料，点击文件展开现有内容或片段。全库与未分类上传落入根目录。
- [ ] 用右上角「本轮选材 N/4」打开右侧抽屉。关闭和切换文件夹均保留当前选材。继续按钮进入独立的片段确认，确认前沿用原外发边界。窄屏使用目录选择器，抽屉宽度适配视口。回收站跟随当前筛选，聚合视图查看全库回收记录。
- [ ] 重跑资料页测试和前端构建。浏览器验证 1440px 和 375px、键盘焦点、长文件名、跨目录选材、确认返回与回收恢复。通过后提交。

## Task 3 · Agent 目录选择与旧任务

**文件**　修改 `server/tasks/routes.py`、`server/documents/workspace.py`、`web/src/features/tasks/TaskPage.tsx`、`taskFlow.ts`、`api.ts`，扩展 `tests/test_workspace.py`、`TaskPage.test.tsx`、`taskFlow.test.ts`。

**接口**　建议及规划请求只使用一级 folder_id。旧字段 include_descendants=false 可接受，true 返回 422。根 ID 返回 422，未知 ID 返回 404。旧的递归或绑定根目录的待执行任务返回 409，提示重新选择工作目录并规划。历史序列化保留快照。

- [ ] 增加用例覆盖一级范围、根或递归请求失败、旧待执行任务需重规划、一级旧任务仍能按原引用复核、资料移动后不得继续使用旧确认。验证历史目录路径仍可读，并测试页面没有「包含子文件夹」开关及已失效的预填目录会清空。
- [ ] 运行 `uv run pytest tests/test_workspace.py tests/test_tasks.py` 和 `pnpm --dir web exec vitest run src/features/tasks`，确认新增断言先失败。
- [ ] 服务端复用现有范围校验，前端发送单目录并清理递归选择状态。重新发起旧任务时沿用目标，要求用户确认新的资料范围。确认后由当前一级目录决定读取和写入目标。
- [ ] 重跑目标测试，执行全量 pytest、Vitest 和前端构建。用升级后的测试副本验证「建目录 → 导入／移动 → 确认片段 → Agent 执行 → 审阅文件变更」。把浏览器、假模型及可用的真实模型证据记入验收记录，通过后提交。

实施取值包括「全部资料」为全库聚合、聚合上传归入「未分类」、旧递归任务重规划。这些规则用于让历史可读且新操作的实际范围可核对。
