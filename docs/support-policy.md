# DSH support lifecycle

[简体中文](support-policy.zh-CN.md)

Last updated 2026-12-30. This policy distinguishes exact support declarations, acceptance and technical admission. Published npm `0.4.0` supports twelve exact hosts. Published npm `0.4.1` adds DSH `0.2.3-alpha.3` as its thirteenth target. Published npm `0.5.0` has ten complete verification targets and nine installation-compatible hosts; published npm `0.5.1` retains that declaration. See the [`0.5.1` publication record](support-history.md#publication-0.5.1). Published npm `0.5.2` passed complete verification on twelve hosts and retains nine installation-compatible hosts. See the [`0.5.2` publication record](support-history.md#publication-0.5.2).

[Published `0.5.3`](support-history.md#publication-0.5.3) adds `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1` to the complete verification matrix. It passed complete verification on 14 exact DSH versions and retains installation compatibility with 12 more. DSH `0.4.0-rc.1` includes the changes in `0.4.0-alpha.1`, `0.4.0-alpha.2`, `0.4.0-alpha.3`, so these three Alpha versions retain their adapters in the installation tier.

DSH `0.2.3-alpha.2`, `0.2.3-alpha.3`, `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1`, `0.4.0-alpha.2`, `0.4.0-alpha.3`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1` require Node `^24.22.3 || >=26.13.1`. Release verification uses Node `24.22.3`. The npm startup failure on DSH `0.2.3-alpha.1` is an upstream issue with no positive support or retirement entry.

## Support states and runtime admission

| State                                                                                  | Maintenance and verification                                                                               | Runtime behavior                                                                                  |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Supported                                                                              | Maintain promised features and block release on failed exact-version verification                          | Run after necessary technical checks                                                              |
| Legacy, including an elapsed window without actual retirement                          | Continue promised features, compatibility regression and security fixes; verification still blocks release | Run after technical checks, with maintenance dates and migration guidance                         |
| Installation compatibility                                                             | Retain required adapters, dependency declarations and admission with zero per-version testing              | Run after technical checks and report that full verification is absent                            |
| Explicitly retired in a plugin release                                                 | Remove that release's current support commitment and continuing matrix; retain historical evidence         | May run with a warning if all necessary contracts remain; admission is not verified compatibility |
| Necessary API/behavior missing, necessary adaptation removed, or security check failed | Do not claim support                                                                                       | Refuse protected business service and provide an upgrade or last-compatible-plugin path           |
| Unassessed old or future release                                                       | No exact support commitment                                                                                | Apply technical checks; successful startup does not add support                                   |

`dsh.compatibility.dshReleases` records exact support declarations. `engines.dsh`, the WebServer peer and runtime checks express technical admission: `>=0.2.1-alpha.3`, including prereleases, together with package identity and required API checks. Calendar dates and maintenance-only retirement must not mechanically raise that floor. The six DSH releases retired in `0.3.1` have last supporting plugin `0.2.0`; the [support history](support-history.md) preserves their exact records.

Plugin `0.5.3` keeps native Token/Cookie bridging on exactly `0.2.1-rc.1`, `0.2.1-rc.2`, `0.2.1-rc.3`, `0.2.1-rc.4`, `0.2.1-rc.5`, `0.2.2-alpha.3`, `0.2.2-rc.1`, `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5`. Every other valid version admitted by the technical floor requires the Connection provider. WebServer and Connection must resolve to the native packages of the same exact version in the profile and provide the required service APIs. Protected business admission stays closed while checks fail or required services are withdrawn. Versions that lack an exact declaration or retirement record remain unverified. The published `0.4.1` record includes native QR and pairing on `0.2.3-alpha.2` and `0.2.3-alpha.3`.

Diagnostics belong in startup logs, before protected service is offered: legacy dates and migration guidance, or the absence of a current support commitment for an admitted unverified/retired release. A process should emit each exact-version/state warning at most once, including across HMR. Diagnostics do not change authentication, login dialogs, request authorization or CLI JSON.

<a id="candidate-commitments-and-planned-retirement"></a>

## Support for `0.5.3` and planned retirement

| Commitment                                         | Exact DSH versions                                                                                                    |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Complete verification with planned retirement      | `0.2.1-rc.5`, `0.2.2-rc.1`, `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5`                                    |
| Complete verification with normal support          | `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`     |
| Installation compatibility with planned retirement | `0.2.1-rc.1`, `0.2.1-rc.2`, `0.2.1-rc.3`, `0.2.1-rc.4`, `0.2.2-alpha.3`                                               |
| Installation compatibility                         | `0.2.3-alpha.2`, `0.2.3-alpha.3`, `0.2.3-alpha.4`, `0.3.0-alpha.1`, `0.4.0-alpha.1`, `0.4.0-alpha.2`, `0.4.0-alpha.3` |

The recommended migration host is upstream Alpha `0.4.1-alpha.1` with plugin `0.5.3`. The planned announcement addresses migration to newer authentication and device management interfaces. The formal announcement establishes day D in Asia/Shanghai. Eligibility begins at 00:00 local time 14 calendar days later. The window has yet to start. After the announcement, the six complete targets become Legacy and retain release-blocking verification. The five installation-tier targets keep their installation commitment with zero per-version checks. Release acceptance and actual retirement each require their own verification. The next plugin update after eligibility handles actual retirement in a separate release task, with its own approval and evidence records.

The announcement preparation records the affected exact versions, matching migration archive, rollback procedure, day D and the resulting earliest eligibility date. Set D when the formal announcement is issued. Rehearse profile migration and preserve the matching backout archive and data first. See the [deployment guide](deployment.md#backup-recovery-and-changes).

## Published maintenance records

Published `0.3.6` explicitly retires maintenance of `0.2.1-alpha.3`, `0.2.1-alpha.4` and `0.2.1-alpha.5`. Their original legacySince=2026-10-28, windowDays=14 and eligibleRetirement=2026-11-11 (Asia/Shanghai) are not reset. effectivePlugin=`0.3.6`, lastSupportedPlugin=`0.3.5`, retiredOn=2026-11-13 (preparation date; record the actual registry timestamp separately). Publication makes the new release’s withdrawal effective; dates never change old installed behavior. All eight remaining hosts stay in complete release-blocking verification. Version `0.4.0` keeps the existing maintenance record and verifies its twelve supported hosts.

| Exact DSH release | Maintenance state                                                      | Legacy since | Window in calendar days | Earliest eligible retirement |
| ----------------- | ---------------------------------------------------------------------- | ------------ | ----------------------- | ---------------------------- |
| `0.2.1-alpha.3`   | Maintenance retired in published `0.3.6`; last support `0.3.5`         | 2026-10-28   | 14                      | 2026-11-11                   |
| `0.2.1-alpha.4`   | Maintenance retired in published `0.3.6`; last support `0.3.5`         | 2026-10-28   | 14                      | 2026-11-11                   |
| `0.2.1-alpha.5`   | Maintenance retired in published `0.3.6`; last support `0.3.5`         | 2026-10-28   | 14                      | 2026-11-11                   |
| `0.2.1-rc.1`      | Supported                                                              | —            | —                       | Not announced                |
| `0.2.1-rc.2`      | Supported                                                              | —            | —                       | Not announced                |
| `0.2.1-rc.3`      | Supported                                                              | —            | —                       | Not announced                |
| `0.2.1-rc.4`      | Supported                                                              | —            | —                       | Not announced                |
| `0.2.1-rc.5`      | Supported; added in `0.3.3`                                            | —            | —                       | Not announced                |
| `0.2.2-alpha.2`   | Retired in `0.3.4`; upstream failure exception                         | 2026-11-05   | 0                       | 2026-11-05                   |
| `0.2.2-alpha.3`   | Supported                                                              | —            | —                       | Not announced                |
| `0.2.2-rc.1`      | Supported                                                              | —            | —                       | Not announced                |
| `0.2.2-rc.2`      | Supported. Recommended for historical `0.3.6`                          | —            | —                       | Not announced                |
| `0.2.2-rc.3`      | Supported since `0.3.7`                                                | —            | —                       | Not announced                |
| `0.2.2-rc.4`      | Supported since `0.3.7`                                                | —            | —                       | Not announced                |
| `0.2.2-rc.5`      | Published 0.4.1 development default and migration host (RC prerelease) | —            | —                       | Not announced                |
| `0.2.3-alpha.2`   | Supported since `0.4.0`; native device authorization                   | —            | —                       | Not announced                |
| `0.2.3-alpha.3`   | Introduced in `0.4.1` with native device authorization                 | —            | —                       | Not announced                |

For migration with the published archive, use DSH `0.4.1-alpha.1` with plugin `0.5.3` from npm or its verified release archive. This host is an upstream Alpha prerelease. Last-supporting plugin `0.3.5` is published and available, with original archive SHA-256 `9d5d1cab4017112251aa3864f5e27ff28739d27136eef7440080c5969d52be34`. Keep that archive and a complete data backup, and rehearse in an independent profile. Rollback must restore matching host, plugin, configuration and complete data backup; old hosts are not promised to read new data. See the [deployment guide](deployment.md#backup-recovery-and-changes).

<a id="upstream-failure-exception"></a>

## Upstream failure exception: DSH `0.2.2-alpha.2`

On 2026-11-05 (Asia/Shanghai), development explicitly approved withdrawing support for this exact host in plugin `0.3.4`, with a **zero-calendar-day exception** to the normal 14-day window. The announcement and eligibility date are both 2026-11-05; the withdrawal takes effect only in `0.3.4`, never from a timer. No other legacy date or Alpha/RC rule changes.

Fresh installation resolves the host's `~4.0.6-alpha.1` Cordis range to `4.0.6-alpha.2`. The shipped `@deepseek-ai/dsh-app-boot@0.2.2-alpha.2` global `internal/update` callback expects `(config, noSave, next)`, while the new Core supplies `(config, next)`. Native settings writes fail with `next is not a function`, including welcome-notice acknowledgement without this plugin installed. The original SDK combination succeeds. The CI run `41807651546` / browser job `126499190719` and isolated native reproduction establish the failure; old passing reports apply only to their original dependency composition. This exception reflects a reproduced native failure, not the Alpha label or test duration.

The historical migration recommendation on 2026-11-05 was DSH `0.2.2-alpha.3`, which uses the matching callback contract. Registry archives/integrities for that host and last historically supporting plugin `0.3.3` were checked that day, separately from the then-required final `0.3.4` artifact acceptance. Downgrading the plugin does not repair the host, and the old declaration is not a fresh-install recommendation. For the published npm package, the recommended migration host is DSH `0.4.1-alpha.1` with plugin `0.5.3`; follow the [deployment guide](deployment.md) for complete backups and independent-profile rehearsal, using the published npm version or its verified archive.

The `0.3.4` change removed `0.2.2-alpha.2` from exact declarations and positive CI targets while retaining the other nine targets; `0.3.5` adds `0.2.2-rc.1` for ten. Keep all shared adaptations/security checks and independent retired `0.2.1-alpha.2` refusal verification. Technical admission remains `>=0.2.1-alpha.3` with identity/API checks and an explicit retired-version warning. This change makes no blanket startup refusal or native settings repair claim. The profile must still independently disable the native webserver.

## Historical `0.2.0` maintenance announcement

The following table preserves the 2026-10-19 announcement for plugin `0.2.0`, including its independent 21-day exceptions. It is historical evidence, superseded by the explicit `0.3.1` migration and current schedule above; it is not the current positive matrix.

| Exact DSH release | Maintenance state                                      | Legacy since | Window in calendar days | Earliest eligible retirement |
| ----------------- | ------------------------------------------------------ | ------------ | ----------------------- | ---------------------------- |
| `0.1.7-rc.1`      | Legacy                                                 | 2026-10-19   | 14                      | 2026-11-02                   |
| `0.1.7-rc.2`      | Legacy                                                 | 2026-10-19   | 14                      | 2026-11-02                   |
| `0.2.0-rc.1`      | Legacy                                                 | 2026-10-19   | 21                      | 2026-11-09                   |
| `0.2.0-rc.2`      | Legacy                                                 | 2026-10-19   | 21                      | 2026-11-09                   |
| `0.2.1-alpha.1`   | Legacy; independent capability-boundary exception      | 2026-10-19   | 21                      | 2026-11-09                   |
| `0.2.1-alpha.2`   | Legacy; independent capability-boundary exception      | 2026-10-19   | 21                      | 2026-11-09                   |
| `0.2.1-alpha.3`   | Supported                                              | Not entered  | Not applicable          | Not specified                |
| `0.2.1-alpha.4`   | Supported                                              | Not entered  | Not applicable          | Not specified                |
| `0.2.1-alpha.5`   | Supported                                              | Not entered  | Not applicable          | Not specified                |
| `0.2.1-rc.1`      | Supported; new target                                  | Not entered  | Not applicable          | Not specified                |
| `0.2.1-rc.2`      | Supported; new development/verification default target | Not entered  | Not applicable          | Not specified                |

The historical migration target was DSH `0.2.1-rc.2` with plugin `0.2.0`. Published `0.1.10` retains its historical declarations; it must not be republished to add the RCs.

## Dates and the Alpha/RC relationship

The general legacy window is **14 calendar days**. Development must explicitly announce any exception, its reason and duration. Do not derive the window from an alpha, RC or stable label; there is no general alpha seven-day or stable thirty-day policy.

Dates use `Asia/Shanghai`. Eligibility starts at local 00:00 on `legacySince + windowDays`: 2026-10-19 + 14 days = 2026-11-02; + 21 days = 2026-11-09. These are announced dates, not elapsed time since a user's installation, upstream release or plugin publication. An elapsed window grants eligibility for a later retirement release; it neither retires the version automatically nor requires retirement in the immediately following plugin release. Installed behavior never changes because the date passes.

Keep the RCs from `0.2.1-rc.5` onward that have yet to retire and all subsequent stable releases. Accumulate every Alpha published since the most recent RC or stable release. Remove an Alpha from complete verification only when official npm packages, exact tags and change ancestry establish coverage by a new RC or stable release. Keep uncovered branches and unresolved versions in the matrix. Test-tier changes begin no retirement window. Earlier independent announcements retain their recorded 14-day and 21-day windows.

## Add exact-version support

1. Development selects exact DSH releases. Check the actual registry packages, availability, integrity, matching tags, APIs and the installed DSH → WebApp → dependency chain. A Git tag, broad SemVer range, adjacent release or identical source is insufficient evidence of installation or compatibility.
2. Read the [compatibility inventory](legacy-compatibility.md). Update candidate dependencies, declarations, test targets, both inventory matrices and affected entries together. Preserve adaptations whose applicable releases still intersect support, and shared security checks.
3. Correct exact-version test branches and verify expected cases really register. Freeze one candidate tgz and record source identity, archive SHA-256, runtime composition, commands, test counts and reports. All current supported releases, including legacy, must pass CLI, full browser and isolated installation smoke against that same archive. An archive-affecting edit creates a new candidate and invalidates the previous final matrix.
4. Update bilingual user and development documents and the Unreleased changelog. Only publishing a newly versioned, verified plugin creates that released plugin's formal historical support record. Forward admission alone never adds a supported version.

## Announce entry into legacy

Development explicitly announces the exact release set, reason, legacy start, 14-day default or justified exception, eligibility date, migration target, feature limits and runtime-admission policy. Update declarations, history, README, inventory and operational guides together as applicable. A legacy announcement keeps the release supported and in release-blocking CI.

Maintain the promised authentication and feature boundaries, compatibility regression and security fixes throughout legacy, including after the eligibility date when retirement has not been scheduled. Record that continued legacy status rather than deleting verification jobs. Do not select dates from upstream publication or silently reset an earlier announcement.

## Execute actual retirement in a future release

Plugin `0.2.0` performed no actual retirement. Plugin `0.3.1` retired DSH `0.1.7-rc.1`, `0.1.7-rc.2`, `0.2.0-rc.1`, `0.2.0-rc.2`, `0.2.1-alpha.1` and `0.2.1-alpha.2`; `0.3.4` additionally retires `0.2.2-alpha.2` under the explicit exception above. A future retirement change must satisfy every item below in the same change:

1. Obtain development's explicit decision naming the exact releases and effective new plugin version, on or after each eligibility date. Record effective date, last supporting plugin version and verified distribution availability.
2. Provide migration and installation guidance. Separate maintenance withdrawal from technical refusal: visual/test-only adaptation removal does not by itself require blocking startup; missing necessary runtime or security contracts must refuse service.
3. Review each `dsh-runtime` entry's applicable versions against the resulting supported set. Keep it while the intersection is nonempty. When empty, remove its exclusive implementation and tests and update both inventory languages, both matrix directions and guides. Missing evidence requires obtaining exact-version evidence before retiring an adaptation. Keep shared authentication, origin, session, storage and transport checks.
4. Treat `plugin-contract` entries under their own migration policy. DSH retirement does not remove old plugin configuration such as `allowedOrigins`.
5. Update support declarations, CI, README, history, inventory and any necessary admission changes together. Record the effective retirement, last compatible plugin, upgrade path and actual runtime result; preserve historical rows.
6. Verify the final archive against every remaining supported release, and verify refusal cannot restore an unprotected native listener. Keep the independent profile safeguard and readiness checks in the [deployment guide](deployment.md).

An installed plugin must not retire versions by calendar timer. A scheduled CI run must not delete support or verification. Missing approval, dates, availability, adaptation evidence, deployment safeguards or final verification means retirement is not complete.

## Verification and delivery rules

Every pull request and main-branch check retains static, unit, integration and all-supported-release CLI/install smoke. The ordinary plan is permitted only for the explicit low-risk whitelist; source, shared behavior, dependencies, support documents, build/package/consumer mechanisms, unknown paths and uncertain diffs require full verification. Weekly verification at Monday 00:00 UTC (08:00 Asia/Shanghai), manual runs and releases use the full exact-version matrix. Published `0.5.2` passed complete CLI, browser and smoke verification on twelve targets, yielding 36 positive coverage keys. Published `0.4.1` retains its original thirteen-host acceptance. Independent retirement checks remain part of their approved historical releases.

The `0.5.3` release verification covers the stock Web bundle on Linux with Node `24.22.3` and Playwright Chromium. It excludes desktop, experimental script/style isolation, voice cloud services, real external accounts and production Relay. Browser fixtures cover native viewer and business Origin boundaries. A local Relay fixture exercises chunked file and image uploads on `0.4.0-rc.1`, `0.4.0-rc.2` and `0.4.1-alpha.1`.

Release verification must consume one immutable archive produced once after static/core checks. Independent jobs validate the same archive identity and SHA-256, restore its own `dist`, and run serial test files against isolated profiles. Reject failures, cancellations, unexpected skips and empty targeted suites. Publish depends on all required jobs and consumes the verified artifact without rebuilding or repacking. Real GitHub Actions results must be recorded separately from local workflow-equivalent checks.

See the [development guide](development.md) for verification commands and isolation, and the [release guide](releasing.md) for the publishing operation. Final production and same-archive verification use Node.js 24. Test credentials, task documents, profiles, screenshots and generated evidence stay outside the npm archive.

## Documentation and evidence responsibilities

The support policy defines decisions and operations. [Support history](support-history.md) provides [DSH → plugin](support-history.md#by-dsh) and [plugin → exact DSH](support-history.md#by-plugin) queries for all verifiable releases, availability, evidence grades, dates and installation guidance. The [compatibility inventory](legacy-compatibility.md) maintains feature → version and version → feature views, stable IDs, code/tests and adaptation retirement evidence. README lists current normal/legacy support and links to detailed queries; history survives removal from README.

Maintain these layers in English and Chinese for support additions, legacy announcements and actual retirement. Distinguish explicit historical declaration, real verification, technical admission only and unknown. Recommend only a verified available distribution; an old obtainable package is not thereby maintained or covered by current security verification. Record unavailable or missing evidence instead of inventing compatibility. Historical support must not be rewritten from a new candidate's manifest.

Each local/PR/master/tag producer has an unpackaged acceptance index linking source identity, the same archive digest, actual runtime lock/SDK chains, required nested runtimes and raw JSON/TAP/log hashes. Missing reports, wrong hashes, mixed producers and partial suites are refused. The LiveShare browser scope includes native viewer, business Origin, real configuration HMR and authentication isolation. Production Relay and OAuth, real external authorization, and cross-product notification localization remain outside this scope.
