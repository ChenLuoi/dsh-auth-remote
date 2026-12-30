/** Maintenance records never replace package identity, API or security checks. */
export interface LegacyDshRecord {
  state: 'legacy'
  version: string
  legacySince: string
  windowDays: number
  eligibleRetirement: string
  migrationTarget: string
}

export interface RetiredDshRecord {
  state: 'retired'
  version: string
  retiredOn: string
  effectivePlugin: string
  lastSupportedPlugin: string
  migrationTarget: string
  legacySince?: string
  windowDays?: number
  eligibleRetirement?: string
}

export type DshLifecycleRecord = LegacyDshRecord | RetiredDshRecord
export interface DshRetirementPlan {
  readonly versions: readonly string[]
  readonly migrationTarget: string
  readonly windowDays: number
  readonly announcement?: { readonly date: string; readonly reference: string }
}

type PlannedRetirement =
  | Pick<DshRetirementPlan, 'migrationTarget' | 'windowDays'>
  | (Pick<DshRetirementPlan, 'migrationTarget' | 'windowDays'> & {
      legacySince: string
      eligibleRetirement: string
    })

export type DshSupport =
  | { state: 'supported' | 'install-compatible'; version: string; retirement?: PlannedRetirement }
  | { state: 'unverified'; version: string }
  | { state: 'legacy'; version: string; record: LegacyDshRecord }
  | { state: 'retired'; version: string; record: RetiredDshRecord }

export const LEGACY_DSH_RELEASES: readonly LegacyDshRecord[] = []
export const RECOMMENDED_DSH_RELEASE = '0.4.1-alpha.1'
export const INSTALL_COMPATIBLE_DSH_RELEASES = [
  '0.2.1-rc.1',
  '0.2.1-rc.2',
  '0.2.1-rc.3',
  '0.2.1-rc.4',
  '0.2.2-alpha.3',
  '0.2.3-alpha.2',
  '0.2.3-alpha.3',
  '0.2.3-alpha.4',
  '0.3.0-alpha.1',
  '0.4.0-alpha.1',
  '0.4.0-alpha.2',
  '0.4.0-alpha.3',
] as const
const installCompatible: ReadonlySet<string> = new Set(INSTALL_COMPATIBLE_DSH_RELEASES)
export const DSH_RETIREMENT_PLAN: DshRetirementPlan = {
  versions: [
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
  ],
  migrationTarget: RECOMMENDED_DSH_RELEASE,
  windowDays: 14,
}

// Preparation date, not the registry publication time or an admission input.
export const RETIRED_DSH_RELEASES: readonly RetiredDshRecord[] = [
  ...['0.1.7-rc.1', '0.1.7-rc.2', '0.2.0-rc.1', '0.2.0-rc.2', '0.2.1-alpha.1', '0.2.1-alpha.2'].map(
    (version): RetiredDshRecord => ({
      state: 'retired',
      version,
      retiredOn: '2026-10-28',
      effectivePlugin: '0.3.1',
      lastSupportedPlugin: '0.2.0',
      migrationTarget: '0.2.2-rc.5',
    }),
  ),
  {
    state: 'retired',
    version: '0.2.2-alpha.2',
    retiredOn: '2026-11-05',
    effectivePlugin: '0.3.4',
    lastSupportedPlugin: '0.3.3',
    migrationTarget: '0.2.2-rc.5',
  },
  ...['0.2.1-alpha.3', '0.2.1-alpha.4', '0.2.1-alpha.5'].map((version): RetiredDshRecord => ({
    state: 'retired',
    version,
    legacySince: '2026-10-28',
    windowDays: 14,
    eligibleRetirement: '2026-11-11',
    retiredOn: '2026-11-13',
    effectivePlugin: '0.3.6',
    lastSupportedPlugin: '0.3.5',
    migrationTarget: '0.2.2-rc.5',
  })),
]
const lifecycle: readonly DshLifecycleRecord[] = [...LEGACY_DSH_RELEASES, ...RETIRED_DSH_RELEASES]

