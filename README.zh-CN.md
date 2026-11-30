# dsh-auth-remote

[English](README.md)

DeepSeek Harness（DSH）的单用户远程登录插件，提供密码、TOTP、一次性备用码和可撤销会话。插件运行在 DSH 进程内，保护浏览器页面、API、流式响应和 WebSocket。

## 前置条件

- Linux（含 `/proc`）和 Node.js 24。DSH `0.2.2-rc.5` 要求 Node.js `>=24.9.0`。
- DSH `0.2.3-alpha.2`、`0.2.3-alpha.3` 要求 Node.js `^24.22.3 || >=26.13.1`。发布验证矩阵使用 `24.22.3`。
- 一个受支持的 DSH 版本和 `web` profile。一个账号及其会话属于该 profile。

## DSH 兼容性

**`0.4.1`** 声明下表十三个精确 DSH 版本，在 **`0.4.0`** 的十二版基础上新增 **`0.2.3-alpha.3`**。开发默认和推荐迁移宿主为上游 RC 预发布 **`0.2.2-rc.5`**。`0.4.1` 在 `0.2.3-alpha.2`、`0.2.3-alpha.3` 提供原生设备授权。参见[已发布支持历史](docs/support-history.zh-CN.md#plugin-0.4.0)及[支持规范](docs/support-policy.zh-CN.md)。

| DSH 版本        | 维护状态                                               |
| --------------- | ------------------------------------------------------ |
| `0.2.1-rc.1`    | 支持中；最低受支持版本                                 |
| `0.2.1-rc.2`    | 支持中                                                 |
| `0.2.1-rc.3`    | 支持中                                                 |
| `0.2.1-rc.4`    | 支持中                                                 |
| `0.2.1-rc.5`    | 支持中                                                 |
| `0.2.2-alpha.3` | 支持中                                                 |
| `0.2.2-rc.1`    | 支持中                                                 |
| `0.2.2-rc.2`    | 支持，`0.3.6` 的推荐宿主                               |
| `0.2.2-rc.3`    | 自 `0.3.7` 起支持                                      |
| `0.2.2-rc.4`    | 自 `0.3.7` 起支持                                      |
| `0.2.2-rc.5`    | 自 `0.3.7` 起支持，开发默认及推荐迁移宿主（RC 预发布） |
| `0.2.3-alpha.2` | 自 `0.4.0` 起支持，提供原生设备授权                    |
| `0.2.3-alpha.3` | `0.4.1` 新增，提供原生设备授权                         |

`0.2.1-alpha.3`、`0.2.1-alpha.4`、`0.2.1-alpha.5` 在 `0.3.6` 撤回维护承诺，最后支持插件为可获取的 `0.3.5`。技术准入仍为 `>=0.2.1-alpha.3`，包含预发布、无新增上限；通过必要检查的退役宿主可带告警运行，这不构成兼容承诺。退役日期及迁移方法见[支持规范](docs/support-policy.zh-CN.md)，历史精确组合见[双向支持历史](docs/support-history.zh-CN.md)。日期不会改变已安装插件行为，未知新版本也不继承精确支持。

`0.4.1` 在十一版精确宿主使用原生 Token/Cookie 桥接。其余通过技术准入的宿主要求 Connection provider、匹配的实装包身份和完整服务契约。任一必需检查失败均关闭受保护业务。精确协议例外见[支持规范](docs/support-policy.zh-CN.md#支持状态与运行准入)。

DSH `0.2.2-alpha.2` 在插件 `0.3.4` 因新解析 SDK 导致原生设置更新失败而退役；旧插件不能修复该依赖组合。迁移至推荐宿主和已验证的匹配插件，详见[退役例外](docs/support-policy.zh-CN.md#upstream-failure-exception)。

## 安装

npm 上可以获取 `0.4.1` 后，使用以下命令安装。

```sh
dsh --version
dsh plugin --profile web add dsh-auth-remote@0.4.1
dsh plugin --profile web list
```

请选择十三版声明宿主之一。已发布 `0.3.6` 仍可获取，保留其八版声明。离线安装时替换为已验证发布归档的绝对路径。已发布 `0.3.5` 仍可获取，保留含三个退役 Alpha 的十版历史声明。安装、初始化和运行服务须使用相同的数据目录及 profile。这些命令使用 DSH 默认的 `~/.dsh` 目录和 `web` profile。升级前先在独立 profile 演练，按[备份与回滚步骤](docs/deployment.zh-CN.md#备份恢复与变更)操作。

要在 DSH `0.2.3-alpha.3` 演练，请先核对 `0.4.1` 归档记录的 SHA-256，再使用精确版本的 DSH 二进制在全新 `DSH_HOME` 安装 tgz。后续命令继续使用同一 `DSH_HOME` 和二进制。请在独立检出目录按[本地验收步骤](docs/releasing.zh-CN.md#local-candidate-verification)构建和验收归档。

```sh
export DSH_HOME="$(mktemp -d)"
/path/to/exact/dsh --version
/path/to/exact/dsh plugin --profile web add /absolute/path/to/dsh-auth-remote-0.4.1.tgz
```

## 初始化账号

在真实交互终端中执行：

```sh
dsh plugin --profile web exec dsh-auth-remote init
```

输入一个用户名和 12–256 个 Unicode 字符的密码。密码不会回显，也不作为命令行参数传递。账号只能通过 CLI 创建。

默认 `requireTotp: false`，首次密码登录可选择绑定或跳过 TOTP；设为 `true` 可强制绑定。显示十个备用码时立即妥善保存：每个只能用一次，之后不能重新查看列表。

## 配置 web profile

最小化本机配置无需修改 profile 补丁：

```sh
dsh web --no-open --port 13090
```

打开终端打印的 `http://127.0.0.1:13090/` 地址。未登录导航会跳转登录页。未显式设置 `publicUrl` 时，插件根据监听的实际地址、协议和绑定端口生成根地址。`/auth-remote/ready` 用于检查服务是否就绪。

公网访问请按[部署指南](docs/deployment.zh-CN.md)和 [profile 示例](examples/web-profile-auth-remote.patch.yml)配置顶层 `publicUrl: https://dsh.example.com/`、`host`、`port`，并按示例在 profile 补丁中分别禁用原生 `webserver` 与 `authentication-token`。

监听支持具体 IPv4/IPv6 地址、HTTP，以及通过成对 `tlsCert`/`tlsKey` 配置的 HTTPS。`publicUrl` 必须是 HTTP(S) 根地址，不能带凭据、子路径、查询或片段；准入范围是唯一公开来源加字面回环地址。配置此值不会配置路由或 TLS。CLI 的监听和公开 URL 参数覆盖 profile 值。在较早的桥接宿主上，下游路由若需要原始公网 Host，按部署指南配置 `preserveOriginPaths`。

## 登录与账号管理

打开本机根地址或配置的公开 URL。在 DSH 侧栏账号菜单中进入 **设置 → 安全与登录**，即可查看本插件用户名、TOTP 状态、会话到期时间和有效会话数，修改密码、绑定或重新绑定 TOTP、在策略允许时关闭 TOTP，以及撤销会话。

密码或第二因素变更会撤销已有会话。密码会话默认有效 168 小时（`sessionHours`），服务重启后仍保留。退出当前会话会保留已签发的其他会话。退出所有会话需验证密码及已绑定的第二因素。TOTP 绑定成功后仅展示一次备用码，请保存并确认后重新登录。

也可通过命令管理：

```sh
dsh plugin --profile web exec dsh-auth-remote status --json
dsh plugin --profile web exec dsh-auth-remote reset-password
dsh plugin --profile web exec dsh-auth-remote reset-totp
dsh plugin --profile web exec dsh-auth-remote revoke-sessions
```

修改命令需要交互确认。命令提交后若响应丢失，先检查 `status`，再决定是否重试。

浏览器文案支持英、中、日、西、法、德、俄和巴西葡萄牙语。内嵌页面跟随 DSH 语言设置；独立登录页依次使用已记住的 DSH 偏好、浏览器语言、英文，不提供语言选择器。CLI 文案固定英语。

DSH `0.2.2-alpha.3`、`0.2.2-rc.1`、`0.2.2-rc.2`、`0.2.2-rc.3`、`0.2.2-rc.4`、`0.2.2-rc.5`、`0.2.3-alpha.2`、`0.2.3-alpha.3` 原生导航显示盾牌。其余五个宿主使用默认图标。

## 授权另一台设备

`0.4.1` 在精确 DSH `0.2.3-alpha.2`、`0.2.3-alpha.3` 提供此流程。用密码登录的主人（A）可在 **设置 → 远程连接** 复制普通应用地址。该页复用 DSH 原生远程连接面板，插件在授权设备时提供期限选择及所需的二次验证。受保护 profile 拒绝宿主原生启动 Token、原生会话 Cookie 和仅持 Token 的 `/connect`。

1. A 在 **设置 → 远程连接** 生成二维码邀请。页面同时保留一张有效码，可取消或替换。B 打开扫码邀请后直接进入工作区。二维码默认两分钟后到期。扫码需使用设备可访问的非回环入口。
2. B 点击登录卡片右上角的 **配对码登录**，页面立即发起配对申请。A 在 **设置 → 远程连接** 核对显示码和申请来源，逐条批准或拒绝。申请默认五分钟后到期。配对页支持重新申请、取消和响应不确定时恢复。
3. 每次发码或批准时，A 可选 1、3 或 7 天，默认 3 天。已绑定 TOTP 时每次须提供当前动态码或一枚未用备用码。未绑定的 A 满足现有登录策略后可直接授权。取消和拒绝无需加验。

B 可正常使用工作区。期限从首次领取成功起固定，`sessionHours`、A 的剩余时间、重试、刷新和重启均不影响。只有 A 会话能授权设备。A 退出或自然到期后，其待领取授权失效，已领取 B 保留至自身到期。B 退出仅结束本次会话。全局撤销清除两类会话和待领取授权，失效会话的 SSE 和 WebSocket 随即关闭。

## 登录 DeepSeek 官方账号

在 `0.2.2-rc.2`、`0.2.2-rc.3`、`0.2.2-rc.4`、`0.2.2-rc.5`，适配保留原生账号入口和通知子槽。在 `0.2.3-alpha.2`、`0.2.3-alpha.3` 上，插件将手动回调交给原生提供者，沿用本次授权的 PKCE 和 state。其他通知入口使用公开注册。本地协议替身验证授权与通知，跨产品通知本地化映射仍待验证。

远程 DeepSeek 账号登录默认开启（`manualAccountLogin: true`）：

1. 在账号菜单中选择“登录”，再点击步骤说明弹窗中的“打开登录页”。
2. 在新标签页完成官方登录。随后回环地址可能显示连接失败或 404，该页面无需正常打开。
3. 复制包含 `code` 和 `state` 的完整回调 URL，粘贴到原 DSH 标签页的“完整回调地址”，再点击“确认登录”。

整个过程中保留原 DSH 标签页。弹窗被浏览器拦截时，可使用弹窗内的授权链接。无需本地监听器、SSH 隧道或浏览器扩展；插件在 DSH 内部分发回调，不会请求粘贴的地址。授权十分钟后过期，关闭弹窗或撤销发起授权的会话会取消本次授权；过期或失败后须重新开始。

授权开始前，“使用 API Key”会打开 DSH 原生凭据编辑器，账号菜单中也有同一入口；授权进行中时，次要按钮用于取消本次授权。

**设置 → 安全与登录 → 登录配置** 中的开关控制新的手动授权，并保存在 profile 中。关闭后恢复原生登录入口，保留进行中的授权和已有官方账号凭据。原生登录仍要求浏览器能够访问回调地址。

在 DSH `0.2.3-alpha.3`，原生 `accountSignIn.open()` 在调用者拥有 `account/watch` 权限时遵循同一已保存偏好。

## 接入反向代理

参见[反向代理指南](docs/reverse-proxy.zh-CN.md)以及 [Nginx](examples/nginx.conf) 或 [Traefik](examples/traefik-dsh.yml) 示例。保留浏览器原始 Host、Origin、WebSocket 升级和流式响应。TLS 可在代理终止；将其精确 HTTPS 根地址设为 `publicUrl`。保持 DSH 监听私有，不要缓存认证响应。

验收目标为 Linux、Node.js 24、Chromium、原生 IPv4/IPv6 HTTP/HTTPS 和既有 Node 转发拓扑。其他平台/浏览器、真实非回环 IPv6 网卡、Nginx/Traefik 二进制及真实外部授权未由这些测试证明。精确边界见部署与开发指南；本地验证与 GitHub Actions、发布分开记录。

## 文档

[部署指南](docs/deployment.zh-CN.md)介绍配置、profile 备份和运维细节；从源码构建与测试请阅读[开发指南](docs/development.zh-CN.md)。变更见[更新日志](CHANGELOG.zh-CN.md)，参与项目请阅读[贡献指南](CONTRIBUTING.zh-CN.md)和[发布指南](docs/releasing.zh-CN.md)。项目采用 [MIT 协议](LICENSE)。
