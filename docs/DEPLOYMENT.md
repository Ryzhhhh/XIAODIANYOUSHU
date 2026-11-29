# 从 VS Code 到 GitHub，再部署网页

## 1. 拉取项目并打开 VS Code

```sh
git clone https://github.com/Ryzhhhh/XIAODIANYOUSHU.git
cd XIAODIANYOUSHU
npm ci
npm run dev
```

VS Code 菜单「文件 → 打开文件夹」选择 `XIAODIANYOUSHU`，不要只打开某个 HTML 文件。也可双击仓库内的 `.code-workspace` 文件。

## 2. 日常修改和提交

修改 `apps/` 下的代码，刷新本地网页确认。然后运行：

```sh
npm test
npm run build
git add .
git commit -m "Update storefront UI"
git push origin main
```

GitHub Actions 的 `Frontend checks` 应显示绿色。它执行前端检查和构建，不会自动创建云账号、数据库或支付商户。

## 3. 使用 Cloudflare Pages 连接 GitHub 部署前端

1. 登录 Cloudflare，进入 Workers & Pages，创建 Pages 项目并选择导入现有 Git 仓库。
2. 授权访问 `Ryzhhhh/XIAODIANYOUSHU`，选择生产分支 `main`。
3. 框架预设选择 None，项目根目录保留仓库根目录。
4. 构建命令填写 `npm test && npm run build`，构建输出目录填写 `build`。
5. Node 版本设置为 24，开始部署。
6. 部署完成后检查官网 `/` 和商家 `/#dashboard`。
7. 后续推送 `main` 会触发新的部署；需要自有域名时，在该项目的 Custom domains 中添加域名。

当前没有运行时第三方依赖，构建仅复制静态资源。不需要将 API Token 写入代码。首次连接云账号或产生付费资源时，需要你在自己的账号中确认。

这是前端的线上预览。**真实接单必须先完成服务端改造**，见 `PRODUCTION-READINESS.md`。不要在前端中写数据库管理员密钥或支付商户私钥。

## 4. 本机验证构建产物

```sh
npm run build
npm run preview
```

确认官网和商家后台的资源都能加载。使用 URL 路由和 hash，不要通过双击 HTML 的 `file://` 方式验收。

## 参考资料

- Cloudflare Git 集成：https://developers.cloudflare.com/pages/get-started/git-integration/
- Cloudflare GitHub 集成：https://developers.cloudflare.com/pages/configuration/git-integration/github-integration/
- GitHub Pages 限制：https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits


## 本次 Cloudflare Pages 部署配置

- GitHub 仓库：`Ryzhhhh/XIAODIANYOUSHU`，保留现有 Public 可见性。
- 生产分支：`main`。
- Framework preset：`None`。
- Root directory：仓库根目录（留空）。
- Build command：`npm test && npm run build`。
- Build output directory：`build`。
- Node.js：24（仓库 `.node-version`，也可在平台配置 `NODE_VERSION=24`）。
- 生产自动部署：开启；推送 main 后自动运行检查、构建并发布。
- 运行时密钥：当前版本不需要。不要在仓库或网页代码中添加 Cloudflare Token。

构建目录只包含官网与商家后台的静态资源；浏览器中的订单、头像和个人资料不会随 Git 推送上传。
`.env`、`.dev.vars`、本地 Cloudflare 状态和私钥文件已排除，构建复制也会过滤相关文件。

这套配置用于静态作品集站点。真实身份认证、跨设备数据与在线收款仍需另行开发。

## 已发布网址与更新方法

- 官网：https://xiaodianyoushu.pages.dev/
- 商家后台版本：https://xiaodianyoushu.pages.dev/#dashboard
- Cloudflare Pages 项目：`xiaodianyoushu`。
- 首次生产部署已成功；页面、商品图片、测试录单、刷新保存、制作与备料联动已在线验收。

在 VS Code 中完成修改、本机验证后，到「源代码管理」填写提交说明并提交，再点击「同步更改」（或运行 `git push origin main`）。Cloudflare 会自动构建并发布；在 Workers & Pages → xiaodianyoushu → Deployments 查看结果。成功后刷新以上网址即可看到更新，网址无需更换。

若构建检查失败，先查看 Build log 并修复，再推送；未成功发布的构建不会替换当前生产版本。

## Supabase development preview (separate from production)

The backend/supabase-dev branch triggers Pages Preview deployments. Production stays on main with its existing settings. Preview uses PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_PUBLISHABLE_KEY and PUBLIC_MERCHANT_MODE=cloud. Only the browser-safe publishable key is provided; no service-role or secret key. These variables were configured in the Preview environment only.

For preview updates: run npm test and npm run build, commit on backend/supabase-dev, then git push origin backend/supabase-dev. Inspect the Preview deployment, not the Production deployment. Do not merge into main until preview acceptance and remaining release requirements are resolved. The original static/demo deployment notes above describe the previous production version.

Wrangler is the Pages configuration source of truth. The initial dashboard-only Preview variables were ignored during a verified build. The browser-safe development URL/key/mode are therefore declared explicitly in wrangler.toml under env.preview.vars; the production configuration has no connection variables. Do not place database administrator credentials in this file. Official reference: https://developers.cloudflare.com/pages/functions/wrangler-configuration/#source-of-truth
