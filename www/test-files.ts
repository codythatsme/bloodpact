import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const html = readFileSync('dist/index.html', 'utf8')
const installer = readFileSync('installer.html', 'utf8').match(/<code>(.+)<\/code>/)?.[1]
assert.ok(installer && readFileSync('../README.md', 'utf8').includes('\n' + installer.replaceAll('<wbr>', '') + '\n'))
assert.equal(html.includes(installer), process.env.BLOODPACT_INSTALLER === '1')
assert.equal(html.includes('First release pending'), process.env.BLOODPACT_INSTALLER !== '1')
assert.equal(html.includes('{{'), false)
assert.match(html, /<h1>Bloodpact<\/h1>/)
for (const [, url] of html.matchAll(/(?:src|poster|href)="(\/[^"]+)"/g)) {
  assert.ok(existsSync('dist' + url), url)
}
const domain = process.env.BLOODPACT_WWW_DOMAIN
if (domain) {
  const canonical = 'https://' + domain + '/'
  assert.ok(html.includes('<link rel="canonical" href="' + canonical + '">'))
  const image = html.match(/<meta property="og:image" content="([^"]+)">/)?.[1]
  assert.ok(image?.startsWith(canonical) && existsSync('dist' + new URL(image).pathname))
  const sitemap = readFileSync('dist/sitemap.xml', 'utf8')
  assert.deepEqual(sitemap.match(/<loc>[^<]*<\/loc>/g), ['<loc>' + canonical + '</loc>'])
} else {
  assert.ok(!html.includes('rel="canonical"'))
  assert.ok(!existsSync('dist/sitemap.xml'))
}
