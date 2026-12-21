import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Context } from '@deepseek-ai/cordis'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import type { HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import semver from 'semver'
import { RECOMMENDED_DSH_RELEASE } from '../../shared/dsh-support.js'
import { connectionAuthentication } from './connection-provider.js'
import { assertLegacyConnection } from './browser-auth.js'

const WEB_SERVER_PACKAGE = '@deepseek-ai/dsh-host-webserver'
const CONNECTION_PACKAGE = '@deepseek-ai/dsh-client-connection'
const DEVICE_HUB_PACKAGE = '@deepseek-ai/dsh-device-hub'
const TOKEN_DSH_RELEASES = new Set([
  '0.2.1-rc.1',
  '0.2.1-rc.2',
  '0.2.1-rc.3',
  '0.2.1-rc.4',
  '0.2.1-rc.5',
  '0.2.2-alpha.3',
  '0.2.2-rc.1',
  '0.2.2-rc.2',
  '0.2.2-rc.3',
  '0.2.2-rc.4',
  '0.2.2-rc.5',
])
// DSH's loader includes prereleases when evaluating this same peer range.
// Future versions are admitted by version; the API and identity checks below
// still fail closed if the host can no longer enforce the authentication gate.
export const SUPPORTED_DSH_RANGE = '>=0.2.1-alpha.3'

export function connectionProtocol(version?: string): 'token' | 'provider' | undefined {
  if (!version || !semver.satisfies(version, SUPPORTED_DSH_RANGE, { includePrerelease: true }))
    return undefined
  return TOKEN_DSH_RELEASES.has(version) ? 'token' : 'provider'
}

interface PackageManifest {
  name: string
  version: string
  dependencies?: Record<string, string>
}

function packageManifest(
  packageName: string,
  anchor: string,
): { path: string; manifest: PackageManifest } {
  const path = realpathSync(createRequire(anchor).resolve(`${packageName}/package.json`))
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as PackageManifest
  if (manifest.name !== packageName || !connectionProtocol(manifest.version)) {
    throw new Error(
      `auth-remote: unsupported ${packageName} version ${manifest.version}; minimum DSH 0.2.1-alpha.3. Upgrade to DSH ${RECOMMENDED_DSH_RELEASE}; last supported plugin for older DSH: 0.2.0. See README.md and docs/support-history.md.`,
    )
  }
  return { path, manifest }
}

function profilePackageVersion(packageName: string, label: string, anchor?: string): string {
  const own = packageManifest(packageName, import.meta.url)
  if (anchor !== undefined) {
    const host = packageManifest(packageName, anchor)
    if (own.path !== host.path) {
      throw new Error(
        `auth-remote: duplicate ${label} package copies: ${own.path} and ${host.path}`,
      )
    }
  }
  return own.manifest.version
}

/** Inspect the installed WebApp's Hub identity even when the service is unloaded. */
export function hasDeviceHubBundle(anchor: string | undefined, version: string): boolean {
  if (!anchor || connectionProtocol(version) !== 'provider') return false
  try {
    const web = packageManifest('@deepseek-ai/dsh-web-app', anchor)
    const declaredHub = web.manifest.dependencies?.[DEVICE_HUB_PACKAGE]
    return (
      web.manifest.version === version &&
      typeof declaredHub === 'string' &&
      semver.satisfies(version, declaredHub, { includePrerelease: true }) &&
      packageManifest(DEVICE_HUB_PACKAGE, web.path).manifest.version === version
    )
  } catch {
    return false
  }
}

/** Verify the loaded module and the profile's host resolve to one DSH copy. */
export function assertWebServerCompatibility(ctx: Context): string {
  const profile = ctx.get('profileContext') as { installAnchor?: string } | undefined
  const version = profilePackageVersion(WEB_SERVER_PACKAGE, 'WebServer', profile?.installAnchor)
  for (const method of [
    'register',
    'registerUpgrade',
    'registerFallback',
    'renderIndex',
  ] as const) {
    if (typeof WebServer.prototype[method] !== 'function') {
      throw new Error(`auth-remote: WebServer lacks ${method}`)
    }
  }
  if (
    connectionProtocol(version) === 'provider' &&
    typeof Reflect.get(WebServer.prototype, 'readResource') !== 'function'
  ) {
    throw new Error('auth-remote: WebServer lacks the resource admission contract')
  }
  return version
}

/** Check Connection after it appears; readiness must be withdrawn on its loss. */
export function assertConnectionCompatibility(
  connection: HostConnectionHandle,
  anchor?: string,
  webServerVersion?: string,
): string {
  const version = profilePackageVersion(CONNECTION_PACKAGE, 'Connection', anchor)
  if (webServerVersion !== undefined && version !== webServerVersion) {
    throw new Error(
      `auth-remote: Connection ${version} and WebServer ${webServerVersion} must have the same exact DSH version`,
    )
  }
  if (connectionProtocol(version) === 'provider') connectionAuthentication(connection)
  else assertLegacyConnection(connection)
  return version
}
