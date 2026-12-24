# 自动发布到 Chrome Web Store

## 当前版本的发布条件

本项目更新现有商店项目 `jijknbffmnjebeklhmmfldhgkefgcdoo`。只准备候选包时执行 `bash store/pack.sh` 和 `python3 store/release.py check`，两者均不访问商店。ZIP 使用固定文件清单，旁边的 SHA-256 文件供复核。

本机和 GitHub Actions 共用 `store/publish.sh`。推送 v 开头的标签或手动运行工作流会尝试上传并提审。先按 [PUBLISH.md](PUBLISH.md) 验收正式登录、Creem 月付与年付、回调、权益和同步。验收完成后才将 `XH_LIVE_VERIFIED_VERSION` 设为当前版本号。本机用环境变量，CI 用同名仓库变量。这个版本号记录人工验收，不能替代付款测试。

`python3 store/release.py live` 只读检查生产 API 的未登录响应、公开隐私政策和版本验收标记。未通过时上传与提交都会停止。若只执行 `--publish-only`，请另外在后台确认已有草稿就是验收过的包。

## 一、配置发布凭据

在[开发者后台](https://chrome.google.com/webstore/devconsole/)核对现有项目和发布权限。

### 1. 打开 Chrome Web Store API

1. 打开 [Google Cloud Console](https://console.cloud.google.com/)
2. 新建或选择一个项目
3. **API 和服务 → 库** → 搜索 **Chrome Web Store API** → **启用**

### 2. 创建 OAuth 客户端

1. **API 和服务 → 凭据 → 创建凭据 → OAuth 客户端 ID**
2. 应用类型选 **桌面应用**（Desktop）
3. 创建后得到：
   - `Client ID`
   - `Client Secret`

若提示配置 OAuth 同意屏幕：选 **外部**，填应用名，测试用户加你自己的 Google 账号即可。

### 3. 拿 Refresh Token

推荐用 [OAuth 2.0 Playground](https://developers.google.com/oauthplayground/)：

1. 右上角齿轮 ⚙️ → 勾选 **Use your own OAuth credentials**
2. 填入刚才的 Client ID / Secret
3. 左侧 scope 填（或搜索）：

   ```
   https://www.googleapis.com/auth/chromewebstore
   ```

4. **Authorize APIs** → 用开发者账号登录 → 允许
5. **Exchange authorization code for tokens**
6. 复制 **Refresh token**（长期有效，妥善保管）

更细的图文也可见：  
https://github.com/fregante/chrome-webstore-upload/blob/main/How%20to%20generate%20Google%20API%20keys.md

### 4. 写入本地环境变量（勿提交 git）

在项目根目录：

```bash
cp -n store/env.example .env
```

编辑 `.env`（已在 `.gitignore`）：

```bash
EXTENSION_ID=你的扩展ID
CLIENT_ID=xxx.apps.googleusercontent.com
CLIENT_SECRET=xxx
REFRESH_TOKEN=xxx
# 可选：只上传不自动提交审核则设为 0
AUTO_PUBLISH=1
# 可选：商店处理大包时等待的秒数（CLI 默认 0，会因 IN_PROGRESS 立刻失败）
CWS_MAX_AWAIT_IN_PROGRESS=300
```

---

## 二、之后每次发版

```bash
# 1. 改 manifest.json 的 version（必须比商店上更高）
# 2. 打包 + 上传（+ 可选发布）
./store/publish.sh
```

脚本会：

1. 运行 `pack.sh` 生成 zip  
2. 用 [chrome-webstore-upload-cli](https://github.com/fregante/chrome-webstore-upload-cli) 上传；若商店返回 `IN_PROGRESS`，默认最多等待 300 秒（可用 `CWS_MAX_AWAIT_IN_PROGRESS` 覆盖）  
3. 若 `AUTO_PUBLISH=1`，再调用 publish 提交审核  

也可以分步：

```bash
./store/pack.sh
./store/publish.sh --upload-only   # 只上传，不 publish
./store/publish.sh --publish-only # 对已上传包提交审核
```

---

## 三、GitHub Actions（可选）

若要用 CI 自动发版，把同样 4 个值放进仓库 **Secrets**：

- `EXTENSION_ID`
- `CLIENT_ID`
- `CLIENT_SECRET`
- `REFRESH_TOKEN`

仓库已配置 [.github/workflows/publish.yml](../.github/workflows/publish.yml)。仅在准备提交时触发工作流。
