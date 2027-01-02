// Administrative commands for GitHub and Cloudflare. They run on a maintainer's machine and never in a workflow.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { cloudflareAccount, provisioner, repo, secrets, stateDirectory, website } from './settings.ts'

process.chdir(import.meta.dirname)
process.umask(0o077)
const name = repo.owner + '/' + repo.repository
const stacks = ['github', 'website']

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

const usage = `npm run infra:plan [-- STACK ...]   Compare GitHub and Cloudflare with infra/ without changing them
npm run infra:secrets               List deployment secrets and what is missing. Values stay on GitHub
npm run infra:apply -- STACK ...    Make the changes that plan showed, without asking again
npm run infra:test                  Check types and run the offline tests
npm run infra:setup                 Reinstall dependencies from the lockfile

Stacks are ${stacks.join(' and ')}. plan looks at both unless you name one.
Add --new to provision a Worker that has never existed. Without it, the website needs its saved state.`

function run(command: string, args: string[], env = process.env) {
  const child = spawnSync(command, args, { stdio: 'inherit', env })
  if (child.error) throw child.error
  if (child.status !== 0) process.exit(child.status ?? 1)
}

// Use only the credentials chosen here, not ones that the terminal happens to have.
function environment() {
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^(ALCHEMY|CLOUDFLARE)_|^GH_HOST$|^(GH|GITHUB)_.*TOKEN$/.test(key)) delete env[key]
  return env
}
const gh = (...args: string[]) => execFileSync('gh', args, { encoding: 'utf8', env: environment() }).trim()

function alchemy(action: 'plan' | 'apply', args: string[]) {
  const isNew = args.includes('--new')
  const named = args.filter(arg => arg !== '--new')
  const unknown = named.find(stack => !stacks.includes(stack))
  if (unknown) fail('Unknown stack ' + unknown + '. Choose from ' + stacks.join(' and ') + '.')
  if (action === 'apply' && !named.length) fail('Name the stacks to apply, after reading their plan: ' + stacks.join(', ') + '.')
  const chosen = stacks.filter(stack => !named.length || named.includes(stack))

  if (chosen.includes('website')) {
    const saved = existsSync(join(stateDirectory, 'state/BloodpactWebsite/production'))
    // Alchemy takes missing state for a missing Worker. It would put the placeholder over the live site and issue another token.
    if (!saved && !isNew) fail(`There is no saved state for the website in ${stateDirectory}. Restore it from your backup first.`)
    if (saved && isNew) fail(`There already is saved state for the website in ${stateDirectory}.`)
  }

  run('node_modules/.bin/tsc', ['--noEmit'])
  const env = {
    ...environment(),
    ALCHEMY_TELEMETRY_DISABLED: '1',
    CLOUDFLARE_ACCOUNT_ID: cloudflareAccount,
    GITHUB_ACCESS_TOKEN: gh('auth', 'token', '--hostname', 'github.com'),
  }
  const command = (stack: string) => [
    action === 'plan' ? 'plan' : 'deploy', '--config', stack + '.ts', '--stage', 'production',
    '--no-input', ...(action === 'apply' ? ['--yes'] : []),
  ]
  const program = 'node_modules/.bin/alchemy'
  if (chosen.includes('github')) run(program, command('github'), env)
  // The administrative token reaches nothing but Alchemy.
  if (chosen.includes('website')) {
    run('bloodpact', [
      'give', '--title', provisioner, '--env', 'CLOUDFLARE_API_TOKEN=password',
      '--for', `Alchemy ${action} for ${website.domain}`, '--', program, ...command('website'),
    ], env)
  }
}

function listSecrets() {
  const listed = (path: string) => JSON.parse(gh('api', `repos/${name}/${path}?per_page=100`))
    .secrets as { name: string, updated_at: string }[]
  const say = (place: string, secret: string, what: string) => console.log(place.padEnd(16) + secret.padEnd(22) + what)
  let wrong = false
  const compare = (place: string, live: ReturnType<typeof listed>, declared: Record<string, string>) => {
    for (const [secret, stack] of Object.entries(declared)) {
      const found = live.find(s => s.name === secret)
      const how = 'npm run infra:apply -- ' + stack
      say(place, secret, found ? `set ${found.updated_at.slice(0, 10)} by ${how}` : 'MISSING. Run ' + how)
      if (!found) wrong = true
    }
    for (const { name: secret } of live) {
      if (Object.hasOwn(declared, secret)) continue
      say(place, secret, 'UNKNOWN. Add it to infra/settings.ts or delete it on GitHub')
      wrong = true
    }
  }
  for (const [place, declared] of Object.entries(secrets)) compare(place, listed(`environments/${place}/secrets`), declared)
  compare('(repository)', listed('actions/secrets'), {})
  if (wrong) process.exit(1)
}

const [command = '--help', ...args] = process.argv.slice(2)
const setup = () => run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'])
const installed = () => existsSync('node_modules/.bin/alchemy') || setup()
if (['help', '-h', '--help'].includes(command)) console.log(usage)
else if (command === 'setup' && !args.length) setup()
else if (command === 'test' && !args.length) { installed(); run('npm', ['test', '--silent']) }
else if (command === 'plan' || command === 'apply') { installed(); alchemy(command, args) }
else if (command === 'secrets' && !args.length) listSecrets()
else {
  console.error(usage)
  process.exit(2)
}
