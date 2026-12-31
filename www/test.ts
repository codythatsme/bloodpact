// Run the built site without a server. Pass a local Alchemy URL to exercise the same checks there.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { chromium, type Page } from 'playwright-core'
import './test-files.ts'

declare global {
  interface Window {
    axe: typeof import('axe-core')
    copied?: string
  }
}

const dist = path.resolve('dist')
const origin = process.argv[2] || 'https://bloodpact.test'
const local = origin !== 'https://bloodpact.test'
if (local) assert.match(origin, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/)
const output = 'target/screens'
mkdirSync(output, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.BLOODPACT_CHROME,
  args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'],
})
const errors: string[] = []
async function visit(width: number, scripting = true) {
  const page = await browser.newPage({
    viewport: { width, height: width === 320 ? 568 : 900 },
    javaScriptEnabled: scripting,
    reducedMotion: 'reduce',
    hasTouch: width < 640,
  })
  page.setDefaultTimeout(5000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => {
    if (r.status() >= 400 && r.url() !== origin + '/missing') errors.push(r.url())
  })
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) {
      errors.push(url.href)
      return route.abort()
    }
    if (local) return route.continue()
    const file = path.join(dist, url.pathname === '/' ? 'index.html' : url.pathname)
    return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ path: path.join(dist, '404.html'), status: 404 })
  })
  // Don't touch the desktop clipboard.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { async writeText(text: string) { window.copied = text } } })
  })
  await page.goto(origin)
  if (scripting) await page.evaluate(() => document.fonts.ready)
  return page
}

async function accessible(page: Page) {
  await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
  const issues = await page.evaluate(async () => {
    const { violations } = await window.axe.run()
    return violations.map(v => [v.id, v.nodes.map(n => n.target)])
  })
  assert.deepEqual(issues, [])
}

async function fits(page: Page) {
  const outside = await page.evaluate(() => {
    const items = document.querySelectorAll('h1,h2,p,nav a,pre,.actions,.install-line,.install-line code,.stage,.display,.steps,.comparison,.steps button,.demo-actions')
    return [...items].filter(el => {
      const box = el.getBoundingClientRect()
      return box.width && (box.left < -1 || box.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1)
    }).map(el => [el.tagName, el.className, el.textContent?.slice(0, 48)])
  })
  assert.deepEqual(outside, [], 'Layout at ' + page.viewportSize()?.width + 'px')
}

