import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'

const origin = 'https://' + process.env.BLOODPACT_WWW_DOMAIN
const home = readFileSync('dist/index.html')
const missing = readFileSync('dist/404.html')
const assets = [...home.toString().matchAll(/(?:src|href|poster)="(\/assets\/[^"]+)"/g)]
  .map(([, path]) => ({ path, bytes: readFileSync('dist' + path) }))
assert.ok(assets.some(({ path }) => path.endsWith('.mp4')))

async function check(path: string, status: number, expected: Buffer) {
  const response = await fetch(origin + path, { redirect: 'error', signal: AbortSignal.timeout(10_000) })
  assert.equal(response.status, status, 'Unexpected status for ' + path)
  assert.ok(Buffer.from(await response.arrayBuffer()).equals(expected), 'Different content at ' + path)
}

// Different Cloudflare locations can briefly serve the preceding version.
for (let attempt = 1; ; attempt++) {
  try {
    await check('/', 200, home)
    await check('/missing-' + process.env.GITHUB_SHA, 404, missing)
    await Promise.all(assets.map(({ path, bytes }) => check(path, 200, bytes)))
    console.log('Verified the homepage, assets and custom 404 at ' + origin)
    break
  } catch (error) {
    if (attempt >= 10) throw error
    await wait(5000)
  }
}
