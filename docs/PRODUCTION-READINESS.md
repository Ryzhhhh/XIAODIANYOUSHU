# 商家网页版上线准备

## 当前状态（2026-11-30）

官网与商家后台已连接 Supabase 开发项目，云端预览已部署；正式 main 仍是原版本，等待用户确认预览后发布。核心手动经营流程、真实双账号隔离、私有文件权限、业务备份恢复演练均已验证。小程序、在线支付、付费续订和邮件找回不在本轮范围。

最新实测结果及限制见文末，日常检查、恢复命令、发布与回滚方式见 [OPERATIONS.md](OPERATIONS.md)。业务恢复工具不等于全项目灾难恢复：Auth、原始文件、订阅配置仍需独立保留。网络结果不明重试使用模拟传输失败测试，数据库幂等重放有实际 SQL 验证；尚未手动断开浏览器网络或确认系统打印对话框。

下方保留早期分阶段接入记录，其中“下一步/尚未实现”描述的是当时状态；当前结论以上述状态及文末验收为准。

## Supabase 开发接入进度

开发项目：`xiaodianyoushu-dev`（新加坡），项目引用 `grupepluxtwukjsjuwiy`。
代码分支：`backend/supabase-dev`；暂不合并或推送到 `main`。

已完成数据库基础迁移 `supabase/migrations/202611290001_merchant_foundation.sql`：

- 12 张业务表，均已开启 RLS。单个店主创建一家店，店主身份由 Auth 提供。
- 金额以整数“分”存储，订单明细保留价格及商品快照，复合外键阻止跨店引用。
- 未登录角色无业务表访问权限；已登录角色的查询仅限自己的店铺和个人资料。
- 店铺归属、套餐及试用日期、商品和订单关键写入不向浏览器开放，后续通过校验后的事务 RPC 完成。
- `create_shop` 校验已登录且邮箱已验证，服务端设定五天试用；重复创建返回同一店铺。
- `supabase/tests/merchant_foundation.sql` 使用事务内的虚构账户，13 组权限与约束断言已在开发库通过；脚本末尾回滚。
- `supabase/tests/merchant_foundation_audit.sql` 用于只读检查表数量、RLS、匿名权限与测试数据清理。

当前仅完成数据库基础权限验证，尚未接通网页，不代表真实登录、录单、套餐额度和文件权限已验收。
下一步实现事务写入接口、服务端额度及并发校验，再配置 Storage、Auth 邮件、网页连接和端到端权限测试。
预览确认之前不更新当前 Cloudflare 生产网站。

### 第 5 步：商品与订单事务接口

迁移：`supabase/migrations/202611290002_merchant_write_api.sql`。
开发库已创建 4 个仅供已登录店主调用的接口：

- `get_shop_access(p_shop_id)`：读取服务端生效套餐和额度使用情况。
- `save_product(p_shop_id, p_request_id, p_product, p_expected_version)`：创建、修改和归档商品；Plus 支持配方和单层礼盒。
- `save_order(p_shop_id, p_request_id, p_order, p_expected_version)`：保存订单及明细，数据库计算金额并保存销售时价格快照。
- `change_order_status(p_shop_id, p_request_id, p_order_id, p_action, p_expected_version, p_data)`：确认、包装、交付、登记收款和取消。

客户端每次新操作使用 `crypto.randomUUID()` 作为请求编号；网络重试复用同一编号与原始参数。
创建时版本号为空，修改时必须提交上次读到的版本号。失败操作完整回滚；同店写入持有店铺行锁，避免额度校验和重复提交竞态。
`40001` 表示旧版本冲突，需要刷新后由用户重新确认；`54000` 表示额度不足；`42501` 表示无权限；`22023` 表示输入或状态转换不合法。

金额以整数分传递，只接收商品 ID 和数量，不接受客户端总价、单价或操作人字段。
修改已有订单保留原有明细的销售单价；新增商品明细使用当前商品价。
修改已包装或已交付订单必须明确提交 `reopen_for_edit: true`，订单退回待包装，历史版本保存在操作记录中。
交付不会自动登记收齐，仍欠款时必须明确提交 `acknowledge_unpaid: true`。收款接口仅为商家手动记账，不执行在线支付；取消也不执行退款。

