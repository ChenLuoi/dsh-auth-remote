# Deployment

[简体中文](deployment.zh-CN.md)

Migration with the published archive uses DSH `0.4.0-alpha.1` with the published plugin `0.5.2`. See the [verified release](support-history.md#publication-0.5.2) and rehearse upgrades with an isolated profile. See [README](../README.md#dsh-compatibility) for exact targets and the [support policy](support-policy.md) for maintenance.

For local `0.5.3` rehearsals, install the verified candidate tgz by absolute path on `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`. Use a separate DSH home for each run. Keep a private backup of the entire previous home and the matching plugin and DSH archives for rollback.

Production acceptance is bounded to Linux with `/proc`, Node.js 24 and Playwright Chromium. DSH `0.2.2-rc.2` and `0.2.2-rc.5` require Node `>=24.9.0`; the plugin engine stays `>=24`. The DSH recommendation refers to the exact upstream prerelease. Native IPv4/IPv6 HTTP/HTTPS and the existing Node forwarding topologies are covered by the prescribed local tests. A real non-loopback IPv6 interface, other platforms/browsers, real Nginx/Traefik, official-account authorization and production Relay/OAuth are unverified; local protocol stand-ins do not establish real-service behavior.

For an upgrade rehearsal, use the verified archive and an isolated profile on the selected exact host. DSH `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1`, `0.4.0-alpha.2`, `0.4.0-alpha.3`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1` require `^24.22.3 || >=26.13.1`. The release verification matrix uses Node `24.22.3`. See the [local verification procedure](releasing.md#local-candidate-verification).

Upstream DSH `0.2.2-rc.5` defaults web Search to Automatic. Official DeepSeek and account model routes prefer DeepSeek server-side search. Other routes prefer DeepSeek Search API. Fetch defaults to direct `http`. For gateways serving Messages search, set the URL with the API prefix in `web-search-deepseek.baseURL`. The provider uses `DEEPSEEK_SEARCH_BASE_URL` when the setting is absent. The provider appends `/messages`. Configure the model endpoint independently. The upstream `dsh-v0.2.2-rc.5` migration guide `docs/upgrade-guide/v0.2.2-rc.4/web-search-deepseek-model-default/guide.md` and its exact release package describe these settings. Plugin acceptance exercises the UI, persistence and credentials with zero external search, inference or billing requests.

## Minimal installation

After the independent-profile rehearsal and backup below, use the same intended `web` profile for installation and the running service. Use the following commands to install plugin `0.5.2`. For an offline installation, substitute the absolute path to your verified `0.5.2` archive.

```sh
dsh --version
dsh plugin --profile web add dsh-auth-remote@0.5.2
dsh plugin --profile web list
dsh web --no-open --port 13090
```

Verify the selected DSH version and plugin list. No profile patch is needed for this local IPv4 HTTP loopback check. Before exposing a remote entry, apply the complete configuration below, including the independent native-listener disable. In another terminal, require `/auth-remote/ready` to return `"plugin":"dsh-auth-remote"`, `"protocolVersion":1`, and `"ready":true`, then initialize the account:

```sh
curl -fsS http://127.0.0.1:13090/auth-remote/ready
dsh plugin --profile web exec dsh-auth-remote init
```

Open the printed root `http://127.0.0.1:13090/`. Anonymous navigation redirects to sign-in; anonymous business APIs are denied. The bundle suppresses native token URLs and automatic browser opening. Keep development and test homes separate from this account profile.

For the `0.5.2` rehearsal on `0.4.0-alpha.1`, install the verified release archive in an isolated DSH_HOME. Run the readiness and initialization commands above with the same DSH_HOME and host.

```sh
export DSH_HOME="$(mktemp -d)"
dsh --version
dsh plugin --profile web add /absolute/path/to/dsh-auth-remote-0.5.2.tgz
dsh web --no-open --port 13090
```

## Complete public-entry configuration

For an HTTPS proxy entry, merge the following rows into `~/.dsh/profiles/web/cordis.patch.yml`, keeping unrelated model and plugin rows. The reusable [profile example](../examples/web-profile-auth-remote.patch.yml) has the same configuration:

```yaml
- id: webserver
  disabled: true

- id: authentication-token
  disabled: true

- id: auth-remote
  config:
    publicUrl: https://dsh.example.com/
    host: 127.0.0.1
    port: 13090
    requireTotp: false
    manualAccountLogin: true
    sessionHours: 168
    preserveOriginPaths: []
```

Replace the public hostname consistently in the profile and proxy. This example keeps a private HTTP listener behind external TLS. `publicUrl` selects the browser entry; it does not configure a proxy, certificate or listener protocol. The independent `webserver` disable in the profile is required when a remote entry relies on this plugin. Loader can skip an incompatible auth bundle and continue composing the profile; the bundle’s own disable then disappears. Keeping the profile-level row prevents native-listener fallback on that path. A plugin that is not loaded cannot enforce this prerequisite itself. When uninstalling the plugin and restoring native startup and login, remove the independent `webserver` disable and the `authentication-token` disable if present.

On DSH `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1`, `0.4.0-alpha.2`, `0.4.0-alpha.3`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`, the independent `authentication-token` row disables the separate native provider. The protected profile accepts plugin sessions for HTTP and WebSocket and retains local Unix socket management. Native token links, native session cookies and token-only `/connect` access are denied. The eleven exact Token exceptions use the authenticated bridge. Other technically admitted hosts require a working Connection provider. Keep `webserver` and `authentication-token` independently disabled in a protected remote profile.

DSH replaces the entire plugin `config` when a later patch row supplies one. Preserve the full intended authentication configuration in that row. If a home-level patch also defines `auth-remote`, inspect the final composition with `dsh --profile web --dump-config` before opening access.

## Configuration priority and path bases

All plugin fields below belong directly in `auth-remote.config`; there are no aliases or nested TLS objects.

| Field                 | Effective value                                                                                                                                                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `publicUrl`           | CLI `--public-url` replaces the file URL, then migrated legacy single item, then actual listener root. HTTP(S) roots only, optional final slash, no credentials/path/query/fragment.                                                                    |
| `host`                | CLI, file, then `127.0.0.1`. Concrete IPv4/IPv6, including mapped forms; reject DNS names and wildcard binds.                                                                                                                                           |
| `port`                | CLI `--port`, then file, then `3080`, independently of host. `0` derives the entry only after the actual nonzero port is bound.                                                                                                                         |
| `tlsCert`, `tlsKey`   | Supply both file fields or both CLI `--tls-cert`/`--tls-key`; CLI replaces the entire pair, without mixed sources or reading unused file paths. Omit for HTTP.                                                                                          |
| `requireTotp`         | Defaults to `false`. An unbound account may skip setup; an already bound account still needs its second factor. Set `true` to require TOTP enrollment before access. Explicit true/false settings, existing bindings and backup codes survive upgrades. |
| `manualAccountLogin`  | Defaults true. Native Settings writes the profile override; accepted saves immediately affect new authorizations and survive restart without restarting authentication. False preserves admitted attempts and official credentials.                     |
| `sessionHours`        | Password sessions default to 168 hours. Reducing it tightens existing password sessions. Issued delegated sessions retain their 1, 3 or 7 day deadline.                                                                                                 |
| `preserveOriginPaths` | Optional canonical segment-prefix paths, default `[]`. On bridge hosts, matching routes keep the validated public Host and existing Origin. The exact newer Connection provider preserves these headers directly.                                       |

**Pay particular attention to TLS paths:** relative file values resolve from the selected profile directory, where its `cordis.patch.yml` lives. Relative CLI paths resolve from the process's launch working directory. Neither uses the bundle or another overlay's directory. Absolute paths stay absolute.

`dsh web --no-open --host ::1 --port 0 --public-url https://dsh.example.com/` overrides file host, port and URL independently. The listener uses an actual free port while the explicit public root stays fixed; configure the proxy for that port. Omit host when overriding only port.

For example, file `tlsCert: ./tls/dsh.crt` means `~/.dsh/profiles/web/tls/dsh.crt` even if you launch from a different directory. The following command uses `./launch-workdir/tls/dsh.crt` and the matching key instead:

```sh
cd ./launch-workdir
dsh web --no-open --tls-cert ./tls/dsh.crt --tls-key ./tls/dsh.key
```

Supplying only one CLI flag fails even if the file contains the other half. Missing, unreadable, empty, malformed or mismatched certificate/key material fails startup without an HTTP fallback, and releases listener/admin/storage resources. Choose a certificate valid for the browser hostname; the plugin delegates TLS to the official listener.

The final public Web URL appears in model runtime context and `DSH_WEB_URL`, without a native authentication token.

## Native HTTPS and IPv6

Use this complete auth row for IPv6 loopback HTTPS with your own certificate/key:

```yaml
- id: auth-remote
  config:
    host: ::1
    port: 8443
    tlsCert: ./tls/dsh.crt
    tlsKey: ./tls/dsh.key
    requireTotp: false
    manualAccountLogin: true
    sessionHours: 168
    preserveOriginPaths: []
```

Start with `dsh web --no-open`; the derived root is `https://[::1]:8443/`. IPv6 URL authorities need brackets. HTTP IPv6 is also available with `dsh web --no-open --host ::1 --port 13090` and no TLS fields. Concrete non-loopback documentation addresses such as `192.0.2.10` or `2001:db8::10` must be replaced with addresses actually assigned to your host; binding does not limit client source IPs. Apply source restrictions through your network policy.

Do not use `0.0.0.0`, `::`, or mapped IPv4 wildcard binds. A scope/zone selects an interface for a bind and cannot appear in a portable public URL. Redundant loopback scope is normalized; a non-loopback scoped bind requires an explicit portable `publicUrl` such as `https://dsh.example.com/`.

## Migrate old allowedOrigins

The old field remains a plugin migration contract, independently of DSH version support. Each activation warns once and converts in memory, without rewriting the profile or account state.

| Old input                                                                                        | Upgrade behavior                                                               |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Field absent                                                                                     | Derive one root from the actual listener unless `publicUrl` is supplied.       |
| `allowedOrigins: []`                                                                             | Warn and derive the actual listener root.                                      |
| One root URL                                                                                     | Warn and use that root as `publicUrl`.                                         |
| Two or more items, even duplicates                                                               | Fail; manually choose one public entry and replace the array with `publicUrl`. |
| Any explicit `allowedOrigins` plus file or CLI `publicUrl`, even an empty array or identical URL | Fail; remove the legacy field before using the new one.                        |

Back up the old patch before upgrading. Replace a single item with `publicUrl: https://dsh.example.com/`; remove an empty array to keep derived behavior. An installation with several public origins needs a deliberate choice of one canonical entry. Route alternate browser hostnames to that entry before they reach the protected upstream. A rollback must restore configuration compatible with the selected plugin version.

## Source and bridge contract

Admission is the one effective public origin plus literal loopback authorities. The URL's root path has no deployment prefix. Requests need one valid Host; mutations and WebSocket upgrades require a matching Origin, and business requests with cross-site or mismatched Fetch Metadata are rejected. The WebServer origin returned to native callers such as MCP OAuth client registration is the `publicUrl` origin, not the private listener. In addition to the native loopback account callback, registered-origin GET document navigations to `/mcp/oauth/callback/<64 lowercase hex characters>`, `/`, and `/auth-remote/login` with `Sec-Fetch-Mode: navigate` and `Sec-Fetch-Dest: document` are admitted with `Sec-Fetch-Site: same-site` or `cross-site`; the root and sign-in paths cover installed Android app launches, the normal DSH session gate still applies, and other GET navigations retain the same-origin or none rule. An old public origin is no longer registered after replacement. `Forwarded` and `X-Forwarded-*` never decide admission or Cookie Secure. CLI `--trusted-host` configures native Connection only and does not enlarge this outer policy.

Anonymous GET/HEAD requests to exactly `/manifest.webmanifest`, `/favicon.svg`, and `/favicon-dark.svg` pass through to DSH's static server without a session. These PWA metadata and icons retain the same Host, Origin, Fetch Metadata, and readiness checks; HEAD on these paths accepts an absent Origin just like GET. The sign-in page links the manifest and allows it in CSP, so browsers can read application metadata before sign-in. Business pages, APIs, other assets, other methods, and WebSocket upgrades remain protected. Browser installation also depends on the upstream manifest and the browser's own requirements.

Plugin cookies follow the validated external origin and are host-only, HttpOnly and SameSite; HTTPS sets Secure. Native bridge credentials stay server-side and follow the native listener protocol, including HTTPS cookie audience/Secure when a public HTTP proxy fronts native HTTPS. Ports do not isolate browser cookies.

Standard `/api` routes work with `preserveOriginPaths: []`. On the earlier bridge hosts, the plugin declares its finalized native bridge authority in Connection's `trustedHosts`, using the actual bound port (including `--port 0`), so downstream plugins that read this list can recognize the bridge without an extra trusted-host flag. Explicit CLI trusted hosts are merged and deduplicated; they do not expand the outer public-origin policy. Add a prefix only when a downstream route needs the original public Host. The plugin forwards an Origin only when the request supplied one, and preflights and declares the selected public authority for preserved paths. No separate Connection row is needed. Ordinary routes use the normalized native bind authority and require a full session. Revocation, Connection loss or storage failure closes active uploads, streams and upgrades and withdraws business admission. Readiness does not mean the account is initialized.

The bridge and its server-side credentials apply to the exact Token exceptions. On `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1`, `0.4.0-alpha.2`, `0.4.0-alpha.3`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1` the plugin supplies a session-bound native Connection peer and forwards the validated public Host and any supplied Origin to the native route. Session expiry closes that session’s connections. Use the reachable non-loopback entry for QR invitations and copy the ordinary application address for pairing requests. See [device authorization](../README.md#authorize-another-browser).

## Start and verify the public entry

1. Verify Linux with `/proc`, the selected DSH version's Node requirement, and the intended profile and package. Candidate verification uses Node `24.22.3` with default DSH `0.4.0-alpha.1`. Keep test and development data separate.
2. Merge one complete profile configuration and configure a private reachable proxy upstream if needed; see the [proxy guide](reverse-proxy.md).
3. Start DSH. For the HTTP upstream example, inspect `curl -fsS -H 'Host: dsh.example.com' http://127.0.0.1:13090/auth-remote/ready` and require the expected plugin/protocol and `ready: true`.
4. Confirm anonymous HTML redirect and API denial, then initialize locally, sign in, bind TOTP and save backup codes. Exercise official settings, workspace, preview, uploads, SSE/WebSocket and revocation through the selected entry.

Startup prints the actual protocol/address/port and one distinct public root, deduplicating identical URLs. It prints no token or login path. Keep access private until readiness and anonymous denial checks pass; failed plugin, TLS, state or Connection initialization must leave business unavailable.

### Native credentials and product analytics

DSH `0.4.0-alpha.1` requires its native `credentials` service to activate. A Loader diagnostic naming `credentials` or `.credentials.yaml` concerns the DSH home file. The plugin's `auth-state.json` is a separate profile file. Stop DSH, inspect permissions and restore the matching known-good `.credentials.yaml` with mode `0600`, then verify readiness and sign-in. Follow the plugin-state recovery procedure below for an `auth-state.json` diagnostic.

On upstream `0.4.0-alpha.1`, set `DSH_TELEMETRY_DISABLED=1` in the DSH service environment before startup to disable native Web product analytics and Session feedback telemetry. Set `DSH_TELEMETRY_MODE=FEEDBACK_ONLY` to keep explicit feedback and disable product analytics, or `DSH_TELEMETRY_MODE=DISABLED` to disable both. This is DSH launch configuration. See `packages/client/product-analytics/README.md` in upstream tag `dsh-v0.4.0-alpha.1`.

## Backup, recovery and changes

Before upgrading, record the exact old DSH version, plugin archive and digest, profile configuration and package/lock files. Stop the old process, confirm that it released the profile lock, and back up the complete `DSH_HOME` with private permissions. Include the target profile, authentication state, DSH configuration, databases, storage files and Session logs. Keep the original backup intact. Copy it into an independent private `DSH_HOME` to rehearse the selected exact host and matching verified plugin archive; do not reuse a production profile for verification.

Only then change the stopped production installation. Keep its public entry private and retain the independent disables until readiness, anonymous rejection, login and session revocation checks pass. Version `0.4.0` migrates schema v1 to v2 on activation, after preserving the private v1 file as `auth-state.v1.json`. It keeps the account, password hash, TOTP secret and replay protection, backup-code state and configuration. Verified current password sessions keep their original expiry and security version. Expired, revoked or unverifiable sessions require a fresh login. Restore the complete pre-upgrade backup for rollback.

The current v3 plugin state format, introduced in `0.5.1`, migrates v1 and v2 directly to v3 on the first Web start or offline CLI open. It keeps the exact original bytes in `auth-state.v1.json` or `auth-state.v2.json` under the profile lock. A conflicting backup aborts the upgrade. Existing sessions keep their original source and expiry and remain unregistered for device management. Restore the matching DSH, plugin, profile configuration and private data together before starting an older plugin. Unregistered sessions count as active until expiry or revocation. Sign in again to register the current browser on a host with the native Device Hub. Use global sign-out to revoke unregistered sessions. For per-device sign-out and its second-factor step, see [Manage registered devices](../README.md#manage-registered-devices).

For `0.2.1-alpha.3`, `0.2.1-alpha.4` or `0.2.1-alpha.5`, retain the available last-supporting `0.3.5` archive and its checksum before migration. `0.3.6` withdraws maintenance after the original 2026-10-28/14-day/2026-11-11 window; `retiredOn: 2026-11-13` is a preparation date, not the registry timestamp. The technical floor stays `>=0.2.1-alpha.3`; a warning is not an assurance that an old host is compatible. Use the published pair above for production migration. Rehearse the published pair in an independent profile using the verified archive and a complete backup.

For rollback, stop the new process and verify that it released the profile lock. Restore the exact previous DSH and plugin archive, matching configuration and complete pre-upgrade data snapshot together. The restored snapshot also restores the credentials and revocation records it held at that time.

On DSH `0.4.0-alpha.1`, workspace and schedule storage move to v3. Earlier DSH releases refuse the converted storage and Session logs with `environment/change`. Before the first Alpha start, preserve `storages/workspace.json` and `storages/schedule.json` or the corresponding SQLite database, plus the Session logs, in the complete backup. The supported rollback procedure restores that backup. The upgrade guides `docs/upgrade-guide/v0.4.0-alpha.1/workspace-environment/guide.md` and `docs/upgrade-guide/v0.4.0-alpha.1/workspace-identity-by-id/guide.md` are in upstream tag `dsh-v0.4.0-alpha.1`.

When upgrading from a plugin earlier than `0.3.2`, account for the behavior changes introduced in `0.3.2` and retained in `0.4.0`: CLI text is fixed English, so remove `--lang` from scripts; JSON fields are unchanged. The standalone login page has no language selector and uses `dsh-auth-remote-lang` memory, then `navigator.language`, then English. Old `dsh-auth-remote.locale` is ignored, retained and not migrated. Entering DSH remembers only native accepted preferences; signing out keeps them. The plugin's eight languages do not expand DSH's native language catalog.

Stop DSH and verify it released the profile lock before copying `~/.dsh/profiles/web/auth-remote/auth-state.json`. Keep the copy in a private directory (0700) with file mode 0600. It contains password hashes, the TOTP secret, backup-code hashes and sessions. Do not copy an in-progress temporary file, overwrite live locked state or commit it. Back up the corresponding profile patch and package/lock files.

For recovery, stop DSH, check schema/package compatibility, restore with private ownership/mode, then check readiness and CLI `status --json`. Local `reset-password`, `reset-totp` and `revoke-sessions` revoke sessions. A lost management response has an uncertain outcome; inspect status before another mutation.

To change the external entry, replace the one `publicUrl`, update the proxy and restart DSH. Verify the new entry and rejection of the former non-loopback entry, including cookies, redirects, uploads and long connections. Do not temporarily configure both origins in this plugin.

Official DeepSeek authorization uses the [README manual callback dialog](../README.md#sign-in-to-an-official-deepseek-account). No callback listener or open loopback port is needed on the browser computer. `/auth-remote/account/*` retains the session/origin gate and same-origin JSON POSTs; direct HTTP access to native `/oauth/callback` cannot complete this handoff. No proxy exception, broader paths or cross-site allowance is required.

On `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1`, `0.4.0-alpha.2`, `0.4.0-alpha.3`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`, the plugin delivers the pasted callback to the original host provider with its native PKCE and state. The ordinary native callback requires a plugin session. The public `accountSignIn.open()` service follows accepted `manualAccountLogin` while its native permission is active. Native sign-in uses the upstream provider’s Host and state checks on the top-level loopback callback.
