# Releasing

[简体中文](releasing.zh-CN.md)

Each release starts from a tested commit on `master`. A `vX.Y.Z` tag must match the stable version in `package.json` and the dated entries in both changelogs. The tag workflow checks the tag and master ancestry, builds one npm archive, verifies that exact archive on every declared DSH release, then verifies or publishes the npm version and creates a GitHub Release containing the same archive and `SHA256SUMS`.

Published `0.3.6` declares eight exact targets, adds recommended RC prerelease `0.2.2-rc.2` and retires maintenance of `0.2.1-alpha.3`, `0.2.1-alpha.4`, `0.2.1-alpha.5`. Published `0.3.5` retains its original ten declarations and immutable archive as the last supporting plugin for those Alphas; its checked registry publication time is 2026-11-06T13:56:24.506Z. `0.3.6` completed PR/master CI and tag Release run `43460497597`; its registry publication time is 2026-11-13T16:31:13.920Z. The [support history](support-history.md#plugin-0.3.6) records the immutable released digest and full verification. Subsequent repository publication-fact corrections do not rebuild or republish that archive. Record preparation date 2026-11-13 separately from actual registry time; final same-archive reports/index stay outside npm. Published `0.3.7` added three hosts and passed all 34 coverage entries in Release run `44749231531`. The [support history](support-history.md#plugin-0.3.7) records its producer, digest and both publication times.

Before changing version support for a release, review the [legacy compatibility inventory](legacy-compatibility.md). Check peers, compatibility declarations, runtime admission, test targets, CI and guides together. Remove runtime adaptations whose applicable versions no longer intersect support in that same change, while keeping shared security checks. Old plugin configuration has independent retirement conditions; update both inventory languages and both matrix views with complete version numbers before packing.

The support history records publication times, archive digests and acceptance for [`0.5.3`](support-history.md#publication-0.5.3) and [`0.5.2`](support-history.md#publication-0.5.2). The published `0.5.1` archive remains available.

Before packing, update README, the support policy, the [DSH → plugin](support-history.md#by-dsh) and [plugin → DSH](support-history.md#by-plugin) history, and inventory in both languages. Keep historical rows and anchors. A new release manifest supplies declaration evidence. Record tag acceptance and public distribution against their own archive identity.

## Prepare the version

Update `package.json` to `X.Y.Z`, move user-visible changes from Unreleased into `## X.Y.Z - YYYY-MM-DD` in both changelogs, and update any versioned installation examples. Open a pull request, let `CI Verify` pass, merge it, and wait for the `master` check to pass. Do not tag a commit whose checks are still running.

To verify the merged checkout locally, run:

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

Use Node.js `24.22.3` for the candidate verification matrix. The plugin engine remains `>=24`. DSH `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1` require Node `^24.22.3 || >=26.13.1`. The direct integration command reuses the static build; `pack.mjs` creates the archive once, then `packed-artifact.mjs record` writes its checksum, unique producer/source identity and exact full matrices. Consume that frozen archive serially across all declared targets:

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

Historical independent retirement acceptance remains with the original release evidence. Both current plans consume fourteen complete targets.

Keep each printed raw report JSON, adjacent `-evidence.json`, `-runtimes/` directory and sidecar-listed raw logs (smoke has three actual suffixes). Copy only this producer’s files, retaining basenames, into a new ignored `.cache/acceptance-local` directory; do not mix historical/partial/other-producer files. After all consumption, run:

```sh
archive="$(node --input-type=module -e 'import { archive } from "./scripts/runtime.mjs"; process.stdout.write(archive)')"
digest="$(cut -d ' ' -f 1 artifacts/SHA256SUMS)"
DSH_VERIFY_PLAN=full node scripts/packed-artifact.mjs index "$archive" "$digest" .cache/acceptance-local artifacts/acceptance-index.json
```

The index checks complete coverage, source/producer/archive, actual CLI/lock/per-host SDK, account and bundled Hub chains, complete-tree copies, required smoke/previous-host/two private-account runtimes and all raw report/log hashes. Missing/mismatched/mixed/partial/unknown reports fail and write failed status. Each local/PR/master/tag producer needs its own index; old success cannot certify a new producer. Both candidate plans require exactly 42 coverage keys. Published npm `0.4.0` retains 36 and 37 keys respectively.

Do not build or pack inside the consumer loop. An archive content change requires a new candidate and full verification. JSON reports record the hash, exact release, suite scope, commands and actual test counts. See the [fixed-archive guide](development.md#consume-a-fixed-archive).

The workflow runs tag → package → verify-packed.yml → publish. The consumer checks one producer archive and requires successful validate, cli-smoke and browser jobs for all 42 coverage keys. Reports and indexes remain outside npm.

`publish` downloads the same artifact and checks it against the producer's expected digest again. It never builds or packs. Existing npm-version byte comparison, trusted publishing and GitHub Release retry behavior remain in place. The workflow publishes the verified tgz with `npm publish ./artifacts/dsh-auth-remote-X.Y.Z.tgz --access public`; no local npm publication is needed.

After local acceptance, obtain authorization for the audited commit, PR and merge. Record the independent PR and master acceptance indexes after both CI runs pass, then obtain release authorization for the exact master SHA before creating the formal tag.

## Tag and inspect the release

Use the version that is already on `master`:

```sh
git switch master
git pull --ff-only origin master
node scripts/check-release.mjs --tag vX.Y.Z
git tag -a vX.Y.Z -m "Release vX.Y.Z"
git push origin vX.Y.Z
```

Replace `X.Y.Z` in these commands with the intended version. The tag must point to a commit reachable from `master`. A mismatched tag, missing changelog entry, failed test, or mismatched existing npm archive stops the release.

After the workflow completes, confirm the run, GitHub Release, and npm version:

```sh
gh run list --workflow release.yml --limit 5
gh release view vX.Y.Z
npm view dsh-auth-remote@X.Y.Z version dist.integrity
```

The GitHub Release includes the `.tgz` and `SHA256SUMS`. Download them into the same directory and run `sha256sum -c SHA256SUMS` there to check the release asset. A failed workflow should be inspected in **Actions → Release** before retrying; npm versions are immutable, so the workflow only skips an existing version when its archive bytes match.

For an uncommitted local candidate, also freeze source identity: HEAD, status, complete binary diff, nonignored new-file digests, a path/type/mode/SHA-256 manifest of tracked and new source/tests/scripts/configuration/docs/locks, and the original index baseline. Exclude task, runtime data, reports and generated output. Compare source manifest, index and tgz digest before and after consumption. Any source, test, script, lock or packaged-document edit requires core checks, a new freeze and all declared CLI/browser/smoke targets again; HEAD alone and old-archive success are insufficient.

After publication, compare the npm tgz and integrity and the GitHub tgz and SHA256SUMS to the tag producer. Use the public `0.5.3` archive in a fresh profile on `0.2.2-rc.5`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1` to check readiness, anonymous refusal and online CLI status. Check that the published `0.5.2` and `0.3.6` archives remain available and record the actual publication times. A same-version retry requires identical bytes.

<a id="local-candidate-verification"></a>

## Local candidate verification

Produce and consume the candidate in a separate checkout with a short path. Give the checkout its own `artifacts/` and follow the source freeze requirements above. Use Linux, Node `24.22.3`, pnpm `12.5.1` and Playwright Chromium.

Use the production commands above in this checkout. After recording the archive, run `check` and `producer-check`. Consume the fourteen exact hosts serially and use `DSH_VERIFY_PLAN=full` to index that producer’s raw reports and confirm 42 unique keys. Repeat `producer-check` and keep the path, digest, index and raw evidence outside the npm archive.

The three upgrade paths start with the verified `0.5.2` archive on DSH `0.4.0-alpha.1` and target `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`. The previous host is used only to create the source profile. It is outside the candidate verification matrix. Set `OLD_ARCHIVE` to the absolute path of the official archive and retain the frozen candidate variables.

```sh
pnpm exec tsx tests/upgrade/plugin-upgrade.ts --from-archive "$OLD_ARCHIVE" --archive "$archive" --sha256 "$digest"
```