额度按服务端中国时区计算：Free 为 10 款在售商品和每月 80 笔新建订单，Plus 为 100 款和 500 笔，Pro 预留不限商品和 2000 笔。
试用由服务端起算 5 天，未付费到期回到 Free；取消订单不返还当月新增额度，归档商品会释放在售名额。
降级后已有订单仍可包装和交付，历史数据不删除；付费开通仍需之后的管理或支付流程，商家不能自行修改订阅表。

接口测试：`supabase/tests/merchant_write_api.sql`，32 组数据库断言已通过，使用虚构账户并以事务回滚清理；另有只读审计 `merchant_write_api_audit.sql`。
尚待实现：制作与备料事务接口、Storage 文件权限、正式 Auth 邮件流程、网页接入以及两台设备和真实登录令牌下的端到端测试。
当前网站仍为原前端，开发改动未推送 main；仍须预览确认后才能上线。

### 第 6 步：制作计划与备料接口

迁移：`supabase/migrations/202611290003_production_material_api.sql`。

- `get_production_preview(shop, date)`：按制作日期汇总已确认且未取消订单；返回计划产量、原料、包装、缺失配方、来源订单和旧制作单差异。
- `set_production_quantity(shop, request, date, product, quantity, expected_version)`：保存人工产量，校验不能低于需求、整批倍数和版本冲突。
- `generate_production_plan(shop, request, date, expected_revision, expected_fingerprint)`：根据服务端计算生成新的不可覆盖版本，拒绝过期预览和旧版本提交。
- `get_materials(shop, date, plan_id)`：默认读取实时需求，也可绑定已有制作单；旧制作单与实时订单不一致时返回提醒。
- `save_material_check(shop, request, date, kind, name, available, ready, expected_version, expected_fingerprint, plan_id)`：保存人工盘点量及备料核对状态。

礼盒按下单时的组合快照展开，之后修改在售礼盒不会改动已售组合；单品制作使用当前配方与批次，生成后的制作单保留当时配方和需求。
商品类型创建后不再更改，避免历史礼盒指向新的礼盒或丢失原有制作含义；需要另一种类型时新增商品。
原料按计划产量计算，包装按订单实际售出数量计算；缺少配方会明确标记，不虚构原料。
订单需求增加或批次变化后，过低或不合批次的旧人工产量会向上调整，并返回需要核对的标记。
已收款、包装或交付状态的变化不影响当天已确认订单的总制作需求，也不会仅因状态版本变化提示重做制作单。

备料核对绑定当时的需求数量。需求改变后，旧的“已准备”会在读取接口中显示为未核对；原可用量仍保留，建议补充量最低为零。
包装可用量只接受整数；原料最多保留三位小数。备料勾选表示人工核对，不代表自动库存流水。
修改旧制作单仅能生成新修订；全部订单取消后也可生成一张空的新修订，保留取消前的历史制作单。
Free 到期后不能生成或调整新的 Plus 制作备料内容，但仍可读取既有制作单及其备料需求。

测试脚本：`supabase/tests/production_material_api.sql`，41 组事务内业务与权限断言；只读审计位于 `production_material_api_audit.sql`。
后续仍需 Storage 文件权限、真实 Auth 流程、前端连接、预览和端到端验收。本步骤未修改或发布正式网站。

### 第 7 步：私有文件存储与访问规则

通过 Supabase Storage 页面创建三个私有存储桶，配置记录在 `supabase/storage-buckets.json`；每个文件最多 1 MiB。

- `merchant-avatars`：JPG、PNG、WebP，路径为 `<user-id>/avatar.<ext>`。
- `merchant-images`：JPG、PNG、WebP，店铺标志路径为 `<shop-id>/logos/logo.<ext>`，商品图片为 `<shop-id>/products/<product-id>.<ext>`。
- `merchant-documents`：PDF，路径为 `<shop-id>/attachments/document.pdf`。

文件操作只通过 Storage API 完成，不能用 SQL 改写或删除真实 `storage.objects` 记录。
先创建店铺或商品，再上传文件，并将路径保存到 `avatar_path`、`logo_path`、`photo_path` 或新增的 `shops.attachment_path`。
资料字段只保存对象路径，不保存公开 URL 或会过期的签名链接。接通前端时，用当前登录身份创建短期签名链接，登出后清理本机图片链接缓存。

