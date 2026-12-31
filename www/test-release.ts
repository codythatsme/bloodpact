// Run Alchemy with a fake account. Only the version and deployment endpoints
// for this Worker may be written. No requests leave this process.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const account = '0'.repeat(32)
const script = '/scripts/bloodpact-www'
const version = '01234567-89ab-cdef-0123-456789abcdef'
const sha = 'b'.repeat(40)
Object.assign(process.env, {
  ALCHEMY_TELEMETRY_DISABLED: '1',
  CI: 'true',
  CLOUDFLARE_ACCOUNT_ID: account,
  CLOUDFLARE_API_TOKEN: 'offline',
  CLOUDFLARE_WORKERS_SUBDOMAIN: 'disabled',
  GITHUB_SHA: sha,
})

const ok = (result: unknown) => Response.json({ success: true, errors: [], messages: [], result })
let index: string
let published = false
async function simulate(input: RequestInfo | URL, init?: RequestInit) {
  const request = new Request(input, init)
  // A fresh Alchemy installation checks for CLI updates before it plans.
  if (request.url === 'https://registry.npmjs.org/-/package/alchemy/dist-tags') {
    assert.equal(request.method, 'GET')
    assert.ok(!request.headers.has('authorization'))
    return Response.json({})
  }
  const { origin, pathname } = new URL(request.url)
  const prefix = '/client/v4/accounts/' + account + '/workers'
  assert.equal(origin, 'https://api.cloudflare.com')
  assert.ok(pathname.startsWith(prefix))
  const path = pathname.slice(prefix.length)
  switch (request.method + ' ' + path) {
    case 'GET ' + script + '/subdomain':
      return ok({ enabled: false, previews_enabled: false })
    case 'GET ' + script + '/deployments':
      return ok({ deployments: [] })
    case 'GET /scripts':
      return ok([{ id: 'bloodpact-www', tag: '1'.repeat(32) }])
    case 'POST ' + script + '/assets-upload-session': {
      const { manifest } = await request.json()
      assert.ok(manifest['/404.html'] && manifest['/favicon.svg'])
      assert.ok(Object.keys(manifest).some(name => name.endsWith('.mp4')))
      assert.ok(!manifest['/_headers'])
      index = manifest['/index.html'].hash
      return ok({ buckets: [[index]], jwt: 'upload' })
    }
    case 'POST /assets/upload': {
      const file = (await request.formData()).get(index)
      assert.ok(file instanceof File)
      assert.equal(await file.text(), readFileSync('dist/index.html', 'base64'))
      return ok({ jwt: 'complete' })
    }
    case 'POST ' + script + '/versions': {
      const form = await request.formData()
      const metadata = form.get('metadata')
      assert.ok(metadata)
      const data = JSON.parse(typeof metadata === 'string' ? metadata : await metadata.text())
      assert.equal(data.assets.jwt, 'complete')
      assert.equal(data.assets.config.not_found_handling, '404-page')
      assert.equal(data.assets.config._headers, readFileSync('dist/_headers', 'utf8'))
      assert.equal(data.main_module, undefined)
      assert.equal(data.annotations['workers/tag'], sha)
      return ok({ id: version, number: 2 })
    }
    case 'POST ' + script + '/deployments': {
      const body = await request.json()
      assert.deepEqual(body.versions, [{ version_id: version, percentage: 100 }])
      published = true
      return ok({ id: 'production' })
    }
    default:
      assert.fail('Unexpected Cloudflare API request: ' + request.method + ' ' + path)
  }
}

// Report a contract mismatch immediately. The SDK retries network failures.
globalThis.fetch = (input, init) => simulate(input, init).catch(error => {
  console.error(error)
  process.exit(1)
})

process.on('exit', code => {
  if (code === 0) assert.ok(published, 'Expected an Alchemy version deployment')
})
