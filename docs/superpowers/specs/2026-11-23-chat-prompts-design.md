# AI 对话与 Prompt 模板设计

日期：2026-11-23。范围方向已确认，以下细节为供开发评审的默认方案。

## 目标与边界

在单人本机工作站中完成创建会话、多轮文字对话、确认资料后提问、回查历史及复用 Prompt 模板。复用现有单模型设置、资料预览和 SSE 协议。Skills 首次交付采用预设步骤与提示词编排，位于后续批次。

## 用户流程

从 AI 对话新建会话，可选择一份 Prompt 模板作为第一条消息草稿。用户可以编辑主题与正文，选取最多四份资料并确认每份最多 4,000 字符的片段，再发送。输出开始后提供停止，成功后将本轮完整消息保存在会话内。刷新页面能够回查和继续。

历史模型上下文只选取最近十个成功轮次，每条用户消息最多 4,000 字符，模板正文同样最多 4,000 字符。超过上限时界面明确提示范围。来源片段只作为当前请求的附加材料，不持久化原文、不自动附入下一轮。用户重新选择时重新确认。会话消息中用户自己粘贴的文字会随消息存储，正文输入处提供这一区别的提示。

保留历史助手输出用于上下文时也会再次发送由资料推导出的结果。首次使用和带资料发送前在确认区域说明「会话消息可能作为后续对话上下文发送，原始资料片段仅用于本轮」，用户可通过新建会话隔离上下文。

## 数据与 API

沿用 SQLite 迁移，新增连续编号的 003_chat.sql 与 004_prompts.sql。会话与轮次、模板分别存储，所有记录时间使用 UTC。会话以创建时的固定默认标题「新对话」开始，用户可编辑标题。

- chat_sessions 保存 id、title、created_at、updated_at。
- chat_turns 保存 id、session_id、request_id、user_text、assistant_text、status、error_code、model_id、source_names_json、created_at、finished_at。同一会话的 request_id 唯一，用于断线后判断原请求是否已接收。资料片段只在生成内存中存在。状态为 running、completed、failed、cancelled，只有 completed 轮次纳入下一轮上下文。
- prompt_templates 保存 id、name、content、tags_json、created_at、updated_at。修改模板不会改变已经发出的会话消息。

| 接口 | 合约 |
| --- | --- |
| GET、POST /api/chat/sessions | 列出会话或创建会话。POST 接收 title，默认「新对话」。 |
| GET、PATCH /api/chat/sessions/{id} | 读取会话及轮次，或只修改 title。 |
| POST /api/chat/sessions/{id}/stream | 接收 request_id、text、sources。sources 使用 ConfirmedSource 的 source_id、name、text，服务端校验最多四份且片段最多 4,000 字符。 |
| GET、POST /api/prompts | 列表可按 q 过滤名称或标签。POST 接收 name、content、tags。 |
| PATCH、DELETE /api/prompts/{id} | 编辑字段或删除模板。删除确认后进行，已使用该模板的会话仍可回查。 |

生成事件复用 started {id}、delta {text}、completed {id}、error {id,code,message}，id 为轮次 ID。新请求先检查模型配置、会话存在和已有生成名额，再写入 running 轮次。重复 request_id 返回 409 及已有轮次标识供页面回查，不启动第二个模型请求。失败后显式重试使用新的 request_id。

发送时读取模型配置快照，使用现有 90 秒总时限、32,000 字符输出限制与共享单生成名额。取消时保留已输入问题并将轮次标记 cancelled；部分输出仅保留在当页以便阅读，历史记录不把它当作成功回答。重启将遗留 running 标记 failed，错误为 interrupted。断流后先回查轮次状态，再让用户决定重试。

## 模块与状态

后端放在 server/chat 与 server/prompts，模型、文件解析、设置及生成保护复用现有模块。前端放在 web/src/features/chat 与 web/src/features/prompts。新建会话、列表、详情和模板选择通过现有导航进入，预览模式只使用示例且不请求真实业务接口。

生成中保留用户输入与片段，失败后可编辑重试，生成结束后才激活下一次发送。会话切换和离开时提示当前输出将停止，确认后取消请求。启动时恢复 running 的逻辑与简报恢复在同一应用启动阶段调用。Markdown 输出沿用安全预览规则，禁用原始 HTML 和自动远程资源加载。接口保留本机 Host、Origin 与请求体限制。

## 验收

1. 两轮成功提问中第二轮包含第一轮消息；超过十轮时只附最近十个成功轮次，并在页面提示。
2. 失败、取消和中断轮次不会混入后续上下文；重复提交同一个 request_id 不会重复调用模型。
3. 资料片段只进入当前请求且不写数据库，后续请求不会自动附原片段；用户能理解历史输出仍属于对话上下文。
4. 模板创建、检索、编辑、删除和带入草稿可用；编辑后保存不会重写旧消息。
5. 使用真实配置的模型走完普通多轮、带资料确认、停止、回查和重启恢复。测试使用合成材料。
