# X History 1.5.2 更新提审清单

候选包含免费本地历史、多账号、本地 AI 搜索与可选付费 Pro。此清单不代表已部署、提交或发布。

## 1. 确认更新目标

- [ ] 打开 [Chrome 开发者后台](https://chrome.google.com/webstore/devconsole/)，选择[现有 X History](https://chromewebstore.google.com/detail/jijknbffmnjebeklhmmfldhgkefgcdoo) 的更新入口。核对 ID 为 `jijknbffmnjebeklhmmfldhgkefgcdoo`，核对 1.5.2 高于该项目已上传的版本。不要新建项目或更换公钥。
- [ ] 使用隔离配置和合成数据，在旧版上创建记录，原地升级同 ID 候选，验证归属不明的旧记录保留在独立归档，不自动分配或上传。不要卸载旧版来模拟升级，也不要在个人真实配置中覆盖安装。
- [ ] 本地打包与商店发布分开执行。检查当前的 `.github/workflows/publish.yml` 和 `store/publish.sh`，准备阶段不要推送发布标签、触发发版或调用发布脚本。

## 2. 上线前逐项核验

2026-12-23 已验证双语隐私页和限时审核收件箱。两个独立 Chromium 配置用正式包、正式 API 和合成 X 页面完成免付费审核流程。提交前确认审核窗口覆盖预计审核期，当前截止时间为 2027-01-22 05:14 UTC。请使用测试 X 账号。仅将专用收件箱凭据及说明填入 [Test instructions](https://developer.chrome.com/docs/webstore/cws-dashboard-test-instructions)。

- [ ] 按 [Worker 说明](../worker/README.md) 和 [支付说明](../worker/BILLING.md) 确认生产 Workers、独立 D1 数据库及迁移、定时清理、真实验证码邮件和限流。核对 manifest、src/cloud.js、Worker 路由、商店和政策中的 API 主机均为 `api.x-history.robinren.me`，生产环境禁用开发发件箱。
- [ ] 确认 X History 的 Creem 正式商店、商家信息、月付与年付商品、币种与价格、续费、取消、退款条款和支持渠道。检查正式密钥、Webhook 验签与权益刷新。测试环境验证支付成功、取消、续费、退款与到期，不把测试价格或测试结果当成生产配置。
- [ ] 核实 [官网](https://x-history.robinren.me)、[隐私政策](https://x-history.robinren.me/privacy.html)、[支持页面](https://github.com/robinv8/x-history/issues) 及发布者邮箱可用。官网由 docs/ 托管，发布前检查 docs/privacy.html 正文与 store/privacy.html 一致，公开链接无需登录且展示目标版本政策。核对最后更新日期。
- [ ] 准备可复现的审核专用登录与已授权 Pro 访问路径。用与上传包相同的生产配置，在干净配置中实测审核人员能独立完成邮箱验证、访问付费功能且无需实际付款。确认 X 登录前提及测试数据可用。缺少可用路径时先解决，再提交审核。

## 3. 构建与检查候选包

在项目根目录执行。首次准备模型需联网，校验与扩展内搜索可离线完成。

```sh
node scripts/prepare-semantic.mjs
node scripts/prepare-semantic.mjs --check
node --test test/*.test.*
bash store/pack.sh
python3 store/release.py check
unzip -l dist/x-history-1.5.2.zip
```

- [ ] 检查 ZIP 内的 manifest 版本、公钥、生产主机、图标、Pro 页面、src/semantic/ 下的模型、分词器、运行时、许可与 NOTICE。`store/release.py` 会扫描打包文件，确认没有 jsDelivr 等远程脚本地址，也没有 `fetch` → `createObjectURL` → `import()` 的远程模块加载。校验打包后的扩展可加载，安装后无需下载代码或模型。排除开发密钥、账号、日志、测试数据和本地或预发布 API。
- [ ] 仅使用 `dist/x-history-1.5.2.zip` 作为商店更新包。不要上传仓库、`dist/pro-local/` 或 `dist/pro-staging/`。后两者使用不同 ID，只供独立测试。

## 4. 功能回归与审核路径

1. **免费功能**　新配置登录 X，访问帖子并互动，打开侧栏 Local History。验证普通与窄侧栏、返回和刷新、单删、取消筛选后清空当前账号。无需登录 Pro。
2. **本地搜索**　用合成中英文帖子验证关键词优先、语义补充、输入法、快速改词和清空取消。加载历史后断网，验证无需远程模型或查询接口。检查 @用户名、纯数字 ID 和帖子链接只做关键词搜索。
3. **多账号**　在 X 切换账号，确认旧结果清除、默认跟随当前账号。筛选中测试全部账号与有旧记录时的归档，确认不能跨账号一键清空。账号不明时暂停记录，多个 X 标签账号冲突时暂停同步。
4. **可选订阅**　从工具栏或历史页进入 Pro，验证码登录。核实月付与年付入口、付款后权益刷新和管理续费入口。在干净配置上确认登录或购买不会自动上传。仅在独立测试环境完成测试交易。
5. **同步**　保持 X 标签打开且账号一致。用两个配置登录同一 Pro 和 X 账号，分别开启同步，检查仅新活动和包含已有记录两种模式都能下载该库。切换 X 账号另行授权，确认不同库互不覆盖。验证单删传播、停用、退出、JSON 导出、删除测试云端库保留本机副本、过期恢复及定时清理。
6. **审核说明**　在私密审核渠道提供经验证的访问步骤、所需测试账号访问方式、验证码获取方法、免费与付费分界、测试数据和恢复步骤。使用 [LISTING.md](LISTING.md) 的审核备注，禁止使用个人账号、公开凭据、生产支付卡或要求审核人员实际付款。

使用完整 Chromium 和 Playwright 时，可运行 `node test/fixture/upgrade-smoke.cjs` 在临时配置中原地重载。需要本地保留旧版本提交 229037d。把候选 ZIP 解压到空目录，设置 `XH_UNPACKED_DIR` 指向其绝对路径后运行 `node test/fixture/semantic-smoke.cjs`，检查正式扩展 ID 和断网搜索。

## 5. 更新现有商店项目

运行 `python3 store/release.py live` 检查正式 API、隐私页及正式验收状态。人工核验要求与自动化流程见 [AUTOMATE.md](AUTOMATE.md)。

- [ ] 由发布负责人实际核验生产后端和支付后，再为对应版本设置发布环境中的 `XH_LIVE_VERIFIED_VERSION`，执行 `python3 store/release.py live`。该检查只探测 API、公开政策与发布配置，无法验证真实交易或 Webhook。
- [ ] 上传候选包后核对后台解析出的版本和名称。按 [LISTING.md](LISTING.md) 填写中英文描述、可选付费、类别、网站、支持链接、隐私政策和单一用途。复核图标与截图，使用本版真实界面及合成内容展示列表、搜索、账号筛选与 Pro 授权选项，遮蔽邮箱、订单和真实历史。
- [ ] 逐项说明 storage、webNavigation、alarms、offscreen 与 x.com、twitter.com、api.x-history.robinren.me 的访问用途。说明本地打包的 WebAssembly、模型和运行时，以及无远程代码。
- [ ] 如实声明浏览历史、网站内容、用户活动、个人标识、认证信息和订阅支付元数据。说明可选账号与云端功能会离开设备，只有明确授权才上传历史。区分 Cloudflare、Creem、头像加载和官网可选统计。不得选择整个扩展仅本地处理。
- [ ] 对照最终包核对数据用途承诺、不出售数据、不作无关用途或信用评估。确认所有前置项通过，再按实际授权提交审核。分别记录提交、审核和发布状态。
- [ ] 发布后在已有测试配置验证同 ID 自动升级、权限提示与数据保留，并在全新配置验证安装、登录与同步。监控登录、账单和同步错误，不记录验证码、令牌或帖子内容。