function plannedRetirement(
  version: string,
  plan: DshRetirementPlan,
): PlannedRetirement | undefined {
  if (!plan.versions.includes(version)) return
  const { migrationTarget, windowDays, announcement } = plan
  if (!announcement) return { migrationTarget, windowDays }
  // UTC arithmetic on the announcement's calendar date is independent of the host timezone.
  const date = new Date(`${announcement.date}T00:00:00Z`)
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== announcement.date ||
    !announcement.reference.trim()
  )
    throw new Error('auth-remote: invalid DSH retirement announcement')
  date.setUTCDate(date.getUTCDate() + windowDays)
  return {
    migrationTarget,
    windowDays,
    legacySince: announcement.date,
    eligibleRetirement: date.toISOString().slice(0, 10),
  }
}

/** Exact declarations take precedence. Calendar time is deliberately not an input. */
export function classifyDshSupport(
  version: string,
  declared: ReadonlySet<string>,
  records: readonly DshLifecycleRecord[] = lifecycle,
  plan: DshRetirementPlan = DSH_RETIREMENT_PLAN,
): DshSupport {
  if (declared.has(version)) {
    const record = records.find(
      (item): item is LegacyDshRecord => item.version === version && item.state === 'legacy',
    )
    if (record) return { state: 'legacy', version, record }
    const retirement = plannedRetirement(version, plan)
    if (retirement && 'legacySince' in retirement)
      return { state: 'legacy', version, record: { state: 'legacy', version, ...retirement } }
    return retirement
      ? { state: 'supported', version, retirement }
      : { state: 'supported', version }
  }
  const record = records.find(
    (item): item is RetiredDshRecord => item.version === version && item.state === 'retired',
  )
  if (record) return { state: 'retired', version, record }
  if (installCompatible.has(version)) {
    const retirement = plannedRetirement(version, plan)
    return retirement
      ? { state: 'install-compatible', version, retirement }
      : { state: 'install-compatible', version }
  }
  return { state: 'unverified', version }
}

export function dshSupportWarning(support: DshSupport): string | undefined {
  const guides = 'See README.md and docs/support-history.md.'
  if (support.state === 'supported' || support.state === 'install-compatible') {
    const { retirement, version, state } = support
    const install =
      state === 'install-compatible'
        ? ' is installation-compatible and has not been fully verified.'
        : ''
    if (!retirement) return install ? `auth-remote: DSH ${version}${install} ${guides}` : undefined
    const window =
      'legacySince' in retirement
        ? `The retirement window began ${retirement.legacySince}. Earliest eligibility is ${retirement.eligibleRetirement} (Asia/Shanghai, ${retirement.windowDays} calendar days).`
        : `The planned ${retirement.windowDays}-calendar-day retirement window has not started.`
    return `auth-remote: DSH ${version}${install || ' is scheduled for retirement.'} ${window} Migrate to DSH ${retirement.migrationTarget} with a supporting plugin release. ${guides}`
  }
  if (support.state === 'legacy') {
    const record = support.record
    return `auth-remote: DSH ${support.version} is legacy since ${record.legacySince}; earliest eligible retirement ${record.eligibleRetirement} (Asia/Shanghai, ${record.windowDays} calendar days). Support continues until an explicit retirement release. Migrate to DSH ${record.migrationTarget} with a supporting plugin release. ${guides}`
  }
  if (support.state === 'retired') {
    const record = support.record
    return `auth-remote: DSH ${support.version} retired on ${record.retiredOn} in plugin ${record.effectivePlugin}; last supported plugin ${record.lastSupportedPlugin}. No current compatibility commitment; technical checks still apply. Upgrade to DSH ${record.migrationTarget} with a supporting plugin release, or consult the historical installation guidance. ${guides}`
  }
  return `auth-remote: DSH ${support.version} has no current exact-version support commitment. Technical admission does not establish verified compatibility. Select a declared DSH release and a supporting plugin release. ${guides}`
}

const warningKey = Symbol.for('dsh-auth-remote.support-warnings')

/** Keep this process-wide across native module replacement, without changing readiness. */
export function warnDshSupport(
  support: DshSupport,
  write: (message: string) => void = console.warn,
): boolean {
  const message = dshSupportWarning(support)
  if (!message) return false
  const processState = globalThis as unknown as { [key: symbol]: Set<string> | undefined }
  const warned = (processState[warningKey] ??= new Set<string>())
  const maintenance =
    'retirement' in support && support.retirement
      ? 'legacySince' in support.retirement
        ? 'announced'
        : 'planned'
      : ''
  const state = maintenance ? `${support.state}:${maintenance}` : support.state
  const key = `${support.version}:${state}`
  if (warned.has(key)) return false
  warned.add(key)
  write(message)
  return true
}
