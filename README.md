# 小店有数 / XIAODIANYOUSHU

官网、商家后台、顾客预订网页和微信小程序的前端项目。

**当前版本是可交互前端，订单和个人资料保存在各自浏览器中。商家端与顾客端尚未通过服务端同步，没有真实身份验证、支付或会员权限校验。部署前端不等于已经可以接收真实订单。** 正式使用前请完成 [上线准备](docs/PRODUCTION-READINESS.md)。

## 在 VS Code 中运行

安装 Node.js 24，然后用 VS Code 打开整个项目文件夹，或打开 `XIAODIANYOUSHU.code-workspace`。在 VS Code 终端执行：

```sh
npm ci
npm run dev
```

- 官网：http://127.0.0.1:5173/
- 商家工作台：http://127.0.0.1:5173/#dashboard
- 会员方案：http://127.0.0.1:5173/#pricing
- 个人信息：http://127.0.0.1:5173/#profile
- 顾客端：http://127.0.0.1:5173/customer/

可以修改文件后刷新浏览器。没有第三方运行依赖，不需要数据库或密钥即可预览。

```sh
npm test       # 检查入口文件、业务计算、套餐迁移与资料保存
npm run build  # 生成 build/，可部署的前端文件
npm run preview # 在本机预览 build/ 的构建结果
```

## 项目结构

```text
apps/merchant/public/  官网与商家后台：HTML、CSS、JavaScript、图片和字体
apps/customer/public/ 顾客网页版：HTML、CSS、JavaScript、图片和字体
mini-program/         现有微信小程序源码，暂未同步本轮网页 UI 调整
scripts/              零依赖启动、检查和构建工具
.github/workflows/    GitHub 自动检查与构建
.vscode/              VS Code 任务
wrangler.toml         Cloudflare Pages 构建目录配置
```

商家业务计算位于 `apps/merchant/public/app.js`；个人资料和套餐位于 `account.js`；当前 Figma 规范在 `design-system.css` 和 `design-system.js`。顾客端逻辑位于 `apps/customer/public/store.js` 与 `app.js`。

## 套餐与设计来源

月度方案：Free 基础版 ¥0，Plus 日常版 ¥59，Pro 专业版 ¥99。默认先试用 Plus 5 天，到期可以续订或选 Free。当前只能保存方案偏好，额度和付费权限尚未执行；Pro 筹备中的功能有明确标记。

状态标签按 Figma `50:459` 的五个变体实现：70×23px，4px 圆角，12px 苹方，区分待包装、待取货和完成状态。侧栏店名使用 DingTalk JinBuTi。Figma 原稿：https://www.figma.com/design/Jq16KbopNbg8fzAUg9UKTq

商品照片为实拍示意素材，不是该店真实商品拍摄，来源记录在 `apps/merchant/public/assets/products/SOURCES.md`。项目未附开放源码许可证；发布前请确认图片、字体和自有素材的使用范围。

## GitHub 与部署

仓库：https://github.com/Ryzhhhh/XIAODIANYOUSHU

推送后 GitHub Actions 运行检查和构建。网站可通过 Cloudflare Pages 连接这个 GitHub 仓库自动部署，构建命令 `npm run build`，输出目录 `build`。具体步骤见 [部署指南](docs/DEPLOYMENT.md)。

GitHub Pages 不适合用来托管本项目的正式商业 SaaS 或交易功能；本项目没有配置 GitHub Pages 发布。源码中不包含 ChatGPT Sites 内部部署配置、凭据或浏览器业务数据。
