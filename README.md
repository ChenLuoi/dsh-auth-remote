# dsh-auth-remote

[简体中文](README.zh-CN.md)

Single-user remote sign-in for DeepSeek Harness (DSH), with password, TOTP, one-use backup codes, and revocable sessions. The plugin runs inside DSH and protects browser pages, APIs, streams, and WebSockets.

## Requirements

- Linux with `/proc` and Node.js 24. DSH `0.2.2-rc.5` requires Node.js `>=24.9.0`.
- DSH `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1`, `0.4.0-alpha.2`, `0.4.0-alpha.3`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1` require Node.js `^24.22.3 || >=26.13.1`. The release verification matrix uses `24.22.3`.
- A supported DSH release and a `web` profile. One account and its sessions belong to that profile.

## DSH compatibility

Plugin `0.5.3` adds `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1` to the complete verification matrix. It targets 14 exact DSH versions for full verification and retains installation compatibility with 12 more. DSH `0.4.0-rc.1` includes the changes in `0.4.0-alpha.1`, `0.4.0-alpha.2`, `0.4.0-alpha.3`, so these three Alpha versions retain their adapters in the installation tier.

Published `0.5.1` passed complete verification on ten exact DSH versions. The published `0.5.1` migration recommendation is `0.3.0-rc.4`. The `0.5.1`, `0.5.0` and `0.4.1` plugin archives have independent acceptance records; see the [`0.5.1` publication record](docs/support-history.md#publication-0.5.1). Installation compatibility starts at `0.2.1-rc.1`.

Published `0.5.2` passed complete verification on twelve exact hosts. Migration with that archive uses the verified upstream prerelease `0.4.0-alpha.1`. See the [release acceptance record](docs/support-history.md#publication-0.5.2).

| Exact DSH for `0.5.3`                                                                                                 | Support tier                                     | Maintenance plan                     |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------ |
| `0.2.1-rc.5`, `0.2.2-rc.1`, `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5`                                    | Complete verification, password and Token bridge | Retirement announcement pending      |
| `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`     | Complete verification, Connection provider       | Normal support targets               |
| `0.2.1-rc.1`, `0.2.1-rc.2`, `0.2.1-rc.3`, `0.2.1-rc.4`, `0.2.2-alpha.3`                                               | Installation compatibility, Token bridge         | Retirement announcement pending      |
| `0.2.3-alpha.2`, `0.2.3-alpha.3`, `0.2.3-alpha.4`, `0.3.0-alpha.1`, `0.4.0-alpha.1`, `0.4.0-alpha.2`, `0.4.0-alpha.3` | Installation compatibility, Connection provider  | Installation compatibility continues |

The installation tier retains technical admission and the required adapters with zero per-version verification. Technical admission requires `>=0.2.1-alpha.3`, including prereleases, and checks native package identity and APIs. The planned 14-calendar-day retirement window begins on formal announcement. See the [support policy](docs/support-policy.md) and [bidirectional history](docs/support-history.md) for earlier retirements and the upstream startup exception on `0.2.3-alpha.1`.

## Install

Use the upstream prerelease `0.4.1-alpha.1` for the recommended pairing with plugin `0.5.3`. Check that the release is available before installing from npm.

```sh
dsh --version
dsh plugin --profile web add dsh-auth-remote@0.5.3
dsh plugin --profile web list
```

For the published npm release, use a host listed in its publication record. Published `0.3.6` remains available for its eight declared hosts. For an offline installation, substitute the absolute path to the verified release archive. Published `0.3.5` remains available for its historical ten hosts, including the three retired Alphas. Use the same data directory and profile for installation, initialization, and the running service. These commands use DSH's default `~/.dsh` directory and the `web` profile. First rehearse upgrades in an independent profile, following the [backup and rollback procedure](docs/deployment.md#backup-recovery-and-changes).

To rehearse on DSH `0.4.1-alpha.1`, verify the `0.5.3` archive against its matching `SHA256SUMS`, then install it in a fresh `DSH_HOME`. Use the same home and DSH binary for the following commands.

```sh
export DSH_HOME="$(mktemp -d)"
/path/to/exact/dsh --version
/path/to/exact/dsh plugin --profile web add /absolute/path/to/dsh-auth-remote-0.5.3.tgz
```

## Initialize the account

Run this in a real terminal:

```sh
dsh plugin --profile web exec dsh-auth-remote init
```

Enter one username and a password of 12–256 Unicode characters. The password is not echoed or passed as a command-line argument. Account creation is available only through the CLI.

TOTP is optional by default (`requireTotp: false`); the first password sign-in offers setup or skipping it. Set `requireTotp: true` to require setup. Save the ten backup codes when shown: each works once, and the list cannot be retrieved later.

## Configure the web profile

The minimal local setup needs no profile patch:

```sh
dsh web --no-open --port 13090
```

Open the printed `http://127.0.0.1:13090/` address. Unauthenticated navigation redirects to sign-in. Without an explicit `publicUrl`, the plugin derives the root URL from the actual listener address, protocol, and bound port. `/auth-remote/ready` reports service readiness.

