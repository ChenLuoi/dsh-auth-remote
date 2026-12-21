import { test } from 'node:test'
import { runTokenSdkSuite } from '../helpers/token-sdk.js'

test('real Token SDK HTTP admission and compatibility', async (context) => {
  context.diagnostic(await runTokenSdkSuite('http-gate.test.ts'))
})
