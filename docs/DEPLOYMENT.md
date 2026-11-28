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
4. 构建命令填写 `npm run build`，构建输出目录填写 `build`。
5. Node 版本设置为 24，开始部署。
6. 部署完成后检查官网 `/`、商家 `/#dashboard`、顾客 `/customer/`。
7. 后续推送 `main` 会触发新的部署；需要自有域名时，在该项目的 Custom domains 中添加域名。

当前没有运行时第三方依赖，构建仅复制静态资源。不需要将 API Token 写入代码。首次连接云账号或产生付费资源时，需要你在自己的账号中确认。

这是前端的线上预览。**真实接单必须先完成服务端改造**，见 `PRODUCTION-READINESS.md`。不要在前端中写数据库管理员密钥或支付商户私钥。

## 4. 本机验证构建产物

```sh
npm run build
npm run preview
```

确认两个端的资源都能加载。使用 URL 路由和 hash，不要通过双击 HTML 的 `file://` 方式验收。

## 参考资料

- Cloudflare Git 集成：https://developers.cloudflare.com/pages/get-started/git-integration/
- Cloudflare GitHub 集成：https://developers.cloudflare.com/pages/configuration/git-integration/github-integration/
- GitHub Pages 限制：https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits
