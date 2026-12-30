# Changelog

[简体中文](CHANGELOG.zh-CN.md)

This file records user-visible changes to the released package. Version numbers follow the package's `package.json`; release tags use the same number with a `v` prefix. Add changes under Unreleased while developing, then move them to a dated version before tagging.

## Unreleased

## 0.5.3 - 2026-12-30

- Add `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1` to the complete DSH verification matrix. Keep `0.4.0-alpha.1`, `0.4.0-alpha.2`, `0.4.0-alpha.3` installation-compatible after checking upstream RC coverage.
- Restore native pairing styles on DSH `0.4.1-alpha.1` by pinning its new stylesheet digest. Earlier provider hosts retain the previous digest.
- Support the prerelease WebServer, Cordis and Schemastery peers for `0.4.1-alpha.1`. Verify the separate notification service alongside manual account sign-in, device revocation and live configuration. The plugin retains its v3 authentication state.

## 0.5.2 - 2026-12-26

- Restore native QR redemption on DSH `0.4.0-alpha.1` by establishing the protected exchange context before the native handler.
- Connect the official browser directory picker to the workspace editor, the fourth native directory flow in DSH `0.4.0-alpha.1`.
- Add DSH `0.3.0-rc.5` and `0.4.0-alpha.1` for twelve exact CLI, Chromium and smoke targets. Keep nine installation-compatible hosts and use upstream Alpha for development and planned migration.
- Back up the full DSH home before the first Alpha start. Workspace and schedule storage move to v3, and Session logs can contain `environment/change`. Rollback requires the previous host, plugin, configuration and matching backup.

## 0.5.1 - 2026-12-22

- Advertise the configured `publicUrl` origin through the native WebServer origin so MCP OAuth redirect URIs use the public HTTPS entry behind a reverse proxy. Admit the registered-origin `/mcp/oauth/callback/<64 lowercase hex>` document navigation with `Sec-Fetch-Site: same-site` or `cross-site` without bypassing the DSH session check; other navigation paths remain restricted.
- Admit installed Android app launch navigations to the registered-origin `/` and `/auth-remote/login` paths when Chromium reports them as `same-site` or `cross-site` top-level document navigations, without bypassing the session gate or other navigation restrictions.

## 0.5.0 - 2026-12-22

- Add DSH `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3` and `0.3.0-rc.4` to the candidate matrix and use `0.3.0-rc.4` for development. Require complete CLI, Chromium and smoke on ten exact hosts. Keep nine installation-compatible hosts and prepare the retirement announcement under the support policy.
- Restore browser directory selection and support asynchronous native pairing claims. Integrate the native Devices entry with second-factor confirmation and per-device session revocation.
- Migrate v1 and v2 profile state to v3 with private rollback copies. Existing sessions keep their expiry and count. Register an existing browser by signing in again.

## 0.4.1 - 2026-11-30

- Add exact support for DSH `0.2.3-alpha.3`, including native device authorization and manual sign-in from the public account service. Keep eleven exact Token exceptions and require the Connection provider on other technically admitted hosts. Verify the default Web client on thirteen exact hosts with one archive.

## 0.4.0 - 2026-11-23

- Add exact DSH `0.2.3-alpha.2` support alongside the eleven existing hosts. On this host, use native Connection authentication, refuse native token-only access and authorize devices through native QR invitations and pairing. Device sessions have a fixed lifetime of 1, 3 or 7 days, with 3 as the default.
- On DSH `0.2.3-alpha.2`, add a sign-in method switch in the upper-right corner of the login card. Pairing starts automatically and supports refreshing or cancelling the request. If an approval write fails, the same live pairing request and unused second factor can be retried.
- Migrate authentication state to v2 while preserving account data and verified password-session deadlines. Deliver pasted official DeepSeek sign-in callbacks to the native provider with their original PKCE and state.
- Use Node `24.22.3` for release verification. Require one archive to pass complete CLI, browser and smoke on twelve hosts. The full plan also requires independent technical refusal on `0.2.1-alpha.2`.
- Record the published `0.3.6` archive, completed verification and actual distribution times in repository documentation.

## 0.3.7 - 2026-11-20