For public access, follow the [deployment guide](docs/deployment.md) and [profile example](examples/web-profile-auth-remote.patch.yml). Set top-level `publicUrl: https://dsh.example.com/`, `host`, and `port`. Keep `webserver` and `authentication-token` independently disabled in the profile patch, as shown in the example.

The listener supports concrete IPv4/IPv6 addresses, HTTP, and HTTPS with paired `tlsCert`/`tlsKey` settings. `publicUrl` must be an HTTP(S) root without credentials, child paths, query, or fragment. It admits one public origin plus literal loopback addresses; setting it does not configure routing or TLS. CLI listener and public-URL options override profile values. On the earlier bridge hosts, if a downstream route needs the original public Host, configure `preserveOriginPaths` as described in the deployment guide.

## Sign in and manage the account

Open the local root or your configured public URL. Inside DSH, open the sidebar account menu, then **Settings → Security & sign-in**. The page shows the plugin username, TOTP status, session expiry, and active session count. It can change the password, set up or rebind TOTP, disable TOTP when policy permits, and revoke sessions.

Password and second-factor changes revoke existing sessions. Password sessions default to 168 hours (`sessionHours`) and survive service restarts. Signing out the current session preserves other issued sessions. Signing out all sessions verifies the password and any bound second factor. TOTP setup displays backup codes once, so save and acknowledge them before signing in again.

Management commands are also available:

```sh
dsh plugin --profile web exec dsh-auth-remote status --json
dsh plugin --profile web exec dsh-auth-remote reset-password
dsh plugin --profile web exec dsh-auth-remote reset-totp
dsh plugin --profile web exec dsh-auth-remote revoke-sessions
```

Mutating commands require interactive confirmation. If a submitted command loses its response, check `status` before retrying.

Browser text supports English, Chinese, Japanese, Spanish, French, German, Russian, and Brazilian Portuguese. The embedded page follows DSH's language setting. The standalone login page uses the remembered DSH preference, then the browser language, then English; it has no language selector. CLI output is English.

Among the `0.5.3` verification targets, DSH `0.2.2-rc.1`, `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4`, `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1` show the native shield. DSH `0.2.1-rc.5` uses its default icon. The workspace directory chooser opens in the browser for all fourteen `0.5.3` verification targets.

## Authorize another browser

Plugin `0.5.3` provides this flow on DSH `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`. The password-signed-in owner (A) can copy the ordinary application address in **Settings → Remote Connection**. This page reuses the native Remote Connection panel and adds a session duration and any required second-factor check when issuing device access. The protected profile rejects native startup tokens, native session cookies and token-only `/connect` access.

1. To invite a device, A generates a QR code in **Settings → Remote Connection**. Keep one valid QR at a time. Cancel or replace it there. B opens the scanned invitation and enters the workspace directly. The QR expires after two minutes by default. Use a reachable non-loopback entry for QR invitations.
2. To request access, B chooses **Use a pairing code** in the upper-right corner of the sign-in card. The request starts automatically. A checks the displayed code and request source in **Settings → Remote Connection**, then approves or rejects the individual request. The request expires after five minutes by default. The pairing view supports requesting a fresh code, cancellation and recovery after an uncertain response.
3. For each QR or approval, A chooses 1, 3 or 7 days, with 3 as the default. A bound TOTP requires a current code or one unused backup code for each action. An unbound A can authorize directly once signed in under the profile's existing policy. Cancel and reject do not require an extra code.