迁移：`supabase/migrations/202611290004_private_storage_policies.sql`。
文件读取、插入、覆盖和移除按用户或店铺归属校验；商品图片写入还要求商品处于在售状态。归档商品图片仍允许店主读取和清理。
受限辅助函数只负责判断路径归属，不返回外店资料；其所在 private schema 没有向客户端开放 USAGE，也没有向匿名用户开放业务表读取。
额外的 restrictive 策略阻止其他宽泛策略意外开放这三个桶，客户端也不能把桶改为公开或更改其配置。

`supabase/tests/private_storage_policies.sql` 将已安装策略复制到事务临时表，再以 A、B 两个虚构账号验证策略表达式；31 项断言已通过。不向真实文件存储写入元数据，结束后回滚所有测试资料。
这属于数据库权限规则测试，不等于真实上传、下载或签名链接已验收。文件内容、MIME、大小限制及链接过期行为仍须在真实登录和前端接入后通过 Storage API 测试。
只读审计：`supabase/tests/private_storage_audit.sql`。
当前前端尚未连接这些存储桶，正式网站未更新。

### 第 8 / 9 步：暂缓邮件，先接入真实登录与店铺资料预览

用户已购买 .cn 域名，注册局审核中；邮件注册、找回密码暂缓，不关闭全局邮箱验证。
现阶段仅使用项目管理员手动创建、确认的受控测试账号。测试账号密码由用户在 Supabase 页面亲自填写，不存入源码、文档或对话。

本地预览入口为 `/#cloud-login`，成功登录后进入 `/#cloud-workspace`；店铺与个人资料位于同一预览入口内。
旧官网与本机示例仍保留，`maixu-v1` 中的客户、电话、订单和图片不会被自动导入。
本次只连接 Auth、店铺创建、店铺设置、个人文字资料和服务端额度读取；商品、订单、制作备料和文件上传的网页操作仍待后续连接，预览页有明确提示。

- 官方 `@supabase/supabase-js` 由 esbuild 打包到本地静态资源，不依赖第三方浏览器 CDN。
- `.env.local` 只读取两个白名单字段：`PUBLIC_SUPABASE_URL`、`PUBLIC_SUPABASE_PUBLISHABLE_KEY`；格式校验拒绝 secret/service_role/旧 JWT 密钥。
- 配置文件与生成资源已忽略，构建仅输出浏览器公开配置。Cloudflare 以后需单独设置同名公开构建变量。
- 登录密码只交给 Auth API；业务资料只保留在内存，会话使用当前标签页的 sessionStorage，退出时清理；跨账号或退出后的旧异步响应不能重新填充资料。
- 登录恢复后使用 `getUser` 验证身份；店铺、个人读取均显式按当前身份过滤，并由数据库 RLS 再次校验。
- 创建店铺调用 `create_shop`，不在前端构造 owner 或试用期限。资料更新使用明确字段白名单及 `version` 乐观锁；冲突会提示重新读取，不覆盖新版本。
- 未提供自助注册、邮件重置密码或付费开通入口；不使用 service_role，不绕过数据库权限。

已验证：`npm test`（原业务回归 + `cloud-check.mjs`），`npm run build`；真实未登录 HTTP 对 shops/profiles 返回 401 / 42501；浏览器对虚构账号返回“邮箱或密码不正确”；本地预览 HTTP 200。
尚未验证：真实账号成功登录、创建店铺、资料保存与重载、跨账号端到端权限、文件上传及订单业务网页连接。需用户先在开发项目创建测试账号再继续。
当前改动仅在本地 `backend/supabase-dev` 分支，不推送 main、不发布正式网站。

### 第 9 步登录与资料连接：真实账号验证记录

用户已在开发项目手动创建并自动确认一个受控测试账号，亲自完成本地登录；未读取、保存或转述其密码。
通过网页建立“小店有数联调测试店”，再更新为“小店有数云端测试店”。全部资料为开发测试占位内容，未导入原本的示例订单。

已实际验证：
- 真实邮箱密码登录后，新账号进入创建店铺页。
- 调用 create_shop 成功创建店铺及默认个人资料，服务端返回 Plus 试用和 100 / 500 额度，商品 / 订单计数均为 0。
- 店铺名称、联系人、自提地点修改后收到云端成功响应；刷新页面后会话和新资料恢复。
- 个人显示名称、店内职务、简介可保存并通过“重新读取”从服务端读回；个人称呼与店铺联系人保持独立。
- 当前浏览器控制台没有捕获到 error / warn。

