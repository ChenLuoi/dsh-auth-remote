import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { connectionProtocol } from '../../src/adapters/dsh/compatibility.js'
import { satisfies } from 'semver'
import {
  classifyDshSupport,
  dshSupportWarning,
  DSH_RETIREMENT_PLAN,
  INSTALL_COMPATIBLE_DSH_RELEASES,
  LEGACY_DSH_RELEASES,
  RETIRED_DSH_RELEASES,
  warnDshSupport,
  type RetiredDshRecord,
  type LegacyDshRecord,
} from '../../src/shared/dsh-support.js'

const manifest = createRequire(import.meta.url)('../../package.json')
const declared = new Set<string>(Object.keys(manifest.dsh.compatibility.dshReleases))

test('declared WebServers and SDK peer boundaries match ordinary SemVer', () => {
  const peer = manifest.peerDependencies
  for (const version of declared)
    assert(satisfies(version, peer['@deepseek-ai/dsh-host-webserver']), version)
  for (const [name, admitted, rejected] of [
    [
      'dsh-host-webserver',
      [
        '0.2.3-alpha.2',
        '0.2.3-alpha.3',
        '0.2.3-beta.1',
        '0.3.0-alpha.1',
        '0.3.0-rc.4',
        '0.4.0-alpha.1',
        '0.4.0-alpha.2',
        '0.4.0-alpha.3',
        '0.4.0-rc.1',
        '0.4.0-rc.2',
        '0.4.1-alpha.1',
        '0.4.0-beta.1',
        '1.0.0',
      ],
      ['0.2.3-alpha.1', '0.4.0-alpha.0', '0.4.1-alpha.0', '0.4.2-alpha.1'],
    ],
    [
      'cordis',
      [
        '4.2.0-alpha.1',
        '4.2.0-alpha.2',
        '4.2.0-beta.1',
        '4.2.2-alpha.3',
        '4.2.2-beta.1',
        '4.3.1-alpha.1',
        '4.9.0',
      ],
      ['4.2.2-alpha.2', '4.3.0-alpha.1', '5.0.0'],
    ],
    [
      'schemastery',
      [
        '3.20.0-alpha.1',
        '3.20.0-alpha.2',
        '3.20.0-beta.1',
        '3.20.2-alpha.3',
        '3.20.2-beta.1',
        '3.21.1-alpha.1',
        '3.21.0',
      ],
      ['3.20.2-alpha.2', '3.21.0-alpha.1', '4.0.0'],
    ],
  ] as const) {
    const range = peer[`@deepseek-ai/${name}`]
    for (const version of admitted) assert(satisfies(version, range), `${name}@${version}`)
    for (const version of rejected) assert(!satisfies(version, range), `${name}@${version}`)
  }
})

const maintenanceRetired = RETIRED_DSH_RELEASES.filter(
  ({ effectivePlugin }) => effectivePlugin === '0.3.6',
)

test('three maintenance retirements preserve their announcement window and the six technical retirements', () => {
  assert.deepEqual(LEGACY_DSH_RELEASES, [])
  assert.deepEqual(
    maintenanceRetired.map(
      ({
        version,
        legacySince,
        windowDays,
        eligibleRetirement,
        retiredOn,
        effectivePlugin,
        lastSupportedPlugin,
        migrationTarget,
      }) => [
        version,
        legacySince,
        windowDays,
        eligibleRetirement,
        retiredOn,
        effectivePlugin,
        lastSupportedPlugin,
        migrationTarget,
      ],
    ),
    [
      [
        '0.2.1-alpha.3',
        '2026-10-28',
        14,
        '2026-11-11',
        '2026-11-13',
        '0.3.6',
        '0.3.5',
        '0.2.2-rc.5',
      ],
      [
        '0.2.1-alpha.4',
        '2026-10-28',
        14,
        '2026-11-11',
        '2026-11-13',
        '0.3.6',
        '0.3.5',
        '0.2.2-rc.5',
      ],
      [
        '0.2.1-alpha.5',
        '2026-10-28',
        14,
        '2026-11-11',
        '2026-11-13',
        '0.3.6',
        '0.3.5',
        '0.2.2-rc.5',
      ],
    ],
  )
  assert.deepEqual(
    RETIRED_DSH_RELEASES.slice(0, 6).map(({ version }) => version),
    ['0.1.7-rc.1', '0.1.7-rc.2', '0.2.0-rc.1', '0.2.0-rc.2', '0.2.1-alpha.1', '0.2.1-alpha.2'],
  )
  for (const record of RETIRED_DSH_RELEASES) {
    assert(!declared.has(record.version))
    const status = classifyDshSupport(record.version, declared)
    assert.equal(status.state, 'retired')
    const warning = dshSupportWarning(status)!
    for (const fact of [
      record.version,
      record.retiredOn,
      record.effectivePlugin,
      record.lastSupportedPlugin,
      record.migrationTarget,
      'technical checks still apply',
      'docs/support-history.md',
    ])
      assert(warning.includes(fact), fact)
  }
  for (const record of RETIRED_DSH_RELEASES.slice(0, 6)) {
    assert.equal(record.retiredOn, '2026-10-28')
    assert.equal(record.effectivePlugin, '0.3.1')
    assert.equal(record.lastSupportedPlugin, '0.2.0')
    assert.equal(record.migrationTarget, '0.2.2-rc.5')
  }
})