- Add exact support for DSH `0.2.2-rc.3`, `0.2.2-rc.4` and `0.2.2-rc.5` alongside the eight existing hosts. Use the upstream RC prerelease `0.2.2-rc.5` for development and migration guidance. Technical admission and maintenance history remain in effect.
- Extend real host regressions for native account and notification slots, Settings, resources and uploads, LiveShare viewer isolation and adjacent host switches. The `0.2.2-rc.5` Search settings regression checks automatic selection, removal of the saved override and persistence across restart. The tests use local endpoints and require zero external service requests.
- Require one archive to pass complete CLI, browser and smoke on eleven hosts. Full and release plans also require independent technical refusal on DSH `0.2.1-alpha.2`. The released archive passed all 34 coverage entries. See the [publication record](docs/support-history.md#plugin-0.3.7).

## 0.3.6 - 2026-11-13

- Preserve the native DSH `0.2.2-rc.2` account entry, notification children and ownership through real client/native-component HMR, disposal and later-writer protection. Older entries without children retain public registration. Document the private adaptation and its evidence boundaries in both languages.
- Declare eight exact hosts, with minimum support `0.2.1-rc.1` and recommended development/migration RC prerelease `0.2.2-rc.2`. Retire maintenance of `0.2.1-alpha.3`, `0.2.1-alpha.4` and `0.2.1-alpha.5`, preserving the original window and last-supporting plugin `0.3.5`. Technical admission remains `>=0.2.1-alpha.3`, including prereleases without a new upper bound.
- Pin DSH `0.2.2-rc.2` development dependencies and the merged account provider. Local Platform/notification stand-ins cover account lifecycles and native Search/Fetch billing, credential save/replace/remove, refusal and restart persistence, without real external authorization or paid services.
- Remove LiveShare Owner/Relay product-flow E2E and exclusive fixtures. Retain production Origin adaptation, real native viewer, Connection business-Origin/configuration-HMR and shared authentication checks; product flows are unverified.
- Keep complete eight-host CLI/browser/smoke in ordinary/full. Only plugin `0.3.6` full/releases add three maintenance-retirement targets; independent `0.2.1-alpha.2` technical refusal remains. An unpackaged index binds each producer’s source, same archive, actual runtimes/SDKs and raw reports, refusing omissions, wrong hashes and partial suites.
- Synchronize published `0.3.5` facts, full backups/independent-profile migration and rollback with matching host/plugin/configuration/data. This date records release preparation; final same-archive acceptance, Actions and publication remain pending.

## 0.3.5 - 2026-11-06

- Prepare plugin `0.3.5` for release with exact DSH `0.2.2-rc.1` support, retaining all nine existing targets. Use this RC prerelease as the development default, recommended host and current migration target; admission and legacy/retirement history stay unchanged.
- Pin the development DSH SDK to `0.2.2-rc.1`, Cordis to `4.1.0` and Schemastery to `3.19.0`, without changing production authentication behavior.
- Extend exact browser coverage and registration checks for native resources, mux, HMR rollback, LiveShare, eight languages and the native shield on both `0.2.2-alpha.3` and `0.2.2-rc.1`; add their real host-switch round trip and retain full ten-host same-archive release verification.
- Align bilingual support, compatibility inventories and upgrade/release guides. Publication remains subject to PR/master CI and the tagged release workflow.

## 0.3.4 - 2026-11-05

- Upgrade the development SDK to DSH `0.2.2-alpha.3` and observe the Loader-owned effective configuration without replacing volatile references.

- Declare nine exact DSH targets, adding `0.2.2-alpha.3` as development default and recommended host. Retain the existing legacy dates.
- Withdraw support for DSH `0.2.2-alpha.2` in this release under an explicit 2026-11-05 zero-day exception: its native settings update hook is incompatible with newly resolved Cordis dependencies. Upgrade the host to `0.2.2-alpha.3`; downgrading the plugin does not repair the host. Remove only its positive verification target, retain shared adaptations and security checks, and keep technical admission unchanged.
- Add the native shield to Security & sign-in navigation on `0.2.2-alpha.3`; older hosts keep their default icon. Preserve native slot disposal and viewer isolation, and require specialized browser registration and actual eight-language coverage.
- Synchronize bilingual production prerequisites, isolated-profile upgrade/backup/rollback, compatibility inventories and published `0.3.3` facts. Verification reports stay outside the package. The local candidate was prepared on 2026-11-03; actual publication is confirmed by the release workflow and registry.

## 0.3.3 - 2026-10-30

- Add DSH `0.2.1-rc.5` to the compatibility declaration and CLI, complete browser and installation-smoke matrices. Retain all existing supported releases and the `0.2.2-alpha.2` development default and recommendation.
- Cover native `0.2.1-rc.5` ↔ `0.2.1-rc.4` host switching, Search/Fetch settings and navigation, while retaining authentication, account sign-in and hot-reload regression coverage.
- Rewrite the English and Chinese README around current installation and usage. Remove outdated candidate and retired-version descriptions, repeated capability version lists and the LiveShare compatibility section.

## 0.3.2 - 2026-10-28

- Add DSH `0.2.2-alpha.2` to the original seven exact targets and pin the development default and manual migration recommendation to it. Retain DSH `>=0.2.1-alpha.3`, forward admission and plugin Node `>=24`.
- Gate native named/fallback HTTP resources before Fetch conversion while preserving native routing, ETag/HEAD, stream cancellation and in-process peer reads.
- Isolate LiveShare viewers from the administrator client; restore trusted business Origin only for the two native Owner-login POSTs. Verify basic flows with a local Relay protocol stand-in and keep share/session lifetimes independent; real Relay/OAuth and visitor business operations are outside that verification.
- Make CLI text fixed English and remove `--lang` and environment-language selection; old language arguments are invalid. Preserve JSON fields, exit codes, confirmation and secret-input contracts.
- Complete browser English, Chinese, Japanese, Spanish, French, German, Russian and Brazilian Portuguese without expanding old DSH language catalogs. Remove the login language selector; use new `dsh-auth-remote-lang` memory, then `navigator.language`, then English. Remember only native accepted preferences and keep them on sign-out. Ignore, retain and do not migrate old `dsh-auth-remote.locale`.
- Extend native caching, mux compression/expiry/revocation, host switching, UI and genuine HMR failure/rollback regression while retaining ACCOUNT/HMR, allowedOrigins and shared security checks.

- Clean regular build output before emission so deleted modules leave no stale published declarations.

## 0.3.1 - 2026-10-28

- Publish `0.3.1` for seven exact DSH releases, adding `0.2.1-rc.3` and `0.2.1-rc.4`; use `0.2.1-rc.4` by default and require DSH `>=0.2.1-alpha.3`.
- Retire six older hosts with plugin `0.2.0` as their last supported plugin. Mark `0.2.1-alpha.3`, `0.2.1-alpha.4` and `0.2.1-alpha.5` legacy from 2026-10-28, with earliest retirement eligibility 2026-11-11 (Asia/Shanghai); dates do not automatically stop support.

- Remove retired-host-only IPv4/TLS/protocol/public-URL and direct Settings branches. Remove old theme fallbacks and delegate focus color to native rules while retaining shared authentication, Secure, revocation and TLS-failure cleanup. Keep account callback, HMR context and old allowedOrigins configuration migration.
- Extend six real host-switch pairs, three Search/Fetch targets and both new RC menu/model-selection regressions, rejecting missing registration or zero-case false success. Point native model baseURL at a local stub before first key entry, preserve credential-free onboarding, and require zero model calls for UI cases.
- Add independent retired-host installation rollback/whole-package Loader refusal verification. Full/releases verify adjacent `0.2.1-alpha.2`; ordinary accepts only its planned skip. This migration additionally verifies all six retired hosts against the same candidate digest.
- Synchronize bilingual current support, bidirectional history, development/deployment/release and migration/rollback guides. Preserve both previous-release support policies unchanged; preparation dates do not establish npm publication.

## 0.2.0 - 2026-10-19

- Regenerate stable Cordis/Schemastery lockfile resolutions and peer snapshots for clean frozen installs; shorten managed verification profiles and test real Unix socket binding at the default CI checkout length.

- Synchronize current normal/legacy dates, two-way history navigation, adaptation evidence and frozen-artifact operating guides without retiring any supported DSH version.

- Add manually maintained bilingual, bidirectional support history with exact historical evidence, archive availability and clear separation of published releases from the RC candidate.

- Add conservative ordinary/full CI planning: keep every-release CLI/smoke, fixed browser capability suites for six low-risk paths, full verification for all other changes and weekly Monday UTC checks.

- Build one release artifact, verify its producer identity across all declared CLI/smoke and complete-browser targets through a shared workflow, and gate publication on the same successful artifact.

- Add fixed-archive CLI/browser/smoke consumption with SHA-256 and package checks, restored dist, explicit suites, strict test counts and an isolated ephemeral-port smoke profile.

- Require independent profile-level native-listener disable for protected remote deployments; verify real Loader bundle skipping and plugin runtime refusal on both RC targets without listener fallback.

- Emit process-scoped startup maintenance warnings for legacy or unverified DSH versions, preserving warning history through HMR. Keep technical admission independent of dates and record no actual retirement.
- Verify the native DSH `0.2.1-rc.2` Search/Fetch settings over the protected remote Host, including three namespaces, test-credential redaction, persistence and session refusal, without invoking paid providers.
- Add candidate targets DSH `0.2.1-rc.1` and `0.2.1-rc.2`, pin development/default verification to `0.2.1-rc.2` with stable Cordis and Schemastery, and retain all eleven release targets. Correct account branches and four real host-release round trips; assert visible focus and switch thumbs on older themes. These additions do not change published `0.1.10` history.
- Publish bilingual support-lifecycle rules with explicit legacy dates, continued verification until actual retirement, independent technical admission and exact-version release evidence requirements.

## 0.1.10 - 2026-10-19

- Add DSH `0.2.1-alpha.4` and `0.2.1-alpha.5` support, pin development/default tests to `0.2.1-alpha.5`, and extend CLI, full browser and installation-smoke verification to all nine supported releases. Retain the remote callback and HMR isolation adaptations, exercise native host-release refresh on `0.2.1-alpha.4` and `0.2.1-alpha.5`, and declare `engines.dsh >=0.1.7-rc.1`.
- Fix native Settings writes after a running DSH hot-reloads the plugin: initialize the listener outside the reload transaction context so re-enabling remote account sign-in still enters the native configuration queue.
- Fix configuration retry after an initial Settings read failure or a temporarily missing namespace, and wait for the loaded preference before choosing manual or native account sign-in.
- Simplify the standalone sign-in heading and remove redundant account instructions; show account overview labels and reserved value rows before loading completes.
- Use a visual switch for remote account sign-in, place its explanation under the feature, show required TOTP policy as inline help, compact security actions and simplify account sign-in instructions with matching dialog styles.
- Add default-on `manualAccountLogin` through native Settings profile overrides. Accepted saves affect new attempts immediately; disabling preserves admitted authorizations and restores native entries. Manual admission uses SemVer `>=0.2.1-alpha.3` including prereleases, required APIs and configuration; exact full-feature targets are `0.2.1-alpha.3`, `0.2.1-alpha.4` and `0.2.1-alpha.5`.
- Default `requireTotp` to false while preserving explicit policy, existing TOTP and backup codes. Reorganize Security & sign-in into account overview, sign-in options and task dialogs for passwords, TOTP and current/all-session sign-out.
- Show backup codes once in the same successful TOTP dialog, with Copy all, protected acknowledgement and a redirect hold after revocation. Preserve atomic verification, cancellation/errors, rate limits, session and callback security boundaries.

## 0.1.9 - 2026-10-15

- Add DSH 0.2.1-alpha.3 to the compatibility declaration and seven-version CLI, installation smoke and browser matrix; use its packages for development and default verification.
- Validate the listener's bound port before finalizing authentication. Adapt browser Settings navigation and startup URL observation to DSH 0.2.1-alpha.3.
- Add an instruction-first official DeepSeek sign-in dialog on DSH 0.2.1-alpha.3. Open authorization only on explicit confirmation, then accept a pasted loopback callback URL through an authenticated, session-bound POST and reuse native state/PKCE exchange and credential storage. Handle blocked popups, invalid callbacks, cancellation, expiry and retries without a local listener or tunnel.
- Preserve the native API-key setup alternative in the DSH 0.2.1-alpha.3 manual account dialog. Selecting it continues credential onboarding without completing setup or starting account authorization; the account menu can reopen the same editor.
- Align the manual account sign-in dialog with DSH modal typography, spacing, controls and themed surfaces, keeping actions visible on short screens while the content scrolls.
- Publish bilingual compatibility inventories with complete DSH version numbers, feature-to-version and version-to-feature matrices, implementation/test references and migration/retirement rules.

## 0.1.8 - 2026-10-12

- Allow anonymous GET/HEAD access to the exact PWA manifest and favicon paths, and link the manifest from sign-in with the required CSP permission. Keep origin checks and business authentication in place.

## 0.1.7 - 2026-10-10

- Automatically declare the finalized native bridge authority in Connection's trusted hosts, fixing downstream plugin POST rejection when a concrete listener address was not explicitly trusted. Use the actual bound port and retain the legacy loopback bridge.
- Merge and deduplicate explicit CLI trusted hosts and public authorities required by preserved paths, while retaining the outer public-origin and session checks.

## 0.1.6 - 2026-10-10

- Use DSH 0.2.1-alpha.2 for development and default verification, repair native WebServer/Connection composition, and retain all six declared releases in the CLI, smoke and browser CI matrix.
- Select one top-level `publicUrl`; resolve CLI/file listener settings before startup and derive missing URLs only after the actual port binds. Alpha.1/2 native Web prompts and `DSH_WEB_URL` use that final root; older runtimes keep their own model-side projection.
- Support alpha.2 native concrete IPv6 and HTTPS through the official listener, with whole-pair `tlsCert`/`tlsKey` overrides and explicit profile-versus-cwd path rules. Native cookies follow the listener protocol, while browser cookies follow the effective external origin. Preserve guarded uploads, streams, upgrades and revocation through both proxy protocol directions.
- Migrate legacy zero/single `allowedOrigins` inputs in memory with one warning per activation. Multiple entries and explicit coexistence with file/CLI `publicUrl` fail; existing multi-entry profiles must choose one root. Account state and profile files are not rewritten.
- Document the six-version capability matrix, native TLS/IPv6 setup and migration in both languages. Add a single Chinese legacy inventory with separate runtime and plugin-contract retirement rules; keep task files, test keys and runtime data outside the npm archive.

## 0.1.5 - 2026-10-03

- Verify DSH 0.2.1-alpha.1 with the existing authentication implementation and add it to the CLI, installation smoke, and browser CI matrix, retaining all previously tested versions.
- Declare all verified releases in `dsh.compatibility.dshReleases` and use DSH 0.2.1-alpha.1 as the default development, test, and release runtime; update pinned dependencies and bilingual guides.
- Wait for the native API key onboarding prompt before interacting with Host settings or the workspace picker, preventing delayed host dialogs from blocking browser verification.

## 0.1.3 - 2026-09-30

- Verify DSH 0.2.0-rc.2 and add it to the CLI, installation smoke, and browser CI matrix, retaining all previously tested versions.
- Use DSH 0.2.0-rc.2 as the default development, test, and release verification runtime; update pinned development dependencies and English/Chinese setup guides.
- Match the chat completion status used by both older DSH runtimes and 0.2.0-rc.2 in the HTTPS forwarding regression.
- Coordinate session-monitor redirects with security changes so a successful update retains its sign-in message and newly issued backup codes remain visible until acknowledged. Pending-operation protection expires after 30 seconds.

## 0.1.2 - 2026-09-29

- Align login and security settings with DSH typography, neutral colors, controls, and light/dark themes.
- Verify DSH 0.1.7-rc.1, 0.1.7-rc.2, and 0.2.0-rc.1 in the CLI/browser matrix; use 0.2.0-rc.1 as the default development runtime.
- Admit DSH versions `>=0.1.7-rc.1` without an upper version ceiling, retaining required authentication API and package identity checks. Later versions are forward-admitted, not individually verified.

## 0.1.1 - 2026-09-28

- Documented installation from the published npm package in English and Chinese.
- Made the release workflow publish the tested archive by an explicit file path, with a dedicated archive preparation command.

## 0.1.0 - 2026-09-28

- Initial public release of the single-user DSH remote authentication plugin.
- Added password sign-in, TOTP setup, one-use backup codes, and revocable sessions.
- Added browser route, API, stream, and WebSocket protection plus profile administration commands.
- Added English and Chinese deployment, development, and test documentation.