发现并修复：官方 SDK 可能在恢复已保存会话时先发 SIGNED_IN、后发 INITIAL_SESSION。前端错误地把初始化事件当成账号切换，丢弃有效的首次读取结果。现在初始化期间只记录身份，由 restore 完成首次读取。新增 cloud-ui-check.mjs 重现此顺序，并验证退出事件立即清除已渲染的店铺内容；原有测试与构建全部通过。

退出登录真实 UI 流程、第二账号隔离、跨设备、真实文件传输和完整业务联调尚未验收，不将当前结果称为完整上线验收。
下一阶段接入商品和订单的云端网页操作。此阶段仍为本地预览，未推送 GitHub、未更新正式站点。

### 第 9 步商品与订单：网页连接及真实账号验证

新增 `cloud-commerce.js`，在同一云端后台内提供产品与配方、订单管理两个页面；继续复用现有卡片、表单、按钮和状态标签样式。
所有数据请求按当前店铺过滤；产品读取包含配方和组合关系，订单按每页 25 笔读取并支持客户称呼、交付日期筛选。
创建 / 修改商品、归档 / 恢复、订单创建 / 修改、确认 / 包装 / 交付、手动收款、取消分别调用已受权限保护的 RPC；客户端不直接改写业务表。
订单列表和详情使用成交商品名、成交单价和服务端金额，不用现价重算历史；已包装或交付的订单修改前需明确确认退回待包装。

提交请求使用稳定 UUID；正在提交时禁用相关操作。网络失败或结果不明时，将这一次待确认的操作、原始参数和请求 UUID 暂存在当前标签页 sessionStorage，供原账号刷新后点击“确认上次提交结果”重放同一请求。成功确认、明确的事务回滚错误、退出登录或切换身份时清理。
这是有限的重试记录，可能包含正在提交的客户和订单内容；不用于保存完整业务列表，也不与本机示例 `maixu-v1` 混用。关闭标签页后不承诺恢复待确认操作；应先检查云端订单，避免人工重复创建。
遇到明确的版本冲突时不覆盖新版本；额度类 SQL 错误即使映射为 HTTP 500，也按已回滚处理，避免错误阻塞后续操作。
读取 / 筛选失败有明确错误提示；筛选失败不会把旧列表标成新筛选条件。客户端金额输入按字符串转换为整数分，限制小数位和服务端金额范围。

真实开发账号网页测试（所有内容均为占位测试数据，不涉及真实交易）：
- 创建“联调原味司康”，每批 6 份、低筋面粉 300 克、售价 ¥12.30；编辑现价为 ¥20.00。
- 创建“联调双枚礼盒”，内含上述单品 2 份，售价 ¥35.00；礼盒归档、恢复成功；仍被在售礼盒引用的单品归档被服务端拒绝并显示原因。
- 创建顾客甲订单 2 份，服务端金额 ¥24.60；确认、包装、登记已收 ¥10、明确确认未收齐交付均成功，交付后待收 ¥14.60 仍保留。
- 商品改价后旧订单单价仍为 ¥12.30；将已交付旧订单改为 3 份，经确认退回待包装，金额为 ¥36.90，已收 ¥10 保留，历史创建、确认、包装、收款、交付、修改记录可查看。
- 顾客乙礼盒订单 2 份金额 ¥70，取消后仍可读取历史，不能继续编辑或流转；无真实扣款或自动退款。
- 刷新页面后两笔订单、成交价格、收款和状态恢复；按“顾客甲”筛选得到 1 笔，清空后恢复 2 笔。

自动测试补充：网络结果不明时跨服务实例保留原 UUID / 原始参数、阻止不同提交插队、成功重放后清理；版本 / 额度拒绝可恢复操作；整数金额边界；订单快照显示、未收齐交付显示、客户内容转义、已交付编辑确认、Free 新增礼盒过滤、退出清理。`npm test` 和构建通过。
待后续完整联调：真实双账号隔离、超过 25 笔的分页翻页、浏览器断网重放、跨设备、生产 / 备料网页连接、文件传输、导入导出与打印接入；本步骤不是最终上线验收。
所有修改仅保存在本地 `backend/supabase-dev`，正式网站和 GitHub main 均未更新。