test('calendar changes never rewrite historical legacy behavior or current explicit maintenance retirement', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-18T16:00:00Z') })
  for (const date of ['2026-11-10T15:59:59Z', '2026-11-10T16:00:00Z', '2050-01-01T00:00:00Z']) {
    t.mock.timers.setTime(Date.parse(date))
    for (const record of maintenanceRetired) {
      const old: LegacyDshRecord = {
        state: 'legacy',
        version: record.version,
        legacySince: record.legacySince!,
        windowDays: record.windowDays!,
        eligibleRetirement: record.eligibleRetirement!,
        migrationTarget: '0.2.2-rc.1',
      }
      assert.equal(classifyDshSupport(old.version, new Set([old.version]), [old]).state, 'legacy')
      assert.equal(classifyDshSupport(old.version, declared).state, 'retired')
    }
  }
})

test('legacy warning contract remains explicit and process-wide across repeated activation', () => {
  const record: LegacyDshRecord = {
    state: 'legacy',
    version: '9.0.0-test.legacy-hmr',
    legacySince: '2026-10-28',
    windowDays: 14,
    eligibleRetirement: '2026-11-11',
    migrationTarget: '0.2.2-rc.2',
  }
  const support = classifyDshSupport(record.version, new Set([record.version]), [record])
  const messages: string[] = []
  assert.equal(
    warnDshSupport(support, (message) => messages.push(message)),
    true,
  )
  assert.equal(
    warnDshSupport(support, (message) => messages.push(message)),
    false,
  )
  assert.equal(messages.length, 1)
  for (const fact of [
    'legacy since 2026-10-28',
    '2026-11-11',
    '14 calendar days',
    'Asia/Shanghai',
    '0.2.2-rc.2',
  ])
    assert(messages[0]!.includes(fact))
})

test('full, installation-compatible and unknown hosts have independent commitments', () => {
  for (const version of [
    '0.2.1-rc.5',
    '0.2.2-rc.1',
    '0.2.2-rc.2',
    '0.2.2-rc.3',
    '0.2.2-rc.4',
    '0.2.2-rc.5',
    '0.3.0-rc.1',
    '0.3.0-rc.2',
    '0.3.0-rc.3',
    '0.3.0-rc.4',
    '0.3.0-rc.5',
    '0.4.0-rc.1',
    '0.4.0-rc.2',
    '0.4.1-alpha.1',
  ]) {
    const status = classifyDshSupport(version, declared)
    assert.equal(status.state, 'supported')
    if (DSH_RETIREMENT_PLAN.versions.includes(version))
      assert.match(dshSupportWarning(status)!, /14-calendar-day retirement window has not started/u)
    else assert.equal(dshSupportWarning(status), undefined)
  }
  assert.deepEqual(INSTALL_COMPATIBLE_DSH_RELEASES, [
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
  ])
  for (const version of INSTALL_COMPATIBLE_DSH_RELEASES) {
    assert.equal(declared.has(version), false)
    assert(
      satisfies(version, manifest.peerDependencies['@deepseek-ai/dsh-host-webserver']),
      version,
    )
    const status = classifyDshSupport(version, declared)
    assert.equal(status.state, 'install-compatible')
    assert.match(
      dshSupportWarning(status)!,
      /installation-compatible and has not been fully verified/u,
    )
  }
  for (const version of [
    '0.1.6',
    '0.2.1-rc.2+unassessed',
    '0.2.1-rc.6',
    '0.2.2-alpha.4',
    '0.2.3-alpha.1',
    '9.0.0-test.1',
    'invalid',
  ])
    assert.equal(classifyDshSupport(version, declared).state, 'unverified')
  assert.equal(classifyDshSupport('0.1.7-rc.1', new Set()).state, 'retired')
})

test('the announcement starts the Shanghai window and never automatically retires either tier', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-20T00:00:00Z') })
  const plan = {
    ...DSH_RETIREMENT_PLAN,
    announcement: { date: '2026-12-19', reference: 'fixed test announcement' },
  }
  assert.equal(DSH_RETIREMENT_PLAN.announcement, undefined)
  assert.equal(DSH_RETIREMENT_PLAN.versions.length, 11)
  assert.equal(DSH_RETIREMENT_PLAN.versions.filter((version) => declared.has(version)).length, 6)
  for (const date of ['2027-01-01T15:59:59Z', '2027-01-01T16:00:00Z', '2050-01-01T00:00:00Z']) {
    t.mock.timers.setTime(Date.parse(date))
    for (const [version, expected] of [
      ['0.2.2-rc.5', 'legacy'],
      ['0.2.2-alpha.3', 'install-compatible'],
    ]) {
      const status = classifyDshSupport(version!, declared, undefined, plan)
      assert.equal(status.state, expected)
      const warning = dshSupportWarning(status)!
      for (const fact of ['2026-12-19', '2027-01-02', 'Asia/Shanghai', '0.4.1-alpha.1'])
        assert(warning.includes(fact), fact)
    }
    assert.equal(classifyDshSupport('0.3.0-rc.4', declared, undefined, plan).state, 'supported')
  }
})

