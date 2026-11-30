# 小范围商家试用：运行与恢复

代码库中不保存业务备份、恢复 SQL、原始图片或数据库密码。备份 SQL 是管理员工具，不作为商家自助导入接口，不会授予浏览器管理权限。

## 业务备份与恢复

登录商家后台 → 工作室设置 → 导出业务备份 JSON。v2 导出使用与业务写入相同的店铺锁，包含九类业务记录和本店请求回执，防止多次查询拼成不一致的备份。文件含商家业务资料，应保存在私人目录，不上传 Public GitHub。

先在本地校验并生成默认回滚的恢复 SQL：

```sh
node scripts/business-backup.mjs '/私人目录/业务备份.json' '/私人目录/恢复预检.sql'
```

工具校验店铺归属、关联商品/订单、冻结单价、行金额和订单总额，拒绝混入其他店铺。生成的 SQL 需要在 Supabase SQL Editor 以管理员身份审阅执行，锁住目标店铺，要求该店业务表为空，保留已有账号、店铺资料和当前订阅。默认 ROLLBACK，可检查全部行数、完整 JSON 值是否一致。

仅在命名的测试店铺做清空再恢复演练，事务最后仍回滚，不提交删除：

```sh
node scripts/business-backup.mjs '/私人目录/业务备份.json' '/私人目录/恢复演练.sql' --verify-shop-name=注册流程验收店
```

真实事故恢复：先暂停目标店业务写入、取得原始备份及当前状态备份，核对 Auth 用户、店铺 ID、迁移版本和 Storage 原件均存在，先执行默认回滚预检。确认目标业务表为空且预检通过后，可生成 `--commit-empty-shop` 版本，由管理员审阅并执行。它拒绝覆盖非空业务表；不提供全库删除操作。若目标还存在部分业务数据，需要单独制定合并方案，不能直接清空。

业务 JSON **不是整个 Supabase 项目备份**：不包含 Auth 密码、原始 Storage 文件字节、订阅配置、注册限流或错误日志。保留上传原件，并定期做管理员数据库备份；完整项目迁移/恢复遵循 [Supabase 数据库备份文档](https://supabase.com/docs/guides/platform/backups)。Storage 原件需要独立备份。JSON v1 可恢复业务行，但不含 v2 的请求回执。

## 错误检查

业务操作失败后，前端尽力上报固定的页面类别和错误类别；不发送异常正文、客户资料、请求体、网址、密码或令牌。网络完全不可达时不能上传错误报告，原始操作仍保留既有重试回执。每店最多 5 条 / 15 分钟，保留 7 天（在后续上报时清理过期行）。这是基础诊断记录，不是实时通知或无人值守告警。

在 [开发项目 SQL Editor](https://supabase.com/dashboard/project/grupepluxtwukjsjuwiy/sql) 运行：

```sql
select area,code,count(*) as failures,max(created_at) as latest
from private.merchant_error_reports
where created_at>now()-interval '24 hours'
group by area,code order by latest desc;
```

登录、注册、数据库和文件服务问题同时检查 [Supabase Logs](https://supabase.com/dashboard/project/grupepluxtwukjsjuwiy/logs)，选择对应 Auth / Postgres / API / Edge Function 来源。[官方日志说明](https://supabase.com/docs/guides/observability/logs)。每天试用期间人工检查一次错误类别、额度、备份；有商家报告时核对同一时间段，不要求对方发送密码或完整客户资料。

## 发布与回滚

- 预览分支：`backend/supabase-dev`；正式分支：`main`。当前 main 仍保持原版本。
- 发布前由用户确认最新预览；不要把开发项目 URL/key 自动复制为正式配置。
- 正式配置只允许 Publishable key、Supabase URL、`PUBLIC_MERCHANT_MODE=cloud`；`PUBLIC_MERCHANT_DIAGNOSTICS=false`。数据库密码和 service role 绝不进入 Pages。
- 确定正式 Supabase 项目后依次执行迁移 001–007、私有文件桶和注册函数配置。若复用当前项目做小范围试用，明确预览和正式会共享该数据库，后续迁移不能随意在此项目试验；否则另建正式项目并重新做权限冒烟测试。
- 注册函数当前 CORS 仅允许开发预览与 localhost。正式发布需要部署最新注册函数，并在该函数环境配置中设置 `MERCHANT_PRODUCTION_ORIGIN=https://xiaodianyoushu.pages.dev`；默认未设置时仍拒绝正式站来源，保留函数内限流、其余 Auth 配置和所有 RLS。
- 验证新正式网址注册/登录、建店、录单、刷新、私有图片、跨店隔离，再邀请少量商家。
- Cloudflare 自动构建失败不会替换当前版本。线上异常时先暂停邀请，在 [Cloudflare Deployments](https://dash.cloudflare.com/40d64158ea288c586e4616601df354d8/pages/view/xiaodianyoushu) 找到上次成功的 Production → 菜单 → Rollback to this deployment。参照 [官方回滚说明](https://developers.cloudflare.com/pages/configuration/rollbacks/)。前端回滚不会回滚数据库；已应用的迁移用兼容修复处理。
- 更新：在开发分支修改，运行 `npm test && npm run build`，提交、推送开发分支并验收；确认后才合并 main，由 Cloudflare 自动发布。

小范围试用暂不包含在线支付、付费续订、密码找回、多人角色和 Pro 小程序；用户名密码保管规则仍在注册时明确告知。中国大陆访问稳定性需要实际网络试测，购买域名本身不改变 Supabase/Cloudflare 的线路。


可审阅的发布候选准备命令：`node scripts/prepare-release.mjs`，只生成忽略目录内的 `.generated/wrangler.production.toml`，不会覆盖当前配置、合并 main 或发布；当前候选复用现有 Supabase 项目。`npm run build:registration` 生成独立的 Edge Function 部署源，Pages 构建不会部署它。
