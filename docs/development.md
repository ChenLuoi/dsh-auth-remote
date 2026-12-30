# Development

[简体中文](development.zh-CN.md)

Development and default tests use upstream Alpha `0.4.1-alpha.1` for candidate `0.5.3`. See the [published `0.5.2` record](support-history.md#publication-0.5.2) for the previous verified matrix.

Development and candidate verification use Linux with `/proc`, Node.js `24.22.3`, pnpm `12.5.1` and Playwright Chromium. Default host `0.4.1-alpha.1` requires Node `^24.22.3 || >=26.13.1`. The plugin engine stays `>=24`.

## Set up and check a checkout

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm check
pnpm pack:local
pnpm smoke
```

`pnpm check` runs type checking, formatting, build, package/deployment/document checks, then unit, integration, CLI, and browser tests. `pnpm pack:local` writes `artifacts/dsh-auth-remote-0.5.3.tgz` after static checks; it does not publish. `pnpm smoke` first runs `pack:local` again to prepare a new candidate, then installs it into an isolated DSH home, briefly starts the pinned runtime, checks readiness, anonymous redirection/denial and online CLI status, then stops it. It does not consume a previously frozen digest; use `verify:packed --suite smoke` for that.

## Use the isolated development profile

```sh
pnpm dev:prepare
pnpm dev:install
pnpm dev:start
```

The scripts manage only `.dev/runtime-<version>` and `.dev/dsh-home` under this checkout; the default listener is `127.0.0.1:13090`. They reject an ambient `DSH_HOME` pointing elsewhere and symlinked development paths. `dev:install` rebuilds and installs the current archive even when the version stays the same. `dev:start` runs DSH in the foreground; Ctrl+C stops it. A source watcher can run in another terminal with `pnpm dev`, but rebuilds still need `dev:install` and a `dev:start` restart to load the new package.

For direct inspection, use the same isolated home explicitly:

```sh
DSH_HOME="$PWD/.dev/dsh-home" "$PWD/.dev/runtime-0.4.1-alpha.1/node_modules/.bin/dsh" plugin --profile web exec dsh-auth-remote status --json
```

The development home contains test account data. Keep it private and do not commit or copy it into a deployment profile.

## Test boundaries

`pnpm test:unit` covers the auth state machine, TOTP, backup codes, origin policy, translations, storage durability and lock recovery. `pnpm test:integration` exercises real HTTP/WebSocket sockets, native readiness, cookies, origin decisions and revocation. `pnpm test:cli` builds the real archive and tests interactive and noninteractive commands against isolated profiles and Unix sockets. `pnpm test:browser` boots the selected DSH version with temporary profiles and verifies the login and Security & sign-in UI, native settings, workspace, upload/preview, SSE, WebSocket and an HTTPS forwarding chain.

Browser network traffic uses a Node HTTP/HTTPS forwarder. The dedicated self-signed certificate and key under `tests/fixtures/tls/` are test fixtures only; they are never packaged or deployment credentials. Chat uses a local model stub. No real third-party authorization or paid model request is exercised. The default browser is Playwright Chromium; `DSH_TEST_BROWSER` can select a local browser executable, and `DSH_TEST_BIN` can select another binary only if it reports the exact selected version (default `0.4.1-alpha.1`).

Shared Host environments are allowlisted without real model credentials/endpoints; browser launch removes ambient proxy variables. Before first key entry, `localModelEndpoint` points native llm-deepseek baseURL at a local HTTP stub, without preseeded keys or disabled onboarding. UI cases require zero model calls; proxy chat allows only local chat and native session-title POSTs. Counts are checked at fixture close and unexpected requests fail.

The profile uses the official browse backend with a 1,000-entry limit, including on desktop-capable loopback launches. The `workspace directory` browser cases exercise this backend through DSH's workspace controls. On hosts with resident Factories, the adapter connects the browser surface to the three directory flows for owner pages. See [DSH-DIRECTORY-001](legacy-compatibility.md#dsh-directory-001) for the exact legacy and Factory contracts. The targets `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1` also declare a fourth flow in the workspace editor, backed by the same browser Factory.

The native pairing adapter keeps the Host's poll contract and issues the protected session only after persistence. The `remote authorization` and `delegated sessions` browser cases use the real QR and pairing controls on provider targets. The synchronous contract has a separate integration simulation. See [DSH-PAIRING-001](legacy-compatibility.md#dsh-pairing-001) for exact applicability and evidence.

Device registration uses the installed Hub service and the session's native Peer. `tests/integration/device-hub.test.ts` exercises directory isolation, browser presence and restoring offline entries with the exact provider SDK. The native directory resource reads through `deviceHub/list` and receives the same session-scoped result. See [DSH-DEVICE-HUB-001](legacy-compatibility.md#dsh-device-hub-001) for applicability and lifecycle.

The protected device logout command is the entry point for the native Hub's logout operation. The plugin credential issuer confirms success after the transaction commits and all tracked connections for the device close. The integration suite injects a write failure before rename and checks that the same request can reuse its factor verification for 60 seconds. An incomplete request requires a fresh factor after that window when TOTP is enabled. A completed receipt still acknowledges the same request without additional revocation.

The `device management UI` test exercises the native Settings device entry, disabled sign-out for provisional rows, the plugin's factor dialog, a transient status poll failure and reconnection after session closure. It verifies the eight supported languages in the native light and dark themes. The screenshots capture the dialog at a narrow viewport before any factor is entered.

The DSH test runtime lives in `.cache/test-runtime/<version>` and is pinned separately from the source dependencies. Host services and React remain external to the client bundle. The [deployment guide](deployment.md) describes profile and backup rules.

Before changing compatibility declarations or adaptations, read the [legacy compatibility inventory](legacy-compatibility.md). Check runtime admission, test targets, CI and user claims together; remove exclusive runtime code and tests in the same change when its applicable versions leave support. Old plugin configuration follows its own migration policy. Keep shared security checks and update both inventory languages and both matrix views with exact-version evidence.

Isolated verification installs use pnpm file copies so shared package hardlink metadata changes cannot trigger client hot reloads in another profile.

Current support is in [README](../README.md#dsh-compatibility) and the [support policy](support-policy.md), release facts in the [bidirectional history](support-history.md), and adaptation evidence in the inventory. Never derive old release claims from the current manifest.

## Cross-version verification

`DSH_TEST_VERSION` accepts `0.2.1-rc.5`, `0.2.2-rc.1`, `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1` and defaults to `0.4.1-alpha.1`. `DSH_TEST_BIN` must report the exact selected version. Ordinary and full plans each require complete CLI, browser and smoke coverage of the fourteen hosts. Core Host and Client type checks use the exact `0.4.1-alpha.1` development SDK. The separate `pnpm typecheck:rc5` checks both entry points against the exact `0.3.0-rc.5` SDK. The account integration exercises the official Connection, Remote, Gateway and account services with a local Platform substitute. Tests of the Token bridge and its native HTTP behavior run in a separate process against `0.2.2-rc.5` from `tests/sdk/token`. Every host consumes one client build with React and DSH modules externalized. All fourteen must check the real Loader, model runtime context/`DSH_WEB_URL` and IPv4/IPv6 HTTP/HTTPS security boundaries; missing transport fails instead of skipping.

```sh
DSH_TEST_VERSION=0.2.1-rc.5 pnpm test:cli
DSH_TEST_VERSION=0.2.1-rc.5 pnpm test:browser
DSH_TEST_VERSION=0.3.0-rc.4 pnpm test:cli
DSH_TEST_VERSION=0.3.0-rc.4 pnpm test:browser
```

Browser tests save light/dark, desktop/narrow-screen screenshots under `.cache/ui-review/<version>` for visual review. Security CSS is installed and removed with the plugin, scopes its selectors to the plugin page, and reads the host's live `--dsw-*` tokens. The standalone login uses a subset of DSH 0.2.0-rc.1 theme tokens and the system color scheme without reading host preferences before authentication.

Official-account integration loads the locked DSH `0.4.1-alpha.1` account provider with a local Platform stand-in. Cases check the original redirect URI and PKCE verifier, rejected state, URL and session combinations, duplicates, cancellation, expiry and retries. Browser coverage checks instructions, paste and confirmation after failed loopback navigation, blocked popups, locale and responsive light and dark layout. Actual official-account authorization remains outside local coverage.

On `0.4.1-alpha.1` the integration fixture loads `@deepseek-ai/dsh-deepseek-account-notifications` alongside the login provider. Runtime receipts verify the WebApp dependency and version. The browser checks use each host’s native notification UI. Loader observers prefer `isReady` and `id` and retain the older state and UID checks for hosts without these fields.

Core account tests load the exact provider from locked development dependencies, so they do not require a pre-existing CLI runtime cache. The isolated Token SDK uses `0.2.2-rc.5` to check that a missing temporary callback reports `503 account_unavailable` before submission and ordinary authentication still works. Browser tests exercise the provider installed into each isolated DSH profile.

All fourteen targets exercise manual sign-in and accepted configuration. On `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5`, two private runtimes verify native child ownership and notification slots across client and component HMR, disposal, later writers and cancellation. Older entries without children retain public registration. See DSH-ACCOUNT-001 and DSH-ACCOUNT-SLOT-001.

On `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`, a local consumer uses `accountSignIn.open()` under `account/watch`. The suite checks saved preferences, permission withdrawal and regrant, plugin reload, local Platform PKCE, the manual callback and native notice display and dismissal.

`live-config.spec.ts` observes the real Loader reference/fiber, auth/store identity, lock, listener and SSE/WebSocket continuity, checks the loaded dependency chain and restarts to verify the profile override. It does not fabricate services. Dialog regression covers cancellation/errors, focus/keyboard, optional/enforced TOTP, one-time code copying and redirect holds after revocation. Task documents, test credentials, profiles, screenshots and generated directories must remain outside the npm archive.

`account-login.spec.ts` exercises genuine settings and module HMR on all fourteen targets. It checks listener replacement, queued independent Settings writes, genuine nesting refusal and manual sign-in after replacement. `startup-compatibility.spec.ts` faults isolated plugin copies to exercise Loader and plugin denial with the native webserver independently disabled. Both paths exit without TCP, HTTP, readiness or WebSocket listeners. See DSH-HMR-001.

The account preference binding recovers an initial failed read through the native describe mirror’s `ensure()` API. Recovery of an already held namespace uses the explicitly injected `remote.settings` transport and folds the accepted namespace back into that mirror. A sign-in click while the preference is loading waits for the shared read, then uses the latest accepted true/false value; loading does not select the native flow. Browser regression covers initial failure, a temporarily missing namespace and delayed reads for both routing choices.

The three-namespace Search/Fetch form on `0.2.1-rc.5` and `0.2.2-rc.1` covers settings and credentials, refused saves, refresh and restart, and revoked-session refusal. On all fourteen targets, `rc-navigation.spec.ts` checks global, session and right-sidebar More, native Settings and model selection, and revocation. It creates a real session with an empty completed turn and inspects Market and Creator entries without external authorization. Local model and external request counters stay zero.

Independent Search and Fetch billing is verified on `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`. Default automatic Search, explicit selection, clearing overrides and restart persistence are verified on `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`. Fetch defaults to `http` on those exact automatic-Search targets. The tests check credential save, replacement and removal, plus rejection of anonymous or revoked requests, with zero model, Search, Fetch or external calls.

Startup diagnostics read installed declarations and explicit lifecycle records, warning once per process/version/state across configuration/module HMR. The three Alphas retire from maintenance in published `0.3.6` after their original 2026-10-28/14-day/2026-11-11 window, with last support `0.3.5`; retiredOn=2026-11-13 is a preparation date. Alpha-only positive legacy-module-HMR branches are removed; generic warning/date unit contracts remain, and real warning/source-HMR checks remain in the historical `0.3.6` maintenance-retirement suite. The six technical retirements retain release `0.3.1`/last `0.2.0` history. Dates never stop service; necessary API/identity/security failures still refuse it.

`host-release.spec.ts` derives the thirteen adjacent pairs from the complete matrix, switching and restoring each host in one temporary profile and port. `0.2.1-rc.5` has no predecessor.

The five Token pairs verify the native prompt on the move to the previous host and explicitly reload on return. The seven provider pairs verify the native prompt in both directions. The Connection transition explicitly reloads in both directions. All thirteen preserve the original password session and saved Settings.

- Token pairs are `0.2.1-rc.5` ↔ `0.2.2-rc.1`, `0.2.2-rc.1` ↔ `0.2.2-rc.2`, `0.2.2-rc.2` ↔ `0.2.2-rc.3`, `0.2.2-rc.3` ↔ `0.2.2-rc.4`, `0.2.2-rc.4` ↔ `0.2.2-rc.5`.
- The Connection transition is `0.2.2-rc.5` ↔ `0.3.0-rc.1`. Token admission refuses delegated sessions and excludes them from the count. On return, valid delegated sessions recover at their original deadline. Expired and revoked sessions remain denied.
- Provider pairs are `0.3.0-rc.1` ↔ `0.3.0-rc.2`, `0.3.0-rc.2` ↔ `0.3.0-rc.3`, `0.3.0-rc.3` ↔ `0.3.0-rc.4`, `0.3.0-rc.4` ↔ `0.3.0-rc.5`, `0.3.0-rc.5` ↔ `0.4.0-rc.1`, `0.4.0-rc.1` ↔ `0.4.0-rc.2`, and `0.4.0-rc.2` ↔ `0.4.1-alpha.1`.

On `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`, `remote-delegation.spec.ts` exercises native QR and pairing, the native device directory, hub withdrawal and restoration and targeted revocation under ordinary HTTPS and HTTPS forwarding. The six exact Token targets exercise password-only access. `dsh-bootstrap.spec.ts` checks rejection of native credentials issued by the stock host.

## Consume a fixed archive

`pnpm verify:packed` consumes an existing tgz without building or packing. Record the archive with `node scripts/packed-artifact.mjs record` first, then pass the archive, that digest, an exact declared DSH release and one or more suites:

```sh
archive="artifacts/dsh-auth-remote-0.5.3.tgz"
digest="$(cut -d ' ' -f 1 artifacts/SHA256SUMS)"
pnpm verify:packed --archive "$archive" --sha256 "$digest" --dsh-version 0.2.2-rc.5 --suite cli --suite browser --suite smoke
```

The consumer validates the package name/version and selected release declaration, stages those exact bytes at the fixed artifact path and restores only the archive's dist. CLI execution and installation comparisons therefore use that dist. It rejects unsafe tar entries, a changed digest, unknown selections, zero actual tests and skipped/cancelled/todo tests. Node's passing placeholder for a test file with no matching cases does not count as a real test. `--test-name-pattern` optionally filters one `cli` or `browser` suite; its report is explicitly partial and includes the files, pattern and actual commands. Fixed specialized suites cannot override their filter/count requirements; every required file must register tests.

| Suite          | Selection                                                                                                                                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cli`          | All CLI test files                                                                                                                                                                                                |
| `browser`      | All browser test files                                                                                                                                                                                            |
| `smoke`        | Install and briefly boot the archive in a new marked home                                                                                                                                                         |
| `theme`        | The exact login/security theme and narrow-screen case (one real test)                                                                                                                                             |
| `account`      | Startup compatibility, account login and live config on `0.2.1-rc.5`                                                                                                                                              |
| `host-release` | `0.2.2-rc.1`, `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`, one real round-trip case |

Consumption is serial within a checkout, enforced by a consumer lock. Each suite checks the input archive, fixed consumer archive and restored dist again. JSON reports and test logs remain under `.cache/verify-packed/`. Smoke creates its marked temporary root directly under `.cache/v-*` to keep the management socket within Linux's pathname limit in the default GitHub checkout. It uses its own runtime/home and `--port 0`; it reads only that child process's announced actual loopback address and checks online CLI status in the same profile. Existing `.dev/dsh-home` and services on 13090 are independent. Only the newly created verification root is removed. `DSH_VERIFY_ROOT` is internal and rejects unmarked, symlinked or external paths; ordinary development commands retain their existing profile and port.

## Historical retirement verification

Independent technical refusal belongs to the `0.3.1` release record. Three maintenance retirement suites belong to the `0.3.6` release record. The current workflow runs only the fourteen complete targets. Startup rejection on those hosts continues to verify Loader and plugin admission and the absence of TCP, HTTP, readiness and WebSocket listeners. See the [support history](support-history.md).

## Producer and unpackaged acceptance index

After core checks, run `node scripts/pack.mjs` once, then `node scripts/packed-artifact.mjs record` to write adjacent `SHA256SUMS` and unique `producer.json`, binding HEAD/full diff/untracked bytes and modes, archive and Node/pnpm identity. Even identical tgz bytes receive distinct producer identity. Consumer report schemas remain; `report-*-evidence.json` links the raw report/logs and every `report-*-runtimes/` receipt. Actual preparation within the acceptance context records CLI/lock/DSH→WebApp→the exact SDK, account provider and any bundled Hub and complete-tree nlink=1 checks, including smoke, previous-host and private-account runtimes.

Using each printed report path, copy this producer’s original JSON, adjacent sidecar, receipt directory and every sidecar-listed raw log into a new ignored unpackaged directory, retaining basenames. Smoke has three actual log suffixes: dev-prepare.mjs, dev-install.mjs, smoke.mjs; do not copy an absent synthetic smoke log. Do not mix historical producers or partial results. After consumption, use `packed-artifact.mjs index ARCHIVE SHA256 REPORT_ROOT OUTPUT`; see the [release guide](releasing.md) for the command. The index requires 42 complete CLI, browser and smoke keys, original digests and the required runtime roles. Missing, duplicated, mixed-producer, wrong-copy and partial evidence fail.

## Ordinary and full CI plans

`scripts/ci-plan.mjs` selects ordinary verification only when every changed path is one of `CHANGELOG.md`, `CHANGELOG.zh-CN.md`, `CONTRIBUTING.md`, `CONTRIBUTING.zh-CN.md`, `LICENSE` or `tests/unit/i18n.test.ts`. Any other path selects full verification, including source, shared tests/helpers, package/lock/build scripts, workflows, README, support policies and compatibility inventories. Renames/copies, unknown statuses, empty or incomplete differences and an unexpected/dirty checkout also select full. PR comparison uses the actual event base/head and verifies merge parents; push comparison uses before/after. Missing commit evidence falls back to full.

Manual dispatch, unknown events, releases and Monday 00:00 UTC verification use full. Ordinary and full both require fourteen complete CLI, browser and smoke targets for 42 coverage keys. Aggregation requires successful validate, cli-smoke and browser jobs.

Keep fixed-port cases serial per checkout. Local parallelism requires independent source/dist/artifacts/runtime/profile trees, writable node_modules copies and network namespaces; pnpm copy installation and nlink=1 checks prevent shared HMR inode changes.

On `0.2.2-rc.1`, `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`, `native-transport.spec.ts` checks genuine assets and fallback ETags via GET, HEAD and 304, anonymous and revoked refusal, cache semantics, four mux cases across native HTTPS and HTTPS forwarding, and actual expiry and revocation. Native Gateway and ws own transport. Provider hosts use native session peers while Token hosts retain the earlier instance wrapper.

The new-host `account-login.spec.ts` source-HMR fault case preserves the initial instance on import failure, then throws after genuine replacement initialization to prove old/failed resource cleanup and native automatic rollback. It checks real provider fibers, listeners, state-lock nonces, mux closure, persisted authentication, the first restored Settings save and final lock reacquisition. The copied entry uses one canonical file URL and explicit native watch roots; public log export observes warnings without replacing HMR.

Browser language tests cover all eight plugin dictionaries, login fallback/memory, native accepted preference vs optimistic edits, delayed/unavailable/failed reads and saves, storage failures and sign-out/revocation persistence. DSH's native language catalog is unchanged. CLI tests require fixed English across environment languages and reject every `--lang` form before profile access; the published `0.2.0` retired fixture keeps its historical Chinese contract.

`liveshare.spec.ts` verifies native viewer carrier/index and administrator isolation on `0.2.2-rc.1`, `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`. Native business Origin tests exercise Start and Redeem on `0.2.2-rc.1`, `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5`, and Start and Status on `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`. The real Connection Fetch fixtures cover HTTP, HTTPS, forwarding, origin admission and configuration HMR. The Token bridge restores the original Origin after Start and Redeem. Provider Status preserves its validated header.

Published `0.3.7` completed final tag-archive acceptance and public distribution verification. The eight exact `0.3.6` declarations retain their historical evidence. Published `0.3.5` retains ten original declarations; `0.2.2-rc.2` support is not retroactive. For `0.4.0`, acceptance uses one final archive on Linux with Node.js `24.22.3` and Chromium. Real proxy products, external authorization, non-loopback IPv6 interfaces and other platforms/browsers remain unverified.

Development dependencies use DSH `0.4.1-alpha.1`, Cordis `4.3.1-alpha.1`, Schemastery `3.21.1-alpha.1`, React `19.3.1` and React types `19.3.2`. `pnpm typecheck:rc5` checks Host and Client types in a temporary source copy against `0.3.0-rc.5` with Cordis `4.2.1` and Schemastery `3.20.1`. `check:static` runs both SDK checks. The Token SDK uses `0.2.2-rc.5`, Cordis `4.1.0` and Schemastery `3.19.0`. Its DSH distribution uses Loader and Include `1.1.0`. Runtime receipts record what the installed host actually loaded. Keep `autoInstallPeers: false` and only verified, installer-required exact release-age exceptions. Configuration observation reads canonical `entry.fiber.ctx.fiber.effectiveConfig`, falling back to `config` only when the old host has no accessor; inactive fibers, absent values and non-`.get()` references fail. Production retains the constructor's native Volatile reference.

`settings-icon.spec.ts` runs on all fourteen targets. On `0.2.2-rc.1`, `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`, it checks the native shield, size, currentColor, selection, themes, narrow layout and withdrawal and recreation. DSH `0.2.1-rc.5` uses the host default icon. Complete browser reports check named cases and actual registrations. Only `host-release.spec.ts` and `liveshare.spec.ts` have zero registrations on `0.2.1-rc.5`.

LiveShare is an experimental optional plugin with `listedByDefault: false`. Local tests cover native viewer admission and business Origin. On `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`, the installed viewer and owner gateway also exercise chunked file and image uploads into an isolated profile through a loopback Relay substitute. Production Relay, OAuth and viewer model traffic are outside the test scope. DSH-LIVESHARE-001 records exact historical and installation-tier applicability.

Source, prototypes, stage checks, complete candidates, PR/master/tag producers and post-publication byte checks are separate evidence. See bidirectional inventory entries `DSH-ACCOUNT-SLOT-001`, `DSH-RESOURCE-001` and `DSH-LIVESHARE-001` for private dependencies, exact applicability and retirement conditions.
