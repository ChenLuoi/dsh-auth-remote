import assert from 'node:assert/strict'
import { request } from 'node:http'
import { createConnection } from 'node:net'
import { packageManifest } from '../../scripts/runtime.mjs'

/** Match native skip and peer facts without fixing their layout or process exit. */
export function nativePeerRefusal(output, version) {
  return (
    /\bskip(?:ping|ped)?\s+(?:profile\s+)?bundle\s+["']?dsh-auth-remote(?:["'\s:@]|$)|\bbundle\s+["']?dsh-auth-remote["']?\s+(?:was\s+)?skip(?:ping|ped)?\b/imu.test(
      output,
    ) &&
    output.includes(`${packageManifest.name}@${packageManifest.version}`) &&
    /incompatible/iu.test(output) &&
    output.includes(version) &&
    output.includes('peerDependencies') &&
    output.includes('@deepseek-ai/dsh-host-webserver') &&
    output.includes('>=0.2.1-alpha.3')
  )
}

export async function assertNoListener(port) {
  await assert.rejects(
    new Promise((resolve, reject) => {
      const socket = createConnection({ host: '127.0.0.1', port })
      socket.setTimeout(1000, () => socket.destroy(new Error('TCP probe timed out')))
      socket.once('connect', () => {
        socket.destroy()
        resolve()
      })
      socket.once('error', reject)
    }),
    { code: 'ECONNREFUSED' },
  )
  for (const [path, headers] of [
    ['/', {}],
    ['/auth-remote/ready', {}],
    ['/api/settings/describe', {}],
    [
      '/api',
      {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
      },
    ],
  ]) {
    await assert.rejects(
      new Promise((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port, path, headers }, (response) => {
          response.resume()
          resolve()
        })
        req.setTimeout(1000, () => req.destroy(new Error('HTTP probe timed out')))
        req.once('upgrade', (_response, socket) => {
          socket.destroy()
          resolve()
        })
        req.once('error', reject)
        req.end()
      }),
      { code: 'ECONNREFUSED' },
    )
  }
}
