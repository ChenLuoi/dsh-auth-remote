# Test guide

[简体中文](README.zh-CN.md)

The local candidate’s complete targets are `0.2.1-rc.5`, `0.2.2-rc.1`, `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1`. Development and planned migration use upstream Alpha `0.4.0-alpha.1`. The [published `0.4.1` record](../docs/support-history.md#publication-0.4.1) keeps its own thirteen-host acceptance.

Use Linux with `/proc`, Node.js `24.22.3`, pnpm 12.5.1 and Playwright Chromium:

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm check
```

| Group       | Development command     | Contract                                                                                                                                                                      |
| ----------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit        | `pnpm test:unit`        | Authentication, TOTP/backup codes, sessions, Origin, language, storage/locks, exact support, consumer/archive/index and workflow rejection contracts                          |
| Integration | `pnpm test:integration` | Real HTTP/WebSocket, native readiness, cookies, mutations/revocation, real account PKCE and resource streaming/backpressure                                                   |
| CLI         | `pnpm test:cli`         | Real archive/profile execution, private terminal prompts, fixed English, invalid --lang before profile access, stable JSON, Unix sockets, offline locks and uncertain results |
| Browser     | `pnpm test:browser`     | Exact native DSH, anonymous/login/security/settings/workspace/chat/upload/preview, SSE/WebSocket, TLS/proxy and lifecycle boundaries                                          |

Development CLI/browser wrappers rebuild and repack; final loops must use the [fixed-archive consumer](../docs/development.md#consume-a-fixed-archive). `DSH_TEST_VERSION` accepts only the twelve targets above. `DSH_TEST_BIN` must report that exact version; `DSH_TEST_BROWSER` may select an executable, otherwise use managed Chromium. Runtimes live in `.cache/test-runtime/<version>`; profiles are temporary. Ordinary development/smoke uses `.dev`; fixed-archive smoke owns a new marked short `.cache/v-*` root with independent runtime/home and `--port 0`. No command should use a real account directory.

Use pnpm copy-mode runtime installation and verify regular files have nlink=1 before HMR/fault edits. `isolatedDshEnv` allowlists Host variables without real credentials/endpoints; browser launch removes ambient proxy variables. Native model baseURL points at a local stub before first key entry, without preseeded keys or disabled onboarding. UI cases require zero model requests; proxy chat allows only expected local chat/title POSTs. Fixture close checks unexpected requests. The [TLS fixture guide](fixtures/tls/README.md) describes test-only certificates, SANs, trust and browser pinning; keys/profiles/task/screenshots/evidence are excluded from npm. Real IPv4/IPv6 HTTP/HTTPS and Node forwarding must work or fail, never silently skip.

Native onboarding checks the preview acknowledgement and credential write responses on provider targets before using the next screen. Failure diagnostics record the endpoint, HTTP status and visible steps. The proxy case separately identifies the real chat and title requests and checks the generated title after the local model responds.

`integration/account-login.test.ts` uses the locked real `@deepseek-ai/dsh-deepseek-account@0.4.0-alpha.1` provider and local Platform endpoints for PKCE/redirect equality, state/URL/session ownership, one-time callback, cancellation/expiry/retry. Browser account cases exercise the actual provider installed per exact host. Observers choose the old platform package or merged account package explicitly, and read native effectiveConfig with config fallback only where that accessor is absent. Old hosts retain their actual SDK chain.

All twelve complete targets require manual-sign-in and settings coverage: instruction-first flow, failed loopback navigation then paste/confirm, blocked popups, initial/late preference reads, failed or unavailable mirrors, accepted settings and in-flight attempts. Eight-language visits, responsive light/dark UI, security overview/dialogs, keyboard/focus, TOTP/backup-code copying and sign-out/revocation persistence are checked; screenshots mask secrets. Native language catalogs are unchanged. The old locale cache stays ignored/retained, and published `0.2.0` technical-refusal fixtures retain their historical Chinese CLI contract.

Two mandatory `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5` account cases each prepare a private native runtime. They retain original entry/children/inject/options/disposer ownership, watch real client and native component source HMR, exercise true/false, unload/reinstall, third-party later writes, inactive-wrapper delegation, pending describe and active authorization cancellation. Local notification list/content/events cover language and lifecycle changes with no external/model requests or page errors. Cross-product notification localization mapping remains unverified. The private observation points and evidence limits are in `DSH-ACCOUNT-SLOT-001` in the [inventory](../docs/legacy-compatibility.md).

`live-config.spec.ts` observes actual Loader references/fibers, auth/store/lock/listener and SSE/WebSocket continuity through true→false→true→false and restart. `account-login.spec.ts` performs ordinary sessionHours configuration HMR, queued independent Settings writes and genuine nesting rejection. Native source-HMR fault tests retain the original instance on import failure, then throw after replacement initialization to check cleanup/rollback, lock nonces, mux closure and restored Settings save. Canonical file URLs/explicit watch roots and passive public logs do not replace native HMR services.

`startup-compatibility.spec.ts` damages only installed plugin copies on the twelve complete targets: incompatible engines must cause Loader skip without import; an incompatible plugin admission range must refuse after import. Native webserver stays independently disabled, processes exit naturally nonzero, and TCP/HTTP/readiness/WebSocket probes all refuse. Host package identity, dependency graphs and candidate bytes are unchanged. Eleven adjacent round trips check the password session and Settings. `0.2.2-rc.5` and `0.3.0-rc.1` reload both ways and test delegation across the Connection boundary. Token pairs use the native prompt to the previous host; provider pairs use it in both directions. `0.2.1-rc.5` has no previous-host or LiveShare case. See [cross-version verification](../docs/development.md#cross-version-verification) for the exact pairs.

On `0.4.0-alpha.1`, `tests/browser/startup-compatibility.spec.ts` has separate cases for malformed native `.credentials.yaml`, unsupported format version, broad permissions and path activation failure. The real Loader identifies the required credentials service, protected calls are refused during startup and the listener is absent after exit. Recovery restores the native file and verifies the existing plugin session and a fresh login. The plugin Loader refusal and `auth-state.json` corruption cases remain covered.

The three-namespace switch form runs on `0.2.1-rc.5` and `0.2.2-rc.1`. Independent billing runs on `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1`. Automatic provider selection, clearing the Search override and restart run on `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1`. Cases cover failed saves, credential replacement and removal, persistence and anonymous or revoked refusal. All twelve hosts exercise global, session and sidebar More menus and native model controls using local stand-ins. Model, Search, Fetch and external request counters stay at zero.

On `0.2.2-rc.1`, `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1`, complete browser verification covers native viewer/index/carrier, assets, fallback ETags, and HTTPS/proxy mux expiry and revocation. Native Gateway and ws own transport. These exact versions use the shield lifecycle checks in Settings. `0.2.1-rc.5` uses the host default icon. Viewer clients remain free of administrator effects.

The candidate uses `remote-delegation.spec.ts` for login paths on complete targets. The original prototype evidence belongs to the published release records.

On `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1`, `account-login.spec.ts` checks native public launcher permissions, saved preference, HMR, local PKCE and manual callback, and native notification display and dismissal. Native QR and pairing, Hub registration, targeted sign-out and session revocation are exercised by `remote-delegation.spec.ts` with the installed candidate.

QR and pairing each register a separate TAP case on the six candidate provider hosts. The cases initialize separate profiles and browsers. Packed verification rejects an omitted case.

`rc-navigation.spec.ts` checks the native directory picker over remote Web, desktop loopback and a TLS proxy on `0.3.0-rc.4`, `0.3.0-rc.5` and `0.4.0-alpha.1`. It also checks registration after remote HMR. The separate `0.4.0-alpha.1` editor case verifies multi-folder persistence, the new Session's main folder and workspace permissions.

LiveShare is optional and disabled by default. The local business-Origin fixture exercises real Connection Fetch. It uses Start and Redeem on `0.2.2-rc.1`, `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5` and Start and Status on `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1`. Cases cover native admission, validated Origin, restoration after Start and Redeem on the Token path, and preservation of the Status header on the provider path. Browser runs check HTTP, HTTPS and forwarding, HMR and anonymous or revoked refusal.

The required `0.4.0-alpha.1` upload case sends files and images through the installed viewer carrier and native owner gateway to an isolated profile over a loopback Relay substitute. It checks ordered offsets, completion, session scope, cancellation, revocation and the owner-only raw endpoint. Production Relay, OAuth and viewer model traffic are outside the test scope.

Ordinary and full each require twelve complete CLI, browser and smoke targets for 36 keys. Installation-tier and historically retired hosts receive zero candidate per-version runs.

The plugin upgrade runner accepts `--from-archive`, `--archive` and `--sha256`. It starts each path with the official plugin `0.5.1` on DSH `0.3.0-rc.4` in a fresh profile, then installs the frozen `0.5.2` using the native `dsh plugin add` command on `0.3.0-rc.4`, `0.3.0-rc.5` or `0.4.0-alpha.1`. Use the documented CLI against the candidate producer and read its separate report under `.cache/plugin-upgrade/`.

Historical maintenance retirement acceptance belongs to the `0.3.6` release record.

Every producer records source/archive identity. Consumer evidence sidecars preserve the old report schemas and link raw JSON/TAP/logs to actual CLI, lock, SDK chain covering eight Core packages, Base and Account, plus Hub on provider hosts and private-copy receipts. The index requires primary, independent smoke, exact previous-host and both private-account runtimes where applicable; omitted receipts/references, hashes, reports, mixed producers and partial suites fail. Full required-name checks also reject missing real account/notification/Search/Origin/viewer/resource/mux/HMR/icon cases; explicit per-version empty-file exceptions never count as real cases. CI checks strict success of validate, cli-smoke and browser and uploads original evidence plus a producer index outside npm. Final release verification is one archive with no build/pack inside consumption.

Linux, Node.js `24.22.3` and Chromium, native loopback IPv4/IPv6 HTTP/HTTPS and existing Node forwarders define the test boundary. Other platforms/browsers/Node majors, real non-loopback IPv6 interfaces, Nginx/Traefik binaries, real external authorization, paid providers and cross-product notification localization are unverified. See [deployment](../docs/deployment.md) for backups, independent profiles and rollback with matching host/plugin/configuration/full data backup.
