import { test } from 'node:test'
import { runTokenSdkSuite } from '../helpers/token-sdk.js'

test('real Token SDK native transport and cookie audience', async (context) => {
  context.diagnostic(await runTokenSdkSuite('native-transport.test.ts'))
})
