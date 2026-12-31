// Toolchain and deployment scripts adapted from Arrtery. See arrtery-LICENSE.txt.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

process.chdir(import.meta.dirname)
const tools = process.env.BLOODPACT_TOOLS || join(homedir(), '.cache/bloodpact/tools')
const node = process.execPath
const bloodArchives: Record<string, { platform: string, sha256: string }> = {
  'linux-x64': { platform: 'linux-x86_64', sha256: '6722f48ec0407017595c0539682077132385607710f1657e3766884a6483365b' },
  'linux-arm64': { platform: 'linux-arm64', sha256: '657610f36a2c0b04148a651f2f1308f58ef304e11f2991a4b7e0ad2207db1bce' },
  'darwin-arm64': { platform: 'macos-arm64', sha256: '67037f4b13d6e8eacfd9f320dac2a02f9f6fe393263bed06d02ba281db2d9ee1' },
}

function run(command: string, ...args: string[]) {
  const child = spawnSync(command, args, { stdio: 'inherit' })
  if (child.error) throw child.error
  if (child.status !== 0) process.exit(child.status ?? 1)
}

// Publish a verified tool to the cache in one rename, even on concurrent builds.
async function install(name: string, url: string, sha256: string, executable: string) {
  const directory = join(tools, name)
  const path = join(directory, executable)
  if (existsSync(path)) return path
  console.log('Fetching ' + name)
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error(url + ' returned ' + response.status)
  const data = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(data).digest('hex') !== sha256) throw new Error('Checksum mismatch for ' + name)
  mkdirSync(tools, { recursive: true })
  const stage = mkdtempSync(join(tools, '.install-'))
  try {
    execFileSync('tar', ['-xzf', '-', '-C', stage], { input: data })
    if (!existsSync(join(stage, executable))) throw new Error('Missing ' + executable + ' in ' + name)
    try {
      renameSync(stage, directory)
    } catch (error) {
      if (!existsSync(path)) throw error
    }
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
  return path
}

async function setup() {
  const name = 'npm-11.6.2'
  const sha256 = '585f95094ee5cb2788ee11d90f2a518a7c9ef6e083fa141d0b63ca3383675a20'
  const npm = await install(name, 'https://registry.npmjs.org/npm/-/' + name + '.tgz', sha256, 'package/bin/npm-cli.js')
  run(node, npm, 'ci', '--ignore-scripts', '--no-audit', '--no-fund')
}

async function build() {
  const domain = process.env.BLOODPACT_WWW_DOMAIN || ''
  if (domain && !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(domain)) {
    throw new Error('BLOODPACT_WWW_DOMAIN must be a hostname without a scheme, path or port.')
  }
  const version = readFileSync('workspace.blood', 'utf8').match(/toolchain:\s*"([\d.]+)"/)?.[1]
  if (!version) throw new Error('Missing toolchain in www/workspace.blood')
  const target = process.platform + '-' + process.arch
  const archive = bloodArchives[target]
  if (!archive) throw new Error('Unsupported Blood platform ' + target)
  const name = 'blood-' + version + '-' + archive.platform
  const url = 'https://github.com/anomalyco/blood/releases/download/v' + version + '/' + name + '.tar.gz'
  const blood = await install(name, url, archive.sha256, 'blood')
  process.env.PATH += ':' + join(tools, 'bin')
  process.env.BLOOD_CALLS = 'off'
  const lock = readFileSync('package.lock')
  run(blood, 'pkg', 'fetch')
  if (!readFileSync('package.lock').equals(lock)) throw new Error('Review the changes to www/package.lock before building.')
  run(blood, '--frozen', 'check', '--all-errors')
  run(blood, 'lint', 'builder')
  mkdirSync('target', { recursive: true })
  run(blood, '--frozen', 'build', 'www.main', '--opt', '1', '-o', 'target/render')

  rmSync('target/site', { recursive: true, force: true })
  run('target/render', 'target/site', domain ? 'https://' + domain : '', process.env.BLOODPACT_INSTALLER || '')
  rmSync('dist', { recursive: true, force: true })
  renameSync('target/site', 'dist')
}

const commands = {
  build: 'Build the static site in www/dist (default)',
  serve: 'Serve the site locally',
  ci: 'Check types and built files, then rehearse publishing offline',
  check: 'Run the site checks with Chromium and rehearse publishing offline',
  setup: 'Reinstall dependencies from the lockfile',
}
const command = process.argv[2] ?? 'build'
if (!Object.hasOwn(commands, command) || process.argv.length > 3) {
  const help = command === '--help' && process.argv.length === 3
  const print = help ? console.log : console.error
  print('Usage: node www/dev.ts [command]')
  for (const [name, description] of Object.entries(commands)) print('  ' + name.padEnd(8) + description)
  process.exit(help ? 0 : 2)
}
if (command === 'setup' || !existsSync('node_modules/.bin/alchemy')) await setup()
if (command === 'serve') run('node_modules/.bin/alchemy', 'dev')
if (command === 'build') await build()
if (command === 'ci' || command === 'check') {
  run('node_modules/.bin/tsc', '--noEmit')
  await build()
  if (command === 'check') {
    if (!process.env.BLOODPACT_CHROME) run('node_modules/.bin/playwright-core', 'install', '--only-shell', '--no-remove', 'chromium')
    run(node, 'test.ts')
  } else run(node, 'test-files.ts')
  run(node, '--import', './test-release.ts', './node_modules/.bin/alchemy', 'deploy', '--stage', 'production', '--yes', '--no-input')
}
