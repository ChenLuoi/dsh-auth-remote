# 开发指南

[English](development.md)

候选 `0.5.3` 的开发与默认验证使用上游预发布 `0.4.1-alpha.1`。上一版的已验收矩阵见 [`0.5.2` 发布记录](support-history.zh-CN.md#publication-0.5.2)。

开发与候选套件使用 Linux（需 `/proc`）、Node.js `24.22.3`、pnpm `12.5.1` 和 Playwright Chromium。默认宿主 `0.4.1-alpha.1` 要求 Node `^24.22.3 || >=26.13.1`，插件引擎维持 `>=24`。

兼容声明或适配变更前，先阅读 [Legacy 兼容维护清单](legacy-compatibility.zh-CN.md)。共同复核运行时准入、测试目标、CI 和用户声明；适用版本退出支持集合时同次清理专属运行时代码及测试。旧插件配置按自身迁移策略退役，保留共享安全逻辑，并用完整版本号与精确版本证据同步更新中英文清单及两个维度的矩阵。

## 准备和检查源码检出

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm check
pnpm pack:local
pnpm smoke
```

`pnpm check` 依次执行类型、格式、构建、包/部署/文档检查，以及单元、集成、CLI 和浏览器测试。`pnpm pack:local` 在静态检查后写出 `artifacts/dsh-auth-remote-0.5.3.tgz`，不会发布。`pnpm smoke` 会先再次运行 `pack:local` 重建/打包新候选，再安装到隔离DSH_HOME并短暂启动固定宿主，检查ready、匿名重定向/拒绝和在线CLI状态后停止。它不消费先前冻结摘要；固定归档应使用 `verify:packed --suite smoke`。

## 使用隔离开发 profile

```sh
pnpm dev:prepare
pnpm dev:install
pnpm dev:start
```

脚本只管理当前源码目录下的 `.dev/runtime-<version>` 和 `.dev/dsh-home`，默认监听 `127.0.0.1:13090`。终端的 `DSH_HOME` 若指向其他位置，或开发路径为符号链接，脚本会拒绝执行。即使版本号不变，`dev:install` 也会重建并安装当前压缩包。`dev:start` 在前台运行，Ctrl+C 停止。可在另一个终端执行 `pnpm dev` 监听源码，但重建后仍需重新 `dev:install` 并重启 `dev:start` 才会载入新包。

直接查看状态时显式使用同一隔离 home：

```sh
DSH_HOME="$PWD/.dev/dsh-home" "$PWD/.dev/runtime-0.4.1-alpha.1/node_modules/.bin/dsh" plugin --profile web exec dsh-auth-remote status --json
```

开发 home 可能含测试账号数据，须保持私有，不要提交或复制到部署 profile。

## 测试边界

`pnpm test:unit` 覆盖认证状态机、TOTP、备用码、来源策略、翻译、存储持久性和锁恢复。`pnpm test:integration` 使用真实 HTTP/WebSocket socket 验证原生就绪、Cookie、来源判定与撤销。`pnpm test:cli` 构建真实压缩包，并用隔离 profile/Unix socket 验证交互与非交互命令。`pnpm test:browser` 用临时 profile 启动所选的 DSH 版本，验证登录、安全与登录页、原生设置、工作区、上传/预览、SSE、WebSocket 和 HTTPS 转发链。

浏览器网络链路使用 Node HTTP/HTTPS 转发器。`tests/fixtures/tls/` 下的专用自签证书与私钥仅为测试夹具，不进入安装包，也不是部署凭证。聊天使用本地模型替身；不执行真实第三方授权或付费模型请求。默认浏览器为 Playwright Chromium；`DSH_TEST_BROWSER` 可选择本地浏览器程序，`DSH_TEST_BIN` 仅在报告所选精确版本（默认 `0.4.1-alpha.1`）时可替换 DSH 二进制。

共享 Host 环境由 allowlist 构造，清除真实模型凭据/endpoint；浏览器清除 ambient 代理变量。`localModelEndpoint` 在首次输入 Key 前把原生 llm-deepseek baseURL 指向本地 HTTP 替身，不预存 Key、不关闭引导。UI 专项要求零模型调用；代理聊天只接纳本地 chat 和原生 session-title 两次 POST。计数在 fixture 关闭时检查，异常请求使测试失败。

profile 使用官方 browse 后端，每层目录最多列出 1,000 项，具备桌面条件的回环启动也采用此方式。`workspace directory` 浏览器用例通过 DSH 的工作区控件验证该后端。使用常驻 Factory 的宿主由适配层在 owner 页面连接三个目录流程。旧组合与新组合的精确适用版本见 [DSH-DIRECTORY-001](legacy-compatibility.zh-CN.md#dsh-directory-001)。 候选宿主 `0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 还声明工作区编辑的第四个入口，共用同一个浏览器 Factory。

原生配对适配层保留 Host 的轮询契约，会话持久化完成后才交付。`remote authorization` 和 `delegated sessions` 浏览器用例通过 provider 宿主上的真实扫码和配对控件验证。同步契约由独立集成仿真检查。精确版本和证据见 [DSH-PAIRING-001](legacy-compatibility.zh-CN.md#dsh-pairing-001)。

设备登记使用实际安装的 Hub 服务和会话的原生 Peer。`tests/integration/device-hub.test.ts` 用精确 provider SDK 验证目录隔离、浏览器在线上报和离线条目恢复。原生目录资源经 `deviceHub/list` 读取同一份会话范围内的结果。适用关系和生命周期见 [DSH-DEVICE-HUB-001](legacy-compatibility.zh-CN.md#dsh-device-hub-001)。

受保护的指定退登命令是原生 Hub 退登入口。事务提交并关闭该设备上受跟踪的连接后，插件凭据签发方才确认成功。集成测试在重命名前注入落盘失败，并验证同一请求可在 60 秒内复用加验结果。启用 TOTP 时，未完成的请求在窗口到期后需要重新加验。重放已完成的回执只返回完成结果，不会再次撤销会话。

`device management UI` 用例检查原生设置设备入口、临时设备行禁用退出、插件加验弹窗、短暂的状态轮询失败，以及会话关闭后的重连。用例验证八种语言和原生明暗主题，截图在窄屏且尚未输入第二因素时采集。

DSH 测试运行时位于 `.cache/test-runtime/<version>`，与源码依赖分别固定。宿主服务和 React 不打入客户端 bundle。[部署指南](deployment.zh-CN.md)说明 profile 与备份规则。

隔离验证安装使用 pnpm 的文件复制模式，避免不同 profile 共享包文件的硬链接元数据变化触发 DSH 客户端热重载。

当前支持见 [README](../README.zh-CN.md#dsh-兼容性)与[支持规范](support-policy.zh-CN.md)，发布事实见[双向历史](support-history.zh-CN.md)，适配证据见库存。不能用当前 manifest 推导旧发布声明。

## 跨版本验证

`DSH_TEST_VERSION` 只接受 `0.2.1-rc.5`、`0.2.2-rc.1`、`0.2.2-rc.2`、`0.2.2-rc.3`、`0.2.2-rc.4`、`0.2.2-rc.5`、`0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1`。默认 `0.4.1-alpha.1`，`DSH_TEST_BIN` 必须报告所选精确版本。普通与全量均要求十四版完整 CLI、browser 和 smoke。Host 与 Client 类型检查使用精确 `0.4.1-alpha.1` 开发 SDK。独立的 `pnpm typecheck:rc5` 使用精确 `0.3.0-rc.5` SDK 检查两个入口。账号集成连接真实 Connection、Remote、Gateway 和账号服务，请求发送至本地 Platform 替身。Token 桥接与原生 HTTP 集成通过 `tests/sdk/token` 在隔离进程使用 `0.2.2-rc.5`。所有宿主消费同一客户端构建，React 与 DSH 模块由宿主提供。十四版均要求验证真实Loader、模型runtime context/`DSH_WEB_URL`与IPv4/IPv6 HTTP/HTTPS安全边界，传输不可用即失败，不跳过。

```sh
DSH_TEST_VERSION=0.2.1-rc.5 pnpm test:cli
DSH_TEST_VERSION=0.2.1-rc.5 pnpm test:browser
DSH_TEST_VERSION=0.3.0-rc.4 pnpm test:cli
DSH_TEST_VERSION=0.3.0-rc.4 pnpm test:browser
```

浏览器测试把浅色／深色、桌面／窄屏截图保存在 `.cache/ui-review/<version>`，供人工检查。安全页的 CSS 在插件生效时注入、销毁时移除，所有选择器只作用于插件页面，并直接引用宿主 `--dsw-*` 主题变量。独立登录页使用 dsh 0.2.0-rc.1 的主题变量子集并跟随系统配色，不读取登录前不可用的宿主设置。

官方账号集成使用锁定的 DSH `0.4.1-alpha.1` 原生账号提供者及本地 Platform 替身，核对原始 redirect URI、PKCE、state、URL 和会话限制、重复、取消、过期及重试。浏览器覆盖步骤说明、回环导航失败后回填、拦截弹窗、语言及明暗布局。真实官方账号授权在本地测试范围外。

在 `0.4.1-alpha.1`，集成夹具同时加载登录服务和 `@deepseek-ai/dsh-deepseek-account-notifications`。运行时回执核对 WebApp 依赖与版本，浏览器验证各宿主原生通知界面。Loader 观测优先读取 `isReady` 和 `id`，缺少这些字段的旧宿主保留状态和 UID 检查。

账号核心测试从锁定的开发依赖加载精确版本提供者，无需预先存在 CLI 运行时缓存。隔离 Token SDK 使用 `0.2.2-rc.5`，验证临时回调缺失会在提交前返回 `503 account_unavailable`，普通认证仍可用。浏览器测试使用隔离 DSH profile 中实际安装的提供者。

十四版均验证手动登录和已接纳配置。`0.2.2-rc.2`、`0.2.2-rc.3`、`0.2.2-rc.4`、`0.2.2-rc.5` 的两个私有运行时验证客户端和组件 HMR 下原生子槽归属和通知，以及销毁、后继写入和取消。无子槽的旧入口继续走公开注册。见 DSH-ACCOUNT-001、DSH-ACCOUNT-SLOT-001。

在 `0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1`，本地消费者通过 `account/watch` 调用 `accountSignIn.open()`。用例核对已保存偏好、权限撤回和恢复、插件重载、本地 Platform PKCE、手动回填和原生通知的显示与关闭。

`live-config.spec.ts` 仅观察真实 Loader 的配置引用/fiber、认证/存储实例、锁、监听器及 SSE/WebSocket 连续性，核对实际依赖链并重启验证 profile override；不伪造服务。安全弹窗回归覆盖取消/错误、焦点/键盘、默认及强制 TOTP、一次性备用码复制与会话撤销后跳转保持。任务文档、测试凭证、profile、截图及生成目录不得进入 npm 包。

十四版的 `account-login.spec.ts` 验证真实配置和模块 HMR，检查监听重建、独立 Settings 写入排队、真实嵌套拒绝及替换后手动登录。`startup-compatibility.spec.ts` 在独立禁用原生 webserver 的 profile 中，仅修改隔离插件副本以验证 Loader 和插件拒绝。两条路径均自然退出，TCP、HTTP、readiness、WebSocket 均不监听。见 DSH-HMR-001。

账号配置绑定通过原生 describe 镜像的 `ensure()` API 恢复首次读取失败；已有镜像中的命名空间恢复使用明确注入的 `remote.settings` 传输，并将已接纳值回填到同一镜像。偏好加载期间点击登录会等待共享读取，再按最新接纳的 true/false 值选择入口；加载中不等同于关闭。浏览器回归覆盖首次读取失败、命名空间暂缺，以及两种路由选择的延迟读取。

在 `0.2.1-rc.5`、`0.2.2-rc.1` 验证 Search/Fetch 三域表单的设置和凭据、拒绝保存、刷新与重启，以及撤销后拒绝。十四版的 `rc-navigation.spec.ts` 检查全局、会话、右侧栏 More、原生设置、模型选择和撤销。用例创建带空完成 turn 的真实会话，查看市场与 Creator 入口。本地模型及外部请求计数为零。

在 `0.2.2-rc.2`、`0.2.2-rc.3`、`0.2.2-rc.4`、`0.2.2-rc.5`、`0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 验证独立的 Search 与 Fetch 计费。在 `0.2.2-rc.5`、`0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 验证 Search 默认自动选择、显式选择、清除覆盖和重启持久化。这些版本的 Fetch 默认 `http`。覆盖凭据保存、替换、移除，以及匿名和撤销拒绝。模型、Search、Fetch 和外部调用为零。

启动维护诊断读取已安装插件声明和显式生命周期记录，同一进程/版本/状态只提示一次，配置/模块HMR不重置。三个Alpha按原2026-10-28/14日/2026-11-11窗口在已发布0.3.6维护退役，最后支持插件0.3.5；retiredOn=2026-11-13是准备日。正向不再保留Alpha独占的legacy模块HMR分支，通用告警去重/日期单元保留，真实告警及源码 HMR 边界归 `0.3.6` 的维护退役专项。六个技术退役宿主的0.3.1/最后0.2.0记录不变。日期从不自动停止服务，必要API/身份/安全失败仍拒绝。

`browser/host-release.spec.ts` 从完整矩阵取十三个相邻对，在同一临时 profile 和端口上切换并恢复。`0.2.1-rc.5` 无前驱。

五组 Token 往返在切到前驱时核对原生提示，回切显式刷新。七组 provider 往返双向核对原生提示。Connection 切换双向显式刷新。十三组均核对密码会话和已保存设置。

- Token 组合为 `0.2.1-rc.5` ↔ `0.2.2-rc.1`、`0.2.2-rc.1` ↔ `0.2.2-rc.2`、`0.2.2-rc.2` ↔ `0.2.2-rc.3`、`0.2.2-rc.3` ↔ `0.2.2-rc.4`、`0.2.2-rc.4` ↔ `0.2.2-rc.5`。
- Connection 切换为 `0.2.2-rc.5` ↔ `0.3.0-rc.1`。Token 端拒绝委派会话且不计数。回切后仅有效会话按原期限恢复，已到期或撤销的会话继续拒绝。
- provider 组合为 `0.3.0-rc.1` ↔ `0.3.0-rc.2`、`0.3.0-rc.2` ↔ `0.3.0-rc.3`、`0.3.0-rc.3` ↔ `0.3.0-rc.4`、`0.3.0-rc.4` ↔ `0.3.0-rc.5`、`0.3.0-rc.5` ↔ `0.4.0-rc.1`、`0.4.0-rc.1` ↔ `0.4.0-rc.2`、`0.4.0-rc.2` ↔ `0.4.1-alpha.1`。

在 `0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1`，`remote-delegation.spec.ts` 检查原生扫码、配对、设备目录、Hub 撤回和恢复，以及原生 HTTPS 和 HTTPS 转发下按设备撤销。六个精确 Token 目标验证密码登录。`dsh-bootstrap.spec.ts` 核对拒绝裸宿主原生签发的凭据。

## 消费固定归档

`pnpm verify:packed` 消费已有 tgz，不构建或打包。先用 `node scripts/packed-artifact.mjs record` 记录归档，再传入归档、该摘要、精确声明的 DSH 版本及一个或多个 suite：

```sh
archive="artifacts/dsh-auth-remote-0.5.3.tgz"
digest="$(cut -d ' ' -f 1 artifacts/SHA256SUMS)"
pnpm verify:packed --archive "$archive" --sha256 "$digest" --dsh-version 0.2.2-rc.5 --suite cli --suite browser --suite smoke
```

运行器验证包名/版本及所选宿主声明，将相同字节放到固定制品路径，仅恢复归档中的 dist，因此 CLI 执行与安装比较都使用这份 dist。不安全 tar 条目、摘要变化、未知选择、零真实用例及 skipped/cancelled/todo 用例均失败。Node 对无匹配用例文件产生的通过占位项不计作真实测试。`--test-name-pattern` 可筛选单个 `cli` 或 `browser` suite，报告明确标记为局部，并包含文件、筛选表达式与实际命令。固定专项不能覆盖其筛选/数量要求，每个必需文件均须注册测试。

| Suite          | 选择范围                                                                                                                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cli`          | 全部 CLI 测试文件                                                                                                                                                                                         |
| `browser`      | 全部浏览器测试文件                                                                                                                                                                                        |
| `smoke`        | 在新建且带标记的 home 中安装并短暂启动归档                                                                                                                                                                |
| `theme`        | 精确登录/安全主题与窄屏用例（1 个真实测试）                                                                                                                                                               |
| `account`      | `0.2.1-rc.5` 的 startup-compatibility、account-login 和 live-config                                                                                                                                       |
| `host-release` | `0.2.2-rc.1`、`0.2.2-rc.2`、`0.2.2-rc.3`、`0.2.2-rc.4`、`0.2.2-rc.5`、`0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1`，一个真实往返用例 |

同一 checkout 的消费以锁保证串行。每个 suite 结束均重新校验输入归档、固定消费归档及恢复的 dist。JSON 报告和测试日志保留在 `.cache/verify-packed/`。smoke 直接在 `.cache/v-*` 新建带内部标记的短目录，确保默认 GitHub 检出路径下的管理 socket 不超过 Linux 路径上限；使用独立 runtime/home，以 `--port 0` 启动，仅读取该子进程公布的实际回环地址，并在相同 profile 检查在线 CLI 状态。既有 `.dev/dsh-home` 和 13090 上的服务保持独立，只清理本次新建的验证根目录。`DSH_VERIFY_ROOT` 是内部入口，拒绝无标记、符号链接及外部路径；普通开发命令保留原有 profile 和端口。

## 历史退役验证

独立技术拒绝验证保留在 `0.3.1` 发布记录，三个维护退役专项保留在 `0.3.6` 发布记录。当前工作流只运行十四个完整目标。当前宿主的启动拒绝继续验证真实 Loader 和插件准入，以及 TCP、HTTP、readiness 和 WebSocket 无监听。详见[双向支持历史](support-history.zh-CN.md)。

## Producer与包外验收索引

核心检查后只执行一次 `node scripts/pack.mjs`，随后 `node scripts/packed-artifact.mjs record` 生成相邻 `SHA256SUMS` 和唯一 `producer.json`，记录HEAD/完整diff/未跟踪字节与模式、归档及Node/pnpm身份。即使tgz相同，新producer仍有独立身份。消费者原报告schema保留，`report-*-evidence.json` 关联原report、原始日志和所有 `report-*-runtimes/` receipt。每次验收context中的真实prepare记录CLI/lock/DSH→WebApp→精确 SDK、账号及随附 Hub及全树nlink=1，包括smoke、前版宿主与私有账号runtime。

按打印的report路径，将本producer全部原JSON、相邻sidecar、receipt目录及sidecar列出的原始日志保留原basename复制到一个新的包外忽略目录。smoke有三个真实日志后缀：dev-prepare.mjs、dev-install.mjs、smoke.mjs；不得只复制不存在的合成smoke日志。不要混入历史producer或partial结果。消费结束以 `packed-artifact.mjs index ARCHIVE SHA256 REPORT_ROOT OUTPUT` 生成包外索引，完整示例见[发布指南](releasing.zh-CN.md)。索引核验 42 个完整 CLI、browser 和 smoke 键、原始摘要和必需 runtime 角色。缺失、重复、混 producer、错误副本或部分报告均失败。

## 普通与全量 CI 计划

`scripts/ci-plan.mjs` 仅在全部变更路径均为 `CHANGELOG.md`、`CHANGELOG.zh-CN.md`、`CONTRIBUTING.md`、`CONTRIBUTING.zh-CN.md`、`LICENSE` 或 `tests/unit/i18n.test.ts` 时选择普通计划。其他任何路径均全量，包括源码、共享测试/helper、package/lock/构建脚本、工作流、README、支持规范与兼容库存。重命名/复制、未知状态、空或不完整差异、异常/有未提交变更的检出也全量。PR 比较真实事件 base/head 并核对合并父提交，push 比较 before/after；缺少提交证据回退全量。

手动运行、未知事件、发布及 UTC 周一 00:00 使用 full。ordinary 与 full 都要求十四版完整 CLI、browser 和 smoke，共 42 键。聚合要求 validate、cli-smoke 和 browser 的结果均为 success。

单checkout固定端口用例串行。本地并发需独立源码/dist/制品/runtime/profile、可写node_modules副本和网络命名空间；pnpm copy安装并核对nlink=1，避免共享HMR inode变化。

在 `0.2.2-rc.1`、`0.2.2-rc.2`、`0.2.2-rc.3`、`0.2.2-rc.4`、`0.2.2-rc.5`、`0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1`，`native-transport.spec.ts` 检查真实资源与 fallback ETag 的 GET、HEAD、304，匿名与撤销拒绝、缓存、四个 mux 用例和原生 HTTPS、HTTPS 转发，以及真实到期和撤销。原生 Gateway 与 ws 负责传输。provider 使用原生会话 Peer，Token 保留旧的实例资源包装。

新版 `account-login.spec.ts` 的 source HMR 故障用例在导入失败时保留原实例，再于真实替换实例完成初始化后抛错，验证旧/失败资源清理和原生自动回滚。检查真实 provider fiber、监听器、状态锁 nonce、mux 关闭、认证持久性、恢复后的首次 Settings 保存和最终锁再获取。副本入口使用统一 file URL 与显式原生监听 root；公开日志 exporter 只观测 warn，不替换 HMR。

浏览器语言测试覆盖插件八语、登录回退/记忆、原生已接纳偏好与乐观选择、延迟/不可用/失败读取和保存、存储失败，以及退出/撤销后保留；不改变 DSH 原生语言目录。CLI 在不同环境语言下须固定英语，各种 `--lang` 在 profile 访问前拒绝；退役夹具对已发布 `0.2.0` 保留历史中文合同。

`liveshare.spec.ts` 在 `0.2.2-rc.1`、`0.2.2-rc.2`、`0.2.2-rc.3`、`0.2.2-rc.4`、`0.2.2-rc.5`、`0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 验证原生 viewer carrier/index 和管理员隔离。原生 business Origin 用例在 `0.2.2-rc.1`、`0.2.2-rc.2`、`0.2.2-rc.3`、`0.2.2-rc.4`、`0.2.2-rc.5` 使用 Start 和 Redeem，在 `0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 使用 Start 和 Status。真实 Connection Fetch 夹具核对 HTTP、HTTPS、转发、来源准入和配置 HMR。Token 在 Start 和 Redeem 后恢复原 Origin，provider 的 Status 保留已验证头部。

已发布 `0.3.7` 通过最终标签归档验收及公开分发核验。八版 `0.3.6` 声明保留其历史证据。已发布 `0.3.5` 保留原十版声明，新增 `0.2.2-rc.2` 支持不追溯旧包。`0.4.0` 在 Linux 上使用 Node.js `24.22.3` 和 Chromium 验收同一份最终归档。真实代理产品、外部授权、非回环IPv6网卡和其他平台/浏览器仍未验证。

开发依赖为 DSH `0.4.1-alpha.1`、Cordis `4.3.1-alpha.1`、Schemastery `3.21.1-alpha.1`、React `19.3.1` 和 React 类型 `19.3.2`。`pnpm typecheck:rc5` 在临时检出副本对 `0.3.0-rc.5` 独立验证 Host 与 Client 类型，使用 Cordis `4.2.1` 和 Schemastery `3.20.1`。`check:static` 运行两套 SDK 检查。Token SDK 使用 `0.2.2-rc.5`、Cordis `4.1.0` 和 Schemastery `3.19.0`。该版 DSH 分发包使用 Loader 和 Include `1.1.0`。各 runtime receipt 记录实装宿主实际加载的依赖。保留 `autoInstallPeers: false`，发布时间例外只列经核验且安装器要求的精确版本。配置观测读取 canonical `entry.fiber.ctx.fiber` 的 `effectiveConfig`，只有不存在访问器的旧宿主才回退 `config`；未激活、缺值或非 `.get()` 引用报错。生产构造参数继续保留原生 Volatile。

`settings-icon.spec.ts` 在十四版均运行。在 `0.2.2-rc.1`、`0.2.2-rc.2`、`0.2.2-rc.3`、`0.2.2-rc.4`、`0.2.2-rc.5`、`0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 核对原生盾牌、尺寸、currentColor、选中、主题、窄屏及贡献撤回和重建。DSH `0.2.1-rc.5` 使用宿主默认图标。完整浏览器报告核对必需用例名及实际注册，仅 `0.2.1-rc.5` 的 `host-release.spec.ts`、`liveshare.spec.ts` 零注册。

LiveShare 是默认关闭的实验性可选插件，`listedByDefault: false`。本地测试覆盖原生访客准入和 business Origin。在 `0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1`，实装 viewer 和 owner gateway 通过本地 Relay 替身向隔离 profile 分块上传文件和图片。生产 Relay、OAuth 和访客模型流量未纳入测试。精确历史和安装兼容适用性见 DSH-LIVESHARE-001。

源码、旧原型、阶段专项、完整候选、PR/master/tag producer及发布后字节核验分别记录，不互相继承。私有接口依赖、准确适用版本及退役条件见双向库存 `DSH-ACCOUNT-SLOT-001`、`DSH-RESOURCE-001`、`DSH-LIVESHARE-001`。
