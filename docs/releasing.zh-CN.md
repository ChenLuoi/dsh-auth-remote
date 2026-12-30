# 发布指南

[English](releasing.md)

每次发布都从已通过检查的 `master` 提交开始。`vX.Y.Z` 标签必须与 `package.json` 中的稳定版本以及两份更新日志的日期条目一致。标签工作流先核对标签与 master 祖先关系，只构建一个 npm 压缩包，对全部声明的 DSH 版本验证该包，再核对或发布 npm 版本，并创建包含相同压缩包和 `SHA256SUMS` 的 GitHub Release。

已发布 `0.3.6` 声明八个精确目标，新增推荐RC预发布 `0.2.2-rc.2`，维护退役 `0.2.1-alpha.3`、`0.2.1-alpha.4`、`0.2.1-alpha.5`。已发布 `0.3.5` 保留原十版声明及不可变归档，是三个Alpha的最后支持插件；已核验registry发布时间为2026-11-06T13:56:24.506Z。`0.3.6` 已完成 PR/master CI 和标签 Release run `43460497597`，registry 实际发布时间为2026-11-13T16:31:13.920Z。[支持历史](support-history.zh-CN.md#plugin-0.3.6)记录不可变发布摘要及完整验收；后续仓库发布事实修正不重建或重发该归档。准备日期2026-11-13与实际registry时间分别记录；最终同包报告及索引不入 npm。已发布 `0.3.7` 新增三版宿主，Release run `44749231531` 已通过 34 个覆盖键。[支持历史](support-history.zh-CN.md#plugin-0.3.7)记录其 producer、摘要及两处分发时间。

发布准备中修改支持版本前，先复核 [Legacy 兼容维护清单](legacy-compatibility.zh-CN.md)，共同检查 peers、兼容声明、运行时准入、测试目标、CI 和指南。同次删除与支持集合无交集的专属运行时适配，保留共享安全逻辑；旧插件配置退役有独立条件。打包前同步更新并人工核对中英文清单、两个维度的矩阵及完整版本号。

打包前同步维护双语 README、支持规范、[DSH → 插件](support-history.zh-CN.md#by-dsh)和[插件 → DSH](support-history.zh-CN.md#by-plugin)历史及库存。保留历史行和锚点。新版本以发布 manifest 作为声明证据，标签验收和公开分发使用各自归档身份记录。

支持历史记录了 [`0.5.3`](support-history.zh-CN.md#publication-0.5.3) 和 [`0.5.2`](support-history.zh-CN.md#publication-0.5.2) 的发布时间、归档摘要及验收证据。此前发布的 `0.5.1` 归档仍可获取。

## 准备版本

将 `package.json` 更新为 `X.Y.Z`，把两份更新日志中用户可见的“未发布”变更移入 `## X.Y.Z - YYYY-MM-DD`，同时更新带版本号的安装示例。创建 Pull Request，等待 `CI Verify` 通过，合入后再等待 `master` 检查通过。检查尚未结束时不要打标签。

如需在已合入的检出中本地验证，可执行：

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm check:static
pnpm test:unit
pnpm exec tsx --test tests/integration/*.test.ts
node scripts/check-release.mjs --tag v0.5.3
node scripts/pack.mjs
node scripts/packed-artifact.mjs record
archive="$(node --input-type=module -e 'import { archive } from "./scripts/runtime.mjs"; process.stdout.write(archive)')"
digest="$(cut -d ' ' -f 1 artifacts/SHA256SUMS)"
node scripts/packed-artifact.mjs check "$archive" "$digest"
node scripts/packed-artifact.mjs producer-check "$archive" "$digest"
```

候选验收矩阵使用 Node.js `24.22.3`。插件引擎仍为 `>=24`。DSH `0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 要求 Node `^24.22.3 || >=26.13.1`。直接集成测试命令复用静态检查的构建，`pack.mjs` 只生成一次归档，随后 `packed-artifact.mjs record` 写入摘要、唯一producer/源码身份与精确全量矩阵。对全部声明目标串行消费这份冻结归档：

```sh
node --input-type=module - <<'JS'
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { archive, testedDshVersions } from './scripts/runtime.mjs'
import { checkProducerIdentity } from './scripts/packed-artifact.mjs'
import { sha256 } from './scripts/verify-packed.mjs'
const digest = sha256(await readFile(archive))
await checkProducerIdentity(archive, digest)
const env = { ...process.env }
delete env.DSH_HOME
const run = (script, args) => {
  const result = spawnSync(process.execPath, [script, '--archive', archive, '--sha256', digest, ...args], { env, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`Verification failed: ${script} ${args.join(' ')}`)
}
for (const version of testedDshVersions)
  run('scripts/verify-packed.mjs', ['--dsh-version', version, '--suite', 'cli', '--suite', 'browser', '--suite', 'smoke'])
await checkProducerIdentity(archive, digest)
JS
```

历史独立退役验收由对应发布证据保留。当前普通与全量均为十四个完整目标。

保留每次打印的原report JSON、相邻 `-evidence.json`、`-runtimes/`目录和sidecar所列原始日志（smoke含三个真实后缀）。把本producer的这些文件以原basename复制到新的忽略目录 `.cache/acceptance-local`；不要混入历史/partial/其他producer。全部消费结束后运行：

```sh
archive="$(node --input-type=module -e 'import { archive } from "./scripts/runtime.mjs"; process.stdout.write(archive)')"
digest="$(cut -d ' ' -f 1 artifacts/SHA256SUMS)"
DSH_VERIFY_PLAN=full node scripts/packed-artifact.mjs index "$archive" "$digest" .cache/acceptance-local artifacts/acceptance-index.json
```

索引核验完整矩阵、源码/producer/归档、实际CLI/lock/按宿主核对的 SDK、账号及随附 Hub 包链、全树copy、必需smoke/前版/两个账号私有runtime和所有原始报告/日志摘要。缺失、错摘要、混producer、partial或未知报告均拒绝并写failed状态。每个本地/PR/master/tag producer分别生成索引，旧producer成功不认证新producer。 候选 ordinary 与 full 各要求 42 个完整覆盖键。已发布 npm `0.4.0` 分别保留 36 和 37 个键。

消费循环中不得构建或打包。归档内容变化须产生新候选并重新全量验证。JSON 报告记录摘要、精确版本、suite 范围、命令和真实用例数，见[固定归档指南](development.zh-CN.md#消费固定归档)。

工作流按 tag → package → verify-packed.yml → publish 执行。验证并聚合 validate、cli-smoke、browser 的成功结果，十四版共 42 个验收键。发布使用同一归档，报告和索引保留在包外。

`publish` 下载同一制品，再次与 producer 预期摘要核对，不构建或打包。保留 npm 同版本字节比较、可信发布及 GitHub Release 重试行为。工作流用 `npm publish ./artifacts/dsh-auth-remote-X.Y.Z.tgz --access public` 发布已验证 tgz，无需在本地手动发布。

本地候选通过后，先取得对拟推送提交、PR 和合并的授权。PR 与 master 的实际 CI 通过后，分别记录其验收索引，并在创建正式标签前取得指向精确 master SHA 的发布授权。

## 打标签并核对结果

使用已经位于 `master` 的版本：

```sh
git switch master
git pull --ff-only origin master
node scripts/check-release.mjs --tag vX.Y.Z
git tag -a vX.Y.Z -m "Release vX.Y.Z"
git push origin vX.Y.Z
```

执行时把 `X.Y.Z` 换成目标版本。标签必须指向 `master` 可达的提交。标签版本不匹配、缺少更新日志条目、测试失败，或 npm 现存版本与本次压缩包字节不同，都会阻止发布。

工作流结束后检查运行状态、GitHub Release 和 npm 版本：

```sh
gh run list --workflow release.yml --limit 5
gh release view vX.Y.Z
npm view dsh-auth-remote@X.Y.Z version dist.integrity
```

GitHub Release 包含 `.tgz` 和 `SHA256SUMS`。把两者下载到同一个目录，在该目录运行 `sha256sum -c SHA256SUMS` 验证附件。工作流失败时先查看 **Actions → Release** 再重试；npm 版本不可覆盖，因此只有现存版本的压缩包字节与本次构建一致时，工作流才会跳过重复发布。

未提交候选的本地验收须另外冻结源码身份：HEAD、status、完整 binary diff、非忽略新增文件摘要、受跟踪和新增源码/测试/脚本/配置/文档/锁文件的路径、类型/模式与 SHA-256 清单，以及原暂存区基线。排除 task、运行数据、报告和生成物。消费者前后比较源码清单、index 和 tgz 摘要；任何源码、测试、脚本、锁文件或入包文档变化都重跑核心检查、重新冻结并完整重跑全部声明版本的 CLI/browser/smoke，不能只记录 HEAD 或沿用旧归档结果。

发布后核对 npm tgz/integrity、GitHub tgz/SHA256SUMS 与 tag producer 的归档字节。使用公开下载的 `0.5.3` 包在 `0.2.2-rc.5`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 的独立 profile 验证 readiness、匿名拒绝及 CLI 在线状态。复查已发布 `0.5.2` 与 `0.3.6` 的归档。记录实际发布时间。同版本重试须核对原字节。

<a id="local-candidate-verification"></a>

## 本地候选验收

在独立短路径检出中生成候选归档并运行消费者。使用独立的 `artifacts/`，并按源码冻结要求排除凭据、任务文件和运行数据。使用 Linux、Node `24.22.3`、pnpm `12.5.1` 和 Playwright Chromium。

在该检出中运行上述生产命令。记录归档后执行 `check` 与 `producer-check`。串行消费十四个精确宿主，用 `DSH_VERIFY_PLAN=full` 索引当前 producer 的原始报告并核对 42 个唯一键。再次运行 `producer-check`，在 npm 包外保存归档路径、摘要、索引和原始证据。

三条升级路径均从已核验的 `0.5.2` 归档与 DSH `0.4.0-alpha.1` 起步，分别升至 `0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1`。旧宿主仅用于建立升级前的 profile，不进入候选完整验收矩阵。将 `OLD_ARCHIVE` 设为官方归档绝对路径，沿用冻结归档变量。

```sh
pnpm exec tsx tests/upgrade/plugin-upgrade.ts --from-archive "$OLD_ARCHIVE" --archive "$archive" --sha256 "$digest"
```