test('only the eleven exact Token hosts select the legacy bridge', () => {
  for (const version of [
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
    assert.equal(connectionProtocol(version), 'token', version)
  for (const version of [
    '0.2.1-rc.6',
    '0.2.2-alpha.4',
    '0.2.3-alpha.1',
    '0.4.1-alpha.2',
    '1.0.0',
  ]) {
    assert.equal(connectionProtocol(version), 'provider', version)
    assert.equal(classifyDshSupport(version, declared).state, 'unverified', version)
  }
  for (const version of [
    '0.2.3-alpha.2',
    '0.2.3-alpha.3',
    '0.2.3-alpha.4',
    '0.3.0-alpha.1',
    '0.3.0-rc.1',
    '0.3.0-rc.2',
    '0.3.0-rc.3',
    '0.3.0-rc.4',
    '0.3.0-rc.5',
    '0.4.0-alpha.1',
    '0.4.0-alpha.2',
    '0.4.0-alpha.3',
    '0.4.0-rc.1',
    '0.4.0-rc.2',
    '0.4.1-alpha.1',
  ])
    assert.equal(connectionProtocol(version), 'provider', version)
  for (const version of [undefined, '', 'invalid', '0.2.1-alpha.2'])
    assert.equal(connectionProtocol(version), undefined, String(version))
})

test('the upstream-broken Alpha is explicitly retired without changing calendar or admission rules', () => {
  assert.equal(RETIRED_DSH_RELEASES.length, 10)
  const status = classifyDshSupport('0.2.2-alpha.2', declared)
  assert.equal(status.state, 'retired')
  if (status.state !== 'retired') throw new Error('Expected explicit retirement')
  assert.deepEqual(status.record, {
    state: 'retired',
    version: '0.2.2-alpha.2',
    retiredOn: '2026-11-05',
    effectivePlugin: '0.3.4',
    lastSupportedPlugin: '0.3.3',
    migrationTarget: '0.2.2-rc.5',
  })
  const warning = dshSupportWarning(status)!
  for (const fact of ['0.2.2-alpha.2', '2026-11-05', '0.3.4', '0.3.3', '0.2.2-rc.5'])
    assert(warning.includes(fact), fact)
  assert(warning.includes('technical checks still apply'))
  const messages: string[] = []
  assert.equal(
    warnDshSupport(status, (message) => messages.push(message)),
    true,
  )
  assert.equal(
    warnDshSupport(status, (message) => messages.push(message)),
    false,
  )
  assert.equal(messages.length, 1)
})

test('explicit fictional retirement is advisory and cannot override a current declaration', () => {
  const record: RetiredDshRecord = {
    state: 'retired',
    version: '9.0.0-test.1',
    retiredOn: '2050-01-01',
    effectivePlugin: '9.0.0-test.2',
    lastSupportedPlugin: '9.0.0-test.1',
    migrationTarget: '9.0.0-test.3',
  }
  const status = classifyDshSupport(record.version, new Set(), [record])
  assert.equal(status.state, 'retired')
  assert.match(dshSupportWarning(status)!, /last supported plugin 9\.0\.0-test\.1/u)
  assert.equal(
    classifyDshSupport(record.version, new Set([record.version]), [record]).state,
    'supported',
  )
})

test('one exact-version/state warning survives separately imported module instances', async () => {
  const messages: string[] = []
  const write = (message: string) => {
    messages.push(message)
  }
  const status = classifyDshSupport('9.0.0-test.hmr', new Set())
  assert.equal(warnDshSupport(status, write), true)
  assert.equal(warnDshSupport(status, write), false)
  const reloaded = await import(
    new URL('../../src/shared/dsh-support.ts?reload=second', import.meta.url).href
  )
  assert.equal(reloaded.warnDshSupport(status, write), false)
  assert.equal(messages.length, 1)
  assert.equal(warnDshSupport({ version: '0.2.1-rc.2', state: 'supported' }, write), false)
  const retired: RetiredDshRecord = {
    state: 'retired',
    version: status.version,
    retiredOn: '2050-01-01',
    effectivePlugin: '9.0.0-test.2',
    lastSupportedPlugin: '9.0.0-test.1',
    migrationTarget: '9.0.0-test.3',
  }
  assert.equal(
    reloaded.warnDshSupport(classifyDshSupport(status.version, new Set(), [retired]), write),
    true,
  )
  assert.equal(messages.length, 2)
})