### Cloud production, files and transfer verification

Latest status: local backend/supabase-dev only; production has not changed.

Connected immutable production plans, batch adjustments, live/historical material checks, print entry, private avatar/logo/product/PDF uploads, CSV import/export and business JSON export. Migration 005 uses unique file paths to avoid overwriting an earlier image during concurrent updates.

Live development-account results:
- Demand 3; production changed 12 to 18; flour changed 600g to 900g. Available 100g retained; suggested 800g; readiness invalidated. Historical v1 retained 600g and its previous check. Two immutable plan versions saved.
- Avatar, logo, tiny valid product PNG and PDF uploaded through Storage. Reloaded images decoded; a private PDF signed link was generated. Anonymous object reads and signing rejected.
- One CSV order imported at current price 20 yuan, unconfirmed. CSV and JSON downloaded. Backup contained 3 orders, 2 products and 2 plans, without auth credentials.
- All 36 Storage policy mirror assertions passed and fixture data rolled back.
- SDK auth channels isolated per browser tab; real session reload passed. Configured cloud mode redirects existing merchant entry routes into the cloud backend; unconfigured production remains demo mode.
- npm test and npm run build passed.

Pending: real two-account read/write/private-file isolation, cross-device testing, more-than-25-row pagination, browser offline retry, native print dialog and backup restoration. JSON export is not a restore feature. Failed reference updates may leave private orphan uploads; cleanup tooling is not implemented. Email signup/reset awaits sender-domain setup; paid subscriptions and Pro features are not open. Remote preview and production release remain separate, with user preview acceptance required before production.

### Two real accounts: tenant isolation verified

Created controlled shop B through its own authenticated UI. With actual separate browser sessions: B queried A's shop, products and orders and received zero rows; foreign get_shop_access and save_product calls returned ownership denial. Signing A's existing private logo file was denied. A queried B with zero rows and foreign RPC/write denial as well. B has no file, so reverse file signing was not tested. Both sessions retained their own displayed shop identities. B logout cleared rendered shop data; refresh/route guard checked separately. Screenshots retained in the Codex workspace outputs. No production change.

### Approved merchant UI restored for cloud preview

Cloud data now renders inside the previously approved merchant sidebar, breadcrumb header, banner, four statistics, production/recent-order overview, product cards, delivery cards, profile two-column layout and settings cards. Recipe/material warnings use a compact alert icon and right-aligned configuration button; materials have separate ingredient/packaging tabs. Plan and profile entry points return to the sidebar footer. Demo business state is not used to populate these views.

A tenant-scoped dashboard query paginates all delivery-day rows rather than silently truncating at the API row limit. Recent/source order links can fetch an owned order directly when it is outside the currently loaded order-list page. New query scoping/pagination and restored session-render regression checks pass. Existing SQL/RLS and transactional write methods remain in force. Native local UI checks confirmed restored navigation, product/profile layouts, historical production quantities and source-order navigation; the narrow viewport menu opens/closes without document overflow at the effective 520px viewport. npm test and npm run build pass. Update targets backend/supabase-dev Preview only; main/production unchanged.

### Username registration preview

Custom username/password registration is implemented in a server-only Edge Function with database limits; migration 006 is applied to the development project. The user approved exposing only this registration endpoint before login. Existing verified email accounts remain supported, global email confirmation remains enabled, and business RLS is unchanged. The 12 new registration database assertions and the original 13 foundation assertions passed and rolled back fixtures. Source, settings and verification limits are documented in USERNAME-AUTH.md. Actual registration/password entry and subsequent end-to-end acceptance still require the user. Main and production are not updated.


### 2026-11-30: custom username account acceptance

The user registered and personally signed into the remote preview with a custom username. No password or session token was read by the agent. The account created a new shop through the UI, then completed these checks with fictional business records:

