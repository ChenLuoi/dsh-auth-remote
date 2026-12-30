# 测试指南

[English](README.md)

`0.5.3` 完整目标为 `0.2.1-rc.5`、`0.2.2-rc.1`、`0.2.2-rc.2`、`0.2.2-rc.3`、`0.2.2-rc.4`、`0.2.2-rc.5`、`0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1`。开发与默认验证宿主为上游 Alpha `0.4.1-alpha.1`。公开 `0.4.1` 的十三版验收身份见[发布记录](../docs/support-history.zh-CN.md#publication-0.4.1)。

使用带 `/proc` 的Linux、Node.js `24.22.3`、pnpm 12.5.1和Playwright Chromium：

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm check
```

| 分组   | 开发命令                | 契约                                                                                                             |
| ------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 单元   | `pnpm test:unit`        | 认证、TOTP/备用码、会话、Origin、语言、存储/锁、精确支持、consumer/归档/索引与workflow拒绝                       |
| 集成   | `pnpm test:integration` | 真实HTTP/WebSocket、原生就绪、cookie、变更/撤销、原生账号PKCE、资源流式响应/背压                                 |
| CLI    | `pnpm test:cli`         | 真实归档/profile执行、私有终端输入、固定英语、profile访问前拒绝--lang、稳定JSON、Unix socket、离线锁及不确定结果 |
| 浏览器 | `pnpm test:browser`     | 精确原生DSH、匿名/登录/安全/设置/工作区/聊天/上传/预览、SSE/WebSocket、TLS/代理与生命周期                        |

开发CLI/browser包装命令会重建/重打包，最终循环必须使用[固定归档运行器](../docs/development.zh-CN.md#消费固定归档)。`DSH_TEST_VERSION` 只接受上述十四版；`DSH_TEST_BIN` 必须报告所选精确版本。`DSH_TEST_BROWSER` 可指定程序，否则使用受管理Chromium。测试runtime位于 `.cache/test-runtime/<version>`，profile临时创建；普通开发/smoke使用 `.dev`，固定归档smoke独占新建且带标记的短 `.cache/v-*`、独立runtime/home和 `--port 0`。不得使用真实账号目录。

runtime采用pnpm copy安装，HMR/故障编辑前核对普通文件nlink=1。`isolatedDshEnv` 仅允许指定Host环境变量，移除真实凭据/端点；浏览器移除环境代理。首次输入测试key前将原生模型baseURL指向本地替身，不预置key、不关闭onboarding。UI用例模型调用为零；代理聊天只允许预期本地聊天/标题POST，fixture关闭时校验意外请求。[TLS夹具指南](fixtures/tls/README.md)说明专用证书、SAN、信任和浏览器pin；私钥/profile/task/截图/证据不入npm。真实IPv4/IPv6 HTTP/HTTPS及Node转发不可用就失败，不静默跳过。

provider 宿主的原生引导等待预览确认与凭据保存的响应，然后进入下一个界面。失败诊断记录端点、HTTP 状态及可见步骤。代理用例分别核对实际聊天、标题请求，并在本地模型响应后检查生成的标题。

`integration/account-login.test.ts` 使用锁定的真实 `@deepseek-ai/dsh-deepseek-account@0.4.1-alpha.1` 和本地Platform，检查PKCE/redirect相等、state/URL/会话归属、一次回调、取消/到期/重试。浏览器使用逐版真实安装provider；观测明确选择旧platform包或合并account包，仅在不存在effectiveConfig访问器的旧宿主回退config，旧宿主保持自己的实际SDK链。

在 `0.4.1-alpha.1`，集成夹具同时加载登录服务和 `@deepseek-ai/dsh-deepseek-account-notifications`。运行时回执核对 WebApp 依赖与版本，浏览器验证各宿主原生通知界面。Loader 观测优先读取 `isReady` 和 `id`，缺少这些字段的旧宿主保留状态和 UID 检查。

十四个完整目标要求手动登录和设置：说明优先、失败loopback导航后粘贴确认、弹窗阻止、初始/延迟偏好读取、镜像失败/暂缺、已接纳设置及进行中授权。检查八语实际访问集合、明暗/窄屏、安全概览/弹窗、键盘/焦点、TOTP/备用码复制和退出/撤销后偏好，截图遮蔽秘密。原生语言目录不改；旧locale缓存继续忽略/保留，已发布0.2.0技术拒绝夹具保留历史中文CLI契约。

两个必注册的 `0.2.2-rc.2`、`0.2.2-rc.3`、`0.2.2-rc.4`、`0.2.2-rc.5` 账号用例各准备独立私有原生runtime，保留entry/children/inject/options/disposer归属，执行真实客户端/原生组件源码HMR、true/false、卸载/重装、第三方后写、停用wrapper委托、挂起describe和活动授权取消。本地通知list/content/events覆盖语言和生命周期，外网/模型请求及page errors为零。跨产品通知本地化映射未完全验证；私有观测点和证据边界见[库存](../docs/legacy-compatibility.zh-CN.md) `DSH-ACCOUNT-SLOT-001`。

`live-config.spec.ts` 观测真实Loader引用/fiber、auth/store/锁/监听器和SSE/WebSocket连续性，执行true→false→true→false及重启。`account-login.spec.ts` 以普通sessionHours变更执行真实配置HMR，检查独立Settings排队和真正嵌套拒绝；源码HMR故障先在导入失败时保留原实例，再于替换实例初始化后抛错，核验清理/回滚、锁nonce、mux关闭及恢复保存。canonical file URL、显式watch root及被动公开日志不替代原生HMR服务。

十四个完整目标的 `startup-compatibility.spec.ts` 都只破坏安装插件副本：不兼容engines触发Loader skip且不导入；自身准入范围故障触发导入后拒绝。profile独立禁用原生webserver，进程自然非零退出，TCP/HTTP/readiness/WebSocket均拒绝，上游包身份/依赖图/候选字节不改。 十三组相邻往返核对原密码会话与设置。`0.2.2-rc.5` 和 `0.3.0-rc.1` 双向显式刷新，验证 Connection 切换时的委派会话。Token 对切前驱时使用原生提示，provider 对双向使用原生提示。`0.2.1-rc.5` 无前驱和 LiveShare 用例。精确组合见[跨版本验证](../docs/development.zh-CN.md#跨版本验证)。

`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 的 `tests/browser/startup-compatibility.spec.ts` 以四个独立用例验证原生 `.credentials.yaml` 的格式错误、不支持的版本、权限过宽及路径激活失败。真实 Loader 须诊断必需的 credentials 服务，启动期间拒绝受保护业务，自然退出后不监听。恢复原生文件后复用旧插件会话并核对重新登录。既有插件 Loader 拒绝和 `auth-state.json` 损坏用例保留。

在 `0.2.1-rc.5` 和 `0.2.2-rc.1` 验证三域旧表单，在 `0.2.2-rc.2`、`0.2.2-rc.3`、`0.2.2-rc.4`、`0.2.2-rc.5`、`0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 验证独立计费，在 `0.2.2-rc.5`、`0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 验证搜索提供方自动选择、清除覆盖和重启。覆盖拒绝保存、凭据替换与移除、持久化、匿名与撤销拒绝。十四版均通过本地替身核对全局、会话、侧栏 More 及原生模型控件，模型、Search、Fetch 和外网请求计数为零。

在 `0.2.2-rc.1`、`0.2.2-rc.2`、`0.2.2-rc.3`、`0.2.2-rc.4`、`0.2.2-rc.5`、`0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 实测原生 viewer/index/carrier、资源、fallback ETag 及 HTTPS 与代理 Mux 的到期和撤销。传输由原生 Gateway 与 ws 负责。这些精确版本核对原生盾牌的生命周期。`0.2.1-rc.5` 使用宿主默认图标。访客客户端仅获得访客能力。

`0.5.3` 以 `remote-delegation.spec.ts` 验证完整目标的登录路径。已发布版本的原型证据保留在各自发布记录。

在 `0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1`，`account-login.spec.ts` 验证公开账号入口权限、已保存偏好、HMR、本地 PKCE、手动回填和原生通知显示与关闭。`remote-delegation.spec.ts` 使用已安装的候选验证原生扫码、配对、Hub 登记、指定设备退出及会话撤销。

扫码与配对在八个完整验收的 provider 宿主上各自登记独立 TAP 用例，各自初始化独立 profile 并使用独立浏览器。验收器对任一用例漏注册均拒绝。

`rc-navigation.spec.ts` 在 `0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 通过远程 Web、桌面回环和 TLS 代理检查原生目录框，并复验远程 HMR 后的注册。另有 `0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 编辑用例验证多目录持久化、新会话的主目录和工作区权限。

LiveShare 是默认关闭的可选插件。本地 business Origin 夹具使用真实 Connection Fetch，在 `0.2.2-rc.1`、`0.2.2-rc.2`、`0.2.2-rc.3`、`0.2.2-rc.4`、`0.2.2-rc.5` 使用 Start 和 Redeem，在 `0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 使用 Start 和 Status。核对原生准入与已验证 Origin、Token 路径 Start 和 Redeem 后恢复头部，以及 provider 路径 Status 保留头部。浏览器覆盖 HTTP、HTTPS、转发、HMR、匿名和撤销拒绝。

`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 必跑上传用例使用实装 viewer carrier 和原生 owner gateway，通过本地 Relay 替身向隔离 profile 上传文件与图片。用例检查连续偏移、完成、会话范围、取消、撤销及原始端点的 owner 限制。生产 Relay、OAuth 和访客模型流量未纳入测试。

ordinary 与 full 均执行十四版 CLI、完整 browser 和 smoke，共 42 键。安装兼容和历史退役宿主无逐版测试。

三条升级路径均从已核验的 `0.5.2` 归档与 DSH `0.4.0-alpha.1` 起步，分别升至 `0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1`。旧宿主仅用于建立升级前的 profile，不进入候选完整验收矩阵。 使用 `--from-archive`、`--archive` 和 `--sha256` 运行 `tests/upgrade/plugin-upgrade.ts`，在 `.cache/plugin-upgrade/` 查阅报告。

历史维护退役专项见 `0.3.6` 发布记录。

每个producer记录源码/归档身份；消费者sidecar保留旧report schema，将原始JSON/TAP/日志关联真实CLI、lock、SDK 链（八个 Core 包及 Base、Account，provider 宿主包含 Hub）及私有copy receipt。索引按套件要求primary、独立smoke、精确前版及两个private-account runtime；遗漏receipt和引用、摘要/报告不符、混producer、partial均失败。完整套件必注册名还拒绝缺失账号/通知/Search/Origin/viewer/资源/mux/HMR/图标真实用例，逐版显式空文件例外不计作实际用例。CI严格检查成功/预期skip，包外上传原始证据和producer索引；最终发布消费同一归档，循环禁止build/pack。

测试边界为 Linux、Node.js `24.22.3`、Chromium、原生回环IPv4/IPv6 HTTP/HTTPS及既有Node转发。其他平台/浏览器/Node大版本、真实非回环IPv6网卡、Nginx/Traefik二进制、真实外部授权、付费provider及跨产品通知本地化未验证。完整备份、独立profile及匹配宿主/插件/配置/完整数据的回退见[部署指南](../docs/deployment.zh-CN.md)。