async function demo(page: Page, width: number) {
  const dialog = page.locator('dialog')
  await page.getByRole('button', { name: 'Try the demo' }).click()
  await fits(page)
  if (width === 390 || width === 1440) {
    await dialog.screenshot({ path: output + '/request-' + width + '.png' })
    await accessible(page)
  }
  await dialog.getByText('Send request').click()
  const alert = dialog.getByRole('button', { name: /Release GitHub to Mac/ })
  await alert.waitFor()
  await fits(page)
  if (width === 390 || width === 1440) {
    await dialog.screenshot({ path: output + '/lock-' + width + '.png' })
    await accessible(page)
  }
  await alert.click()
  assert.equal(await dialog.locator('.toolbar div').first().textContent(), 'approve.example')
  await fits(page)
  if (width === 390 || width === 1440) {
    await dialog.screenshot({ path: output + '/approval-' + width + '.png' })
    await accessible(page)
  }
  await dialog.getByRole('button', { name: 'Approve', exact: true }).click()
  await dialog.getByText('Approved', { exact: true }).waitFor()
  await fits(page)
  assert.ok(await dialog.evaluate(d => {
    const phone = d.querySelector('.iphone')!.getBoundingClientRect()
    const actions = d.querySelector('.demo-actions')!.getBoundingClientRect()
    return actions.top > phone.bottom && actions.bottom <= d.getBoundingClientRect().bottom
  }))
  if (width === 390 || width === 1440) {
    await dialog.screenshot({ path: output + '/approved-' + width + '.png' })
    await accessible(page)
  }
  assert.equal(await dialog.locator('button:focus').innerText(), 'Add a computer')
  await page.keyboard.press('Enter')
  let previous = ''
  for (const machine of ['Linux laptop', 'Build server']) {
    const invite = dialog.locator('#machines')
    assert.ok((await invite.innerText()).includes('bloodpact invite "' + machine + '"'))
    assert.ok((await invite.innerText()).includes('bloodpact join https://approve.example'))
    await fits(page)
    assert.ok(await dialog.evaluate(d => d.scrollHeight <= d.clientHeight + 1))
    if (!previous && (width === 1440 || width === 390)) {
      await dialog.screenshot({ path: output + '/invite-' + width + '.png' })
      await accessible(page)
    }
    await invite.getByText('Compare on iPhone').click()
    await fits(page)
    assert.ok(await dialog.evaluate(d => d.scrollHeight <= d.clientHeight + 1))
    assert.equal(await dialog.locator('#join h3').innerText(), machine)
    const check = await dialog.locator('.comparison code').innerText()
    assert.match(check, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    assert.notEqual(check, previous)
    assert.equal(await dialog.locator('#join code').innerText(), check)
    assert.equal(await dialog.locator('.comparison span').innerText(), machine)
    if (!previous && (width === 1440 || width === 390)) {
      await dialog.screenshot({ path: output + '/join-' + width + '.png' })
      await accessible(page)
    }
    await dialog.locator('#join').getByText('Approve', { exact: true }).click()
    await dialog.getByRole('heading', { name: machine + ' joined' }).waitFor()
    assert.equal(await dialog.locator('.roster li:visible').count(), previous ? 3 : 2)
    if (!previous) await dialog.getByText('Add a build server').click()
    previous = check
  }
  assert.equal(await dialog.locator('button:focus').innerText(), 'Start over')
  await page.keyboard.press('Enter')
  await dialog.getByText('Send request').waitFor()
  await dialog.getByText('Approval', { exact: true }).click()
  await dialog.getByRole('button', { name: 'Deny', exact: true }).click()
  await dialog.getByText('Denied', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await dialog.isVisible(), false)
  await page.locator('.sequence').getByText('Try it').click()
  await dialog.getByText('Compare on iPhone').click()
  await dialog.locator('#join').getByText('Deny').click()
  await dialog.getByText('Join denied').waitFor()
  await dialog.getByText('Invite again').click()
  await dialog.getByText('Compare on iPhone').waitFor()
  await dialog.locator('.steps').getByText('Request', { exact: true }).click()
  await dialog.getByText('Send request').waitFor()
  await dialog.locator('.steps').getByText('Computers', { exact: true }).click()
  await dialog.getByText('Compare on iPhone').waitFor()
  await dialog.getByRole('button', { name: 'Close demo' }).click()
}

try {
  for (const width of [1440, 390, 320, 760, 768, 1024]) {
    const page = await visit(width)
    await fits(page)
    assert.equal(await page.locator('footer a').count(), 1)
    assert.equal(await page.locator('footer a').textContent(), 'GitHub')
    assert.ok(await page.locator('video').evaluate(video => (video as HTMLVideoElement).paused))
    if (width === 1440 || width === 390) {
      await page.screenshot({ path: output + '/site-' + width + '.png', fullPage: true })
      await accessible(page)
    }
    if (process.env.BLOODPACT_INSTALLER === '1') {
      const command = await page.locator('.hero #install .install-line').boundingBox()
      const demoButton = await page.locator('.hero .try').boundingBox()
      assert.ok(command && demoButton && command.y + command.height < demoButton.y)
      await page.getByText('Copy', { exact: true }).click()
      assert.equal(await page.evaluate(() => window.copied), await page.locator('.install-line code').textContent())
    }
    await demo(page, width)
    await page.close()
  }
  const page = await visit(390, false)
  await fits(page)
  assert.equal(await page.locator('.try').isVisible(), false)
  assert.equal(await page.locator('[data-try]:visible').count(), 0)
  assert.ok(await page.locator('.setup .guide').isVisible())
  await page.close()

  const motion = await visit(1200)
  await motion.emulateMedia({ reducedMotion: 'no-preference' })
  await motion.reload()
  await motion.waitForFunction(() => document.querySelector('video')!.ended, undefined, { timeout: 10000 })
  assert.equal((await motion.goto(origin + '/missing'))?.status(), 404)
  assert.equal(await motion.locator('h1').textContent(), 'Page not found')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