B uses the workspace with a fixed session deadline from the first successful claim. `sessionHours`, A's remaining time, retries, reloads and restarts leave that deadline unchanged. Only an A session can issue devices. A signing out or expiring invalidates its pending grants and leaves issued B sessions active until their own expiry. B signing out ends that session. Global session revocation clears both kinds of session and pending grants, and expired or revoked sessions lose their active SSE and WebSocket connections.

### Manage registered devices

On those four exact hosts, the native Device Hub associates new password, QR and pairing sessions with the browser's recognized device. In **Settings → Remote Connection → Devices**, a registered password session can sign out a listed device after native confirmation and any required second factor. The operation revokes that device's sessions and closes active connections. A delegated session can see its own device and sign out its current session.

When plugin `0.5.1` first opens a v1 or v2 profile, it keeps a private copy of the original state and migrates to v3. Existing sessions keep their expiry and remain in the active session count. Sign in again to register your current browser for per-device sign-out. To clear any remaining unregistered sessions, use **Sign out all sessions** under **Security & sign-in**. Follow the [backup and rollback procedure](docs/deployment.md#backup-recovery-and-changes) before upgrading.

## Sign in to an official DeepSeek account

The adapter preserves the native account entry and notification children on `0.2.2-rc.2`, `0.2.2-rc.3`, `0.2.2-rc.4` and `0.2.2-rc.5`. On `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`, manual sign-in delivers the callback to the native provider using its original PKCE and state. Native notifications stay under the host's public registration. Tests exercise authorization and notifications with local stand-ins. Cross-product notification localization remains outside their coverage.

Remote DeepSeek account sign-in is enabled by default (`manualAccountLogin: true`):

1. Choose **Sign in** in the account menu, then **Open sign-in page** in the instruction dialog.
2. Complete official sign-in in the new tab. The resulting loopback address may show a connection error or 404; its page does not need to load.
3. Copy the entire callback URL, including `code` and `state`, into **Full callback address** in the original DSH tab, then choose **Confirm sign-in**.

Keep the original DSH tab open. If a popup is blocked, use the dialog's authorization link. No local listener, SSH tunnel, or browser extension is needed. The plugin delivers the callback inside DSH and never requests the pasted URL. Authorization expires after ten minutes and is cancelled when its dialog is dismissed or the initiating session is revoked; expired or failed attempts must be restarted.

Before authorization, **Use API key** opens DSH's native credential editor; the same option is available from the account menu. During authorization, the secondary button cancels the attempt.

The switch in **Settings → Security & sign-in → Sign-in preferences** controls new manual authorizations and persists in the profile. Turning it off restores native sign-in entries while preserving active attempts and existing official-account credentials. Native sign-in still requires a callback route reachable by your browser.

On DSH `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`, the native `accountSignIn.open()` entry follows the same saved preference while the caller has `account/watch` permission.

## Put a proxy in front

Use the [reverse proxy guide](docs/reverse-proxy.md) with the [Nginx](examples/nginx.conf) or [Traefik](examples/traefik-dsh.yml) example. Preserve the browser's Host and Origin, WebSocket upgrades, and streaming responses. TLS can terminate at the proxy; set its exact HTTPS root as `publicUrl`. Keep the DSH listener private and do not cache authentication responses.

Native callers that ask the WebServer for its origin, such as MCP OAuth client registration, receive the configured `publicUrl` origin instead of the private listener address. A top-level callback navigation to `/mcp/oauth/callback/<64 lowercase hex characters>` on the registered public origin is admitted with `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document`, and `Sec-Fetch-Site: same-site` or `cross-site`, but still requires a valid DSH session. Installed Android app launches can also arrive as `same-site` or `cross-site` document navigations; the registered-origin `/` and `/auth-remote/login` paths accept that case. Other same-site or cross-site GET navigations remain rejected.

Acceptance targets Linux, Node.js 24, Chromium, native IPv4/IPv6 HTTP/HTTPS and the existing Node forwarding topologies. Other platforms/browsers, a real non-loopback IPv6 interface, Nginx/Traefik binaries and real external authorization are not established by these tests. See the deployment and development guides for the precise boundaries; local verification is separate from GitHub Actions and publication.

## Documentation

See [deployment](docs/deployment.md) for configuration, profile backups, and operational details, or [development](docs/development.md) to build and test from source. Changes are in the [changelog](CHANGELOG.md). Contributions follow the [contribution guide](CONTRIBUTING.md) and [release guide](docs/releasing.md). Licensed under [MIT](LICENSE).
