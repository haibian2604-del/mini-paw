# GitHub 个人工作区开发计划

> 实施时使用 superpowers:executing-plans 或 superpowers:subagent-driven-development 逐项交付，复选框用于跟踪开发进度。当前交付为方案文档。

**目标**　用户在个人工作站查看 GitHub 仓库、个人通知、Issue、PR 和 Stars，关注重点仓库变化并维护本地处理状态及收藏备注。

**架构**　新增 server/github/ 负责单账号连接、macOS 钥匙串、官方 REST 查询、账号隔离缓存及本地已读。复用现有 SQLite、httpx、仓库追踪和收藏交互。前端增加 GitHub 工作区，平台与集成负责凭据管理，工作台与消息流使用同一份同步结果。

**技术栈**　Python、FastAPI、SQLite、httpx、uv，React、TypeScript、shadcn/ui、Tailwind CSS、pnpm。实施时通过 uv 添加 keyring，显式使用 macOS Keychain 后端。[keyring 官方文档](https://keyring.readthedocs.io/en/latest/)

**需求依据**　[PRD](../../product/mini-paw-prd.md#github-个人工作区)、本次两轮已确认的 Q1–Q7，以及 [后续功能总计划 N2](2026-11-23-next-features.md)。

## 一、已确认范围

| 功能 | 用户可完成的操作 |
| --- | --- |
| 仓库 | 查看自己拥有、参与协作及已授权的私有仓库，选择重点关注对象 |
| 通知 | 查看 @提及、Issue 更新、PR 审阅请求等个人通知，跳转原文 |
| 仓库动态 | 查看重点仓库的近期提交、已合并 PR 与 Release |
| Issue | 按我创建、分配给我、提到我及仓库、状态筛选，打开 GitHub 原文处理 |
| PR | 查看我创建、等待我审阅的 PR，按仓库和状态筛选，跳转处理 |
| Stars | 读取 GitHub Stars，维护本地标签、备注及重点追踪标记，热榜仓库可加入本地收藏 |
| 账号 | 一个 GitHub 账号，classic PAT，macOS 钥匙串保存，支持测试、更换和解绑 |
| 刷新 | 打开页面刷新，前台每 5 分钟更新，可手动刷新，显示同步时间与缓存状态 |
| 已读 | 本机保存「本地已读」，同时显示 GitHub 返回的未读状态 |
| 入口 | 连接与动态下增加 GitHub，含概览、仓库、通知、Issue、PR、Stars，平台与集成管理授权，工作台显示待处理摘要 |

首版 GitHub 上游操作均为查询。Issue 和 PR 的创建、评论、关闭、合并及 Star 状态变更通过用户打开 GitHub 页面完成。本地收藏和本地已读写入工作站数据库。

## 二、当前基础与规划取值

现有 server/trending/tracking.py 通过匿名请求读取最多 12 个本地追踪仓库，每个仓库最近三条 Commit、三条 Release。收藏已支持本地标签和备注，平台与集成及工作台跨平台摘要仍需接线。

本方案补齐以下实施取值，作为开发与验收依据。

- 继续保留最多 12 个重点仓库。现有匿名公开追踪列表与账号私有追踪隔离保存，在 GitHub 仓库页共同展示并按仓库 ID 去重。总计最多 12 个，取消操作更新所属列表。账号解绑后公开匿名追踪仍可使用。
- 通知和仓库动态默认展示最近 30 天，Issue、PR 默认展示未关闭项，可切换已关闭或全部。Stars 和仓库列表支持分页。默认每页 50，最大 100，搜索最多访问上游允许的 1000 条，达到限制时提示缩小仓库、状态或时间范围。[GitHub 搜索说明](https://docs.github.com/en/rest/search/search)
- 页面按视图和筛选条件加载，刷新当前可见分页。概览刷新通知第一页、待审阅 PR 和分配给我的 Issue 第一页、重点仓库动态。Stars 刷新当前页，用户通过「加载更多」读取后续页。页面明确显示分页、缓存范围及是否为部分结果。
- 每个重点仓库读取最近三条 Commit、Release 和 merged PR，动态卡片标为「近期动态」，按 30 天窗口筛选。最多取最近更新的 100 条 closed PR 后筛选 merged_at，仍存在后续页时标注「部分结果」并提供原仓库入口。
- 本地已读记录 last_seen_updated_at。远端线程 updated_at 更新后再次进入本地未读。首次读到的通知默认本地未读。工作台展示「已同步范围内未处理」数量，按通知线程去重，Issue 和 PR 分别作为待办分类显示。
- GitHub 查询结果用于本地展示。AI 总结若后续接入，另行走材料预览与当次确认流程。

## 三、授权与凭据

GitHub 通知 REST 接口当前要求 classic PAT，支持 notifications 或 repo scope。私有仓库访问使用 repo，该 scope 同时授予仓库读写能力。界面应在保存前明确展示实际授权范围，建议用户创建带有效期的专用 classic PAT，所需范围为 repo 与 notifications。组织策略、SSO 或账号本身的权限可能进一步限制访问。[通知权限说明](https://docs.github.com/en/rest/activity/notifications)、[scope 说明](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps)

- POST 测试仅使用本次候选 token，读取 /user、scope 响应头和通知第一页。返回登录名、账号 ID、能力结果及脱敏错误。只有保存连接时写入钥匙串，且服务端重新校验。
- SQLite 仅保存 keychain_ref 和账号元数据。token 通过 JSON 请求体传入后端，使用 SecretStr 输入字段，响应、日志及错误均排除 token。现有 Host/Origin 与请求体限制继续适用。
- 每次保存使用新的 connection_id 和 keychain_ref。先在凭据引用表登记候选项，再写入候选钥匙串项，最后原子切换连接并清理旧账号缓存。数据库失败时移除候选项，保留原连接。成功后清理旧钥匙串项，失败则记录待清理引用并提供重试。服务启动按凭据引用表重试清理未激活的专用钥匙串项，成功后移除引用记录。
- 显式指定 macOS Keychain 后端，钥匙串锁定、访问被拒或服务不可用时显示重试提示。凭据保存失败时原连接保持有效。实际 Python 运行环境对钥匙串的访问由本机验收确认。
- 解绑先使当前连接失效、阻止缓存回写，清理该 connection_id 的缓存、本地已读、私有仓库追踪和账号备注，再删除钥匙串项。清理失败时显示待清理并允许重试。解绑界面说明数据清理范围，用户此前主动保存的公开书签和匿名公开追踪继续保留。
- 更换 PAT 后重新生成 connection_id，即使仍是同一账号也重新同步授权数据。每轮同步捕获 connection_id，写入前再核对当前连接，避免旧请求在换号或解绑后回填数据。

## 四、上游接口映射

固定访问 https://api.github.com，请求指定 X-GitHub-Api-Version 为 2026-03-10，接收上游分页 Link、重定向和 subject URL 时验证 HTTPS、主机及允许的接口路径，凭据仅发往该固定主机。外链仅允许经过校验的 https://github.com URL。

| 需求 | 上游 REST 与参数 |
| --- | --- |
| 账号校验 | GET /user，读取账号稳定 ID、login、avatar_url、html_url |
| 账号仓库 | GET /user/repos，affiliation 为 owner,collaborator,organization_member，visibility=all，sort=updated |
| 通知 | GET /notifications，all=true，since 为窗口起点，按线程 ID 保存 subject、reason、unread、updated_at |
| 个人 Issue | GET /search/issues，服务端组合 is:issue 与 author:login、assignee:login 或 mentions:login，以及 state/repo 条件 |
| 个人 PR | GET /search/issues，is:pr 与 author:login 或 review-requested:login，sort=updated、order=desc |
| 重点仓库动态 | GET /repos/{owner}/{repo}/commits、releases、pulls，PR 使用 state=closed、sort=updated、direction=desc 后检查 merged_at |
| Stars | GET /user/starred，sort=created、direction=desc，读取仓库 ID 和元数据 |

Issue 与 PR 搜索明确使用 is:issue/is:pr 区分。查询条件由服务端白名单字段构造，仓库条件必须是已授权列表或现有公开追踪对象。通知 subject 为 API 地址时，通过已允许的 Issue/PR/Commit 查询解析 html_url，无法解析时退回该仓库的 GitHub 页面。Stars 页面展示已同步的 Star 记录，Star 本身与仓库订阅分别管理。[仓库接口](https://docs.github.com/en/rest/repos/repos#list-repositories-for-the-authenticated-user)、[Issue 说明](https://docs.github.com/en/rest/issues/issues)、[PR 接口](https://docs.github.com/en/rest/pulls/pulls)、[Stars 接口](https://docs.github.com/en/rest/activity/starring)

## 五、同步与故障处理

- 后端 GET 读取缓存，POST sync 发起有边界的同步。前端在 GitHub、消息流或工作台可见时触发，隐藏页面暂停定时器。进入或重新获得焦点检查到期状态，后续间隔 300 秒。多窗口请求按 connection_id 和规范化查询合并。
- 同一账号上游请求串行发送，单次请求总超时 10 秒、解压后响应最大 2 MiB。一次同步最多 60 秒，到期返回已完成分区及待更新分区。用户可继续刷新或分页，UI 显示最后成功与最近尝试时间。
- 按完整请求路径和查询参数分别保存 ETag、Last-Modified。304 复用对应页缓存并更新成功检查时间。下一页独立检查，第一页 304 仍可按需刷新后续已加载页。
- 通知轮询最早时间为 max(300 秒, X-Poll-Interval)，手动刷新同样遵守服务端 cooldown。429 或限流 403 尊重 Retry-After、X-RateLimit-Reset，缺少明确时限时至少等待 60 秒，连续失败指数退避至最多 15 分钟。搜索额度单独记录。[GitHub 调用建议](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api)
- 401 标记需要重新连接并隐藏账号缓存。403 区分限流、scope 和 SSO，权限失败的资源隐藏缓存并提示授权问题。单个仓库 404 标为无权限或不可用，清理对应私有缓存，避免将它当作删除或清空其他分区。
- 网络或 5xx 失败保留最近成功缓存，显示 stale。失败、部分分页和 incomplete_results 均保留原数据并标明部分结果，空的成功分页只替换当前页。只有完整成功枚举才能推断某 Star 已取消，普通页面缺席保持未知，用户仍可保留本地收藏和备注。
- 缓存按 connection_id、资源、筛选条件和页码隔离，远端 ID 作为对象标识。账号切换清理全部旧连接缓存。仓库动态以 repo_id、kind、远端 ID 或 SHA 去重，统一消息流组合通知、动态和站内提醒，保留各自类型。

## 六、本地数据与 API

| 数据 | 主要字段与约束 |
| --- | --- |
| github_connection | 单活动连接，id、user_id、login、keychain_ref、state、capabilities_json、created_at。凭据清理引用与状态可附在连接管理记录 |
| github_credential_refs | keychain_ref 唯一，connection_id、state（pending/active/cleanup），凭据写入前登记，恢复与清理完成后更新或删除 |
| github_cache_pages | connection_id、resource、query_key、page 联合唯一，items_json、etag、last_modified、checked_at、attempted_at、next_page、partial、error_code、next_allowed_at |
| github_local_read | connection_id、thread_id 联合唯一，last_seen_updated_at、read_at |
| github_repo_preferences | connection_id、repo_id 联合唯一，full_name、is_private、tracked、tags_json、note。本地 tags 最多 10 个、单个 40 字符，note 最多 2000 字符 |
| github_tracking / bookmarks | 现有匿名公开追踪和本地书签。通过用户明确的收藏动作复用现有接口，账号同步不覆写其标签或备注 |

缓存只保留 UI 需要的字段，清理窗口之外的通知和动态。账号列表允许缓存在分页中，长期处理状态存于独立本地表。私有仓库备注随连接隔离，公共收藏显式保存后进入现有收藏页。数据目录及 SQLite 备份仍按本机权限保护，解绑后的历史数据库备份可能含旧私有缓存，界面提供备份说明。

基础路径 /api/github，JSON 错误沿用项目 error.code/message，所有连接及私有数据响应 no-store。

| 本地接口 | 请求与响应契约 |
| --- | --- |
| POST /connection/test | {token} → {user:{id,login,avatar_url},capabilities:{notifications,private_repos},warnings:[]}，候选测试无持久化 |
| PUT /connection | {token} → 脱敏 Connection，保存前重新验证 |
| GET /connection | Connection 或 null，含 state、capabilities、cleanup_pending、last_sync_at，凭据只返回 configured |
| DELETE /connection | 完成返回 204，钥匙串清理待重试返回 503 和 cleanup_pending，账号数据已不可读取 |
| POST /connection/cleanup | 重试专用钥匙串残留清理，完成 204 |
| POST /sync | {resource,filter,page}，resource 为 overview/repos/notifications/issues/pulls/stars/activity，返回 {updated:[],failed:[],next_allowed_at} |
| GET /repos、/notifications、/issues、/pulls、/stars、/activity | {items,checked_at,stale,partial,next_page,next_allowed_at,error}。过滤参数见下文 |
| GET /summary | {local_unread_count,assigned_issue_count,review_requested_count,partial,checked_at,stale}，数量按当前已同步范围计算 |
| PUT /notifications/{thread_id}/local-read | {updated_at}，校验该线程与版本在缓存存在，成功 204。仅更新本地状态 |
| PUT /repos/{repo_id}/preferences | {tracked?,tags?,note?} → RepoPreferences，仓库必须存在于当前授权缓存。重点追踪含匿名列表总计上限 12 |

Connection 为 id、user、state、capabilities、configured、cleanup_pending、last_sync_at。GET 列表以 page 为正整数，per_page 固定 50，后端最多 100。repos 支持 affiliation=all/owner/collaborator/organization_member，notifications 支持 local_read=all/unread/read 与可选 repo，issues 支持 filter=created/assigned/mentioned，pulls 支持 filter=created/review_requested，二者均支持 state=open/closed/all、repo。stars 支持本页内关键词与本地标签筛选，并明确筛选范围。更改筛选时建立独立 query_key，防止结果串用。

刷新必须携带当前列表的相同过滤条件和页码。未知参数 422，未连接 409，需要重新授权 401，范围无权限 403，正在冷却 429，外部服务不可用且无缓存 503。部分分区失败返回成功结果及 failed，原有提醒继续可读。UI 的本地已读与 upstream_unread 分别展示。

## 七、重点复核场景

- 候选钥匙串写入成功但数据库提交失败，Task 1 验证补偿与重启清理，原连接仍有效。
- 同步期间换号、更新令牌或解绑，Task 2 验证写回前的 connection_id 检查与缓存隔离。
- 分页中途限流或搜索返回 incomplete_results，Task 2、Task 3 验证部分结果提示与本地备注保留。
- 通知更新晚于本地标已读操作，Task 3 验证按线程版本计算本地未读，旧版本确认不吞掉新通知。
- 权限失效后工作台仍停留旧页面，Task 4、Task 5 验证前端清除可见私有数据，同时保留独立站内提醒。

## 八、开发任务

### Task 1 · 单账号连接与钥匙串

**文件**　新增 server/github/__init__.py、credentials.py、client.py、connection.py、routes.py、tests/test_github_connection.py，新增下一可用编号迁移（当前最新 018，计划名 019_github_personal.sql）。修改 server/app.py、pyproject.toml、uv.lock 及迁移版本断言测试。

**接口**　credentials 提供保存、读取、删除专用引用。client 只接受受限 GitHub 相对路径。connection 暴露 test/save/get/disconnect/cleanup，返回上表 Connection。

- [ ] 添加 MockTransport 与假钥匙串测试，覆盖测试无写入、scope 不足、账号 ID 校验、保存失败保留原连接、解绑与更换、删除残留重试、未知主机跳转拒绝、token 不出现在返回或日志。
- [ ] 执行 uv run pytest tests/test_github_connection.py，确认新功能用例因实现缺失失败。
- [ ] 实现增量迁移及连接状态转换，复用本机请求防护，显式配置 macOS 后端，迁移保留旧收藏和匿名追踪。按前述提交顺序补偿钥匙串与 SQLite 的部分失败。
- [ ] 重跑指定测试和所有受影响迁移测试，通过后本地提交本任务文件。

### Task 2 · 官方查询、缓存、轮询与限流

**文件**　新增 server/github/repository.py、sync.py、tests/test_github_sync.py，扩展 client.py、routes.py。

**接口**　消费 Task 1 的活动 Connection 与 credentials。提供 sync(resource, filter, page) 和只读缓存查询，输出统一分页结构及 summary。

- [ ] 用假时间和 MockTransport 覆盖个人仓库范围、通知、Issue 三种过滤、PR 两种过滤、Stars、merged PR 筛选、稳定分页、304、Link 主机校验、部分结果、首屏空页、429/限流 403、权限 403/404、401、60 秒边界及并发请求合并。
- [ ] 执行 uv run pytest tests/test_github_sync.py，确认缺失同步和缓存行为导致失败。
- [ ] 实现串行查询及缓存，按 resource 白名单构造上游路径与查询。所有异步回写前核验 connection_id。更换账号、解绑或重启期间的未完成分区保持明确状态。
- [ ] 测试同步中解绑、更换为同账号新 token、换为另一账号，断言旧请求无法回填或被新账号读取。执行 uv run pytest tests/test_github_sync.py tests/test_github_connection.py，通过后本地提交。

### Task 3 · 本地已读、追踪与收藏兼容

**文件**　扩展 server/github/repository.py、routes.py，修改 server/trending/tracking.py，新增 tests/test_github_preferences.py，更新 tests/test_trending.py。收藏复用 server/daily/assets.py 现有输入及接口。

- [ ] 添加测试，覆盖重复标已读幂等、线程更新再次未读、伪造线程版本拒绝、重点仓库总数上限、重复仓库去重、取消追踪、本地备注保留、分页缺席保留 Star 未知状态、解绑清理私有备注且公开书签保留。
- [ ] 执行 uv run pytest tests/test_github_preferences.py，确认新增状态与偏好接口缺失导致失败。
- [ ] 实现本地状态及偏好接口。认证活动并入既有消息展示，兼容现有匿名跟踪 API 的返回结构。热榜公共收藏继续使用 bookmark_key，私有备注保存在账号隔离表。
- [ ] 执行 uv run pytest tests/test_github_preferences.py tests/test_trending.py tests/test_daily_assets.py，通过后本地提交。

### Task 4 · GitHub 工作区与授权页面

**文件**　新增 web/src/features/github/api.ts、GithubPage.tsx、GithubConnection.tsx、useGithubSync.ts 及对应测试。修改 App.tsx、features/workspace/navigation.ts，新增或复用平台与集成页。按六个视图拆分展示组件，公共表格和状态组件直接复用。

- [ ] 添加 API/控制器测试，覆盖 token 表单测试与保存、凭据不回显、取消保留原账号、错误提示、筛选切换请求取消、页面隐藏停止轮询、前台 300 秒刷新、冷却禁用刷新及部分缓存反馈。
- [ ] 执行 pnpm --dir web exec vitest run src/features/github，确认新增接口与页面行为缺失导致失败。
- [ ] 接入 #/connections/github，页内视图切换使用 tab 查询参数。平台与集成卡片管理账号。通知同时显示本地已读、GitHub 未读，点击项目打开已验证 GitHub 链接。Stars 提供本地备注、重点追踪和公共仓库收藏。
- [ ] 重跑上述 Vitest 和 pnpm --dir web build，通过后本地提交。

### Task 5 · 工作台、消息流与整体验收

**文件**　修改 features/dashboard/Dashboard.tsx、features/trending/TrackingActivity.tsx、App.tsx 及对应测试，新增 docs/testing/2026-11-26-github-personal-acceptance.md。

- [ ] 添加测试，覆盖工作台摘要跳转对应筛选视图、消息流去重、单来源失败仍显示站内提醒、旧公开追踪回归、预览模式零网络请求、未连接与权限失效时隐藏私有缓存。
- [ ] 执行相关 Vitest 和后端用例，确认新增聚合行为缺失导致失败。
- [ ] 接入同一 summary 与活动缓存，多个页面共用刷新入口。GitHub 消息、日报待办与岗位提醒按来源展示，聚合查询沿用各自数据所有权。
- [ ] 执行 uv run pytest、pnpm --dir web exec vitest run、pnpm --dir web build，通过后记录验收并本地提交。授权与钥匙串另走下述真实流程。

## 九、验收标准

| 场景 | 通过条件 |
| --- | --- |
| 账号与凭据 | 真实 classic PAT 测试和绑定成功，钥匙串可读写。重启后恢复连接，浏览器与数据库均无 token 正文。测试令牌过期、scope 不足和钥匙串拒绝 |
| 公开与私有 | 自有、协作及授权私有仓库均可查看并追踪，权限撤销反馈明确。旧匿名公开追踪与热榜收藏可继续使用 |
| 通知及待办 | 与 GitHub 的代表性 Issue、PR、提及通知逐项比对，本地已读不会发起上游变更，线程更新恢复本地未读 |
| 仓库动态 | Commit、Release、merged PR 展示来源及时间，重复刷新无重复记录，超出读取范围显示部分结果 |
| Stars | 已 Star 仓库可分页查看，本地标签和备注刷新后保留。取消 Star 或分页缺席保留本地整理数据并显示准确同步状态 |
| 刷新与故障 | 前台 5 分钟、手动刷新、限流和轮询间隔均符合规则，失败有缓存提示、单来源失败可恢复 |
| 隔离与解绑 | 同步期间更换账号或解绑，私有缓存从所有入口立即不可见，旧请求无法回写，钥匙串残留可重试清理 |
| 页面 | 桌面与窄屏可操作，键盘可完成授权和筛选，预览模式零请求，工作台与消息流按来源显示并跳转 |

验收报告区分自动化假服务、真实 GitHub 查询、浏览器操作、真实钥匙串结果，并使用脱敏证据。组织策略和 SSO 的实际授权覆盖以账号实测为准。当前仅完成方案与官方接口核对，真实账号、权限、钥匙串及模型关联均待后续实施验收。