- One standard product, batch size 6, flour 300g/batch; catalog price changed from 18 to 22 yuan.
- An order was confirmed, packed, recorded as paid 10 yuan, and delivered with an explicit unpaid-balance acknowledgement. Editing the delivered order required reopening it. Quantity 3 retained the original 18-yuan unit price: total 54 yuan, paid 10 yuan, stage reset to unpacked, with six history events.
- A production v1 snapshot saved at quantity 6. After increasing live production to 12, flour changed from 300g to 600g, available 100g was retained, suggested replenishment became 500g, and readiness was invalidated. Packaging remained 3 bags, following sold quantity rather than production quantity.
- Actual authenticated cross-shop reads returned zero rows in both directions between the new account and the original controlled shop. Foreign access/write RPCs were rejected. The new account could not sign the original shop's existing private logo file. Reverse file signing was not tested because the new shop has no uploaded file.
- Downloaded business JSON contained only the new shop: one product, one order, one order item, six events, one plan, one adjustment and one material check. It retained 5400 total cents, 1000 paid cents, 1800 unit cents and quantity 3. No password, access-token, refresh-token or service-role-key fields were present.

A planned 27-row CSV browser test was not executed: the browser file chooser stalled before a file was selected, and the import submit button remained disabled. No bulk test orders were created. Prior single-order CSV import passed; >25-row live pagination remains unverified. Browser offline replay, native print-dialog acceptance and complete disaster recovery also remain unverified. JSON export does not provide automatic restoration of Auth accounts or original file bytes.

The temporary remote tenant-diagnostics entry is disabled again in preview configuration after these checks. It remains available on localhost for controlled regression tests. The user-facing preview and current session remain available. Main and production are unchanged; this is a preview acceptance milestone, not a claim that all production-readiness work is complete.


### 2026-11-30: remaining acceptance and recovery hardening

- Parsed the actual 27-row UTF-8 CSV with the application's importer. Submitted the parsed bodies and exactly matching deterministic import request IDs to the live save_order RPC as the controlled shop owner through SQL Editor; each request was replayed twice. All stayed at 27 new rows, 2200 cents each, plus the existing order = 28. This verifies parser + server import/replay behavior, not native file-picker automation; prior single-file CSV upload was separately tested.
- Actual remote UI: page 1 had 25 rows; page 2 had 3 with Next disabled. Filtering for the original customer reset to page 1 and returned one order. CSV export from the paged UI contained all 28 orders, including the original.
- Reran merchant_write_api.sql: all 32 assertions passed, including expired trial downgrade, Free quotas, retained fulfillment, duplicate requests, integer amounts and optimistic versions. Fixtures rolled back. The existing network-result-unknown test retains the UUID/payload across service recreation and retries that same operation; it is a simulated transport failure, not a physical browser-network interruption.
- Migration 007 is applied: owner-scoped transactional JSON v2 export includes mutation receipts; all business transactional writers serialize using the same shop lock. A private bounded error-report table accepts only fixed area/code enums and expires old entries on later reports; no exception text, customer content, request bodies or credentials are transmitted. All six database ACL/enum/limiter assertions passed and rolled back.
- Actual UI conflict test: bumped the controlled product version while its old edit form remained open. Save returned the refresh-required message, product fields remained unchanged, and the private report contained only products / conflict (one report). Reload cleared the conflict and read the current record.
- Downloaded actual JSON v2 with 28 orders, 28 items, 33 events, one product/recipe/plan/adjustment/check and 38 mutation receipts. The guarded recovery tool deleted/repopulated only that named test shop inside a ROLLBACK transaction; all nine business table record sets plus receipts matched the backup exactly. Generated amount columns are recomputed by PostgreSQL and then compared. Initial rehearsal found the generated-column insert restriction; the tool was fixed and the complete rehearsal passed.
- Added validation for tenant ownership, references, cents, duplicate rows, SQL literal/dollar delimiters, empty-target-only committed recovery and rollback-only test rehearsals. Private backup output is excluded from Git. No Auth/Storage originals or subscription state are recreated by this business tool.
- Cloud-mode homepage now describes actual cloud persistence and downgrade behavior; local-demo copy remains separate. Registration source has a production-origin opt-in, default off; the deployed registration function is not changed by the frontend build. A review-only Pages production candidate is generated under ignored .generated without altering active production configuration.

Release gate: user review of final preview, then deliberate production connection/origin configuration and main deployment followed by live smoke checks. For a lowest-cost pilot, the prepared candidate reuses the current Supabase project, so preview/production would share one database with owner isolation; freeze experiments on that project once real merchants join, or choose a separate production project. Native print-dialog, physical browser-offline and full Auth/file disaster recovery remain explicitly outside the completed tests. Error reporting is diagnostic collection with manual review, not automatic alerting. No production or repository-visibility change has occurred.
