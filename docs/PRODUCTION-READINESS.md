# 商家网页版上线准备

## 当前范围

当前项目仅保留官网与商家后台，面向作品集展示和商家手动录单流程。
顾客网页版和微信小程序源码已移除，小程序仍作为 Pro 后续功能规划。

## 已有能力

- 官网、工作台、订单、商品与配方、制作计划、备料、包装交付、个人信息及套餐页面。
- 配方展开、礼盒拆分、按批次计算原料和包装、制作计划快照与订单变化提醒。
- 数据在当前浏览器保存，支持既有导入导出及本地备份。
- VSCode 启动、代码检查、GitHub CI 和静态网页构建。

## 正式经营前仍需实现

- 真实身份认证、店铺创建及商家之间的数据隔离。
- 云端数据库、跨设备保存、服务端金额及订单状态校验。
- 重复请求防护、并发编辑处理、订单及配方历史快照。
- 服务端套餐权限、订单额度、5 天试用及到期降级。
- 数据备份恢复验证、错误监控、敏感信息保护和适用的上线手续。

## 商家端验收标准

- A 店不能访问 B 店数据，未登录用户不能访问店铺业务记录。
- 换设备登录、重启服务后仍可查看已保存订单。
- 重复提交不产生重复订单；修改或取消订单后制作与备料数量正确更新。
- 试用和套餐到期符合规则，降级保留历史数据与既有订单交付能力。
- 数据备份能够实际恢复。

网站可访问和前端构建成功，仅说明网页部署完成，不代表以上服务端能力已经实现。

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
