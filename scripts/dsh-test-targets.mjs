// Test data shared by the runner and copied profile fixtures. Production checks
// the actual packages and active services.
const token = {
  connection: 'token',
  account: 'private',
  deviceHub: false,
  directory: 'legacy',
  liveshare: 'redeem',
  sdk: { cordis: '4.1.0', schemastery: '3.19.0', loader: '1.1.0', include: '1.1.0' },
}

const provider = {
  connection: 'provider',
  account: 'public',
  deviceHub: true,
  directory: 'factory',
  liveshare: 'status',
  sdk: { cordis: '4.2.1', schemastery: '3.20.1', loader: '1.2.1', include: '1.2.1' },
}

const multiFolder = {
  ...provider,
  directory: 'factory-editor',
  credentialRecovery: true,
  relayUpload: true,
  sdk: { cordis: '4.3.0', schemastery: '3.21.0', loader: '1.3.0', include: '1.3.0' },
}

export const dshTestTargets = [
  {
    ...token,
    version: '0.2.1-rc.5',
    account: 'split',
    liveshare: null,
    sdk: { cordis: '4.0.5', schemastery: '3.18.5', loader: '1.0.6', include: '1.0.10' },
  },
  { ...token, version: '0.2.2-rc.1', account: 'split' },
  { ...token, version: '0.2.2-rc.2' },
  { ...token, version: '0.2.2-rc.3' },
  { ...token, version: '0.2.2-rc.4' },
  { ...token, version: '0.2.2-rc.5' },
  { ...provider, version: '0.3.0-rc.1' },
  { ...provider, version: '0.3.0-rc.2' },
  { ...provider, version: '0.3.0-rc.3' },
  { ...provider, version: '0.3.0-rc.4' },
  { ...provider, version: '0.3.0-rc.5' },
  { ...multiFolder, version: '0.4.0-rc.1' },
  { ...multiFolder, version: '0.4.0-rc.2' },
  {
    ...multiFolder,
    version: '0.4.1-alpha.1',
    separateNotifications: true,
    sdk: {
      cordis: '4.3.1-alpha.1',
      schemastery: '3.21.1-alpha.1',
      loader: '1.3.1-alpha.1',
      include: '1.3.1-alpha.1',
    },
  },
]

export const defaultDshTestVersion = '0.4.1-alpha.1'
export const workspaceDeploymentVersions = [
  '0.3.0-rc.4',
  '0.3.0-rc.5',
  '0.4.0-rc.1',
  '0.4.0-rc.2',
  '0.4.1-alpha.1',
]

export function dshTestTarget(version) {
  const target = dshTestTargets.find((entry) => entry.version === version)
  if (!target) throw new Error(`Unknown DSH test target: ${version}`)
  return target
}

export function dshTestAccountPackage(version) {
  return dshTestTarget(version).account === 'split'
    ? '@deepseek-ai/dsh-deepseek-account-platform'
    : '@deepseek-ai/dsh-deepseek-account'
}

export function expectedRuntimePackages(version) {
  const { sdk, deviceHub, separateNotifications } = dshTestTarget(version)
  return {
    '@deepseek-ai/dsh': version,
    '@deepseek-ai/dsh-web-app': version,
    '@deepseek-ai/dsh-base': version,
    '@deepseek-ai/dsh-host-webserver': version,
    '@deepseek-ai/dsh-client-connection': version,
    '@deepseek-ai/cordis': sdk.cordis,
    '@deepseek-ai/schemastery': sdk.schemastery,
    '@deepseek-ai/cordis-plugin-loader': sdk.loader,
    '@deepseek-ai/cordis-plugin-include': sdk.include,
    [dshTestAccountPackage(version)]: version,
    ...(separateNotifications
      ? { '@deepseek-ai/dsh-deepseek-account-notifications': version }
      : {}),
    ...(deviceHub ? { '@deepseek-ai/dsh-device-hub': version } : {}),
  }
}
