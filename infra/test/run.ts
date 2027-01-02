// Run the real command against simulated services, with a home folder and credentials of its own.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { TestContext } from 'node:test'
import { attribution, repo } from '../settings.ts'

export function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'bloodpact-infra-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const bin = join(home, 'bin')
  mkdirSync(bin)
  const program = (name: string, script: string) => {
    writeFileSync(join(bin, name), '#!/bin/sh\necho "$@" >> "$HOME/' + name + '.asked"\n' + script)
    chmodSync(join(bin, name), 0o755)
  }
  program('gh', `case "$1 $2" in
  'auth token') echo from-gh ;;
  api*) for last; do :; done; cat "$HOME/$(echo "$last" | sed 's/?.*//; s/[^a-zA-Z-]/_/g').json" ;;
esac
`)
  // Deliver a made-up token the way Bloodpact does.
  program('bloodpact', `while [ "$1" != -- ]; do shift; done
shift
CLOUDFLARE_API_TOKEN=from-bloodpact exec "$@"
`)
  const file = join(home, 'cloud.json')
  const read = () => JSON.parse(readFileSync(file, 'utf8'))
  const save = (data: unknown) => writeFileSync(file, JSON.stringify(data))
  save({
    repo: {
      id: repo.repositoryId, name: repo.repository, full_name: repo.owner + '/' + repo.repository, default_branch: 'main',
      private: false, visibility: 'public', permissions: { admin: true }, archived: false,
    },
    // Somebody made this ruleset on GitHub before the stack managed it.
    ruleset: {
      id: 7, name: attribution.name, target: 'branch', enforcement: 'active', bypass_actors: [],
      conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } },
      rules: [{
        type: 'required_status_checks',
        parameters: {
          strict_required_status_checks_policy: false, do_not_enforce_on_create: false,
          required_status_checks: [{ context: attribution.check, integration_id: 15368 }],
        },
      }],
    },
    reporting: false, environments: {}, workers: {}, tokens: [], writes: [],
  })
  const run = async (command: string, failure?: RegExp) => {
    const [action, ...args] = command.split(' ')
    const { code, output } = await new Promise<{ code: unknown, output: string }>(done =>
      execFile('npm', ['run', '--silent', 'infra:' + action, '--', ...args], {
        cwd: join(import.meta.dirname, '../..'),
        timeout: 60_000,
        env: {
          HOME: home, NO_COLOR: '1', PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
          NODE_OPTIONS: '--import=' + new URL('cloud.ts', import.meta.url),
          // The command must use the credentials it fetched and not these.
          GITHUB_TOKEN: 'inherited', GH_TOKEN: 'inherited', GITHUB_ACCESS_TOKEN: 'inherited', CLOUDFLARE_API_TOKEN: 'inherited',
        },
      }, (error, stdout, stderr) => done({ code: error?.code ?? (error ? 'killed' : 0), output: stdout + stderr })))
    if (failure) {
      assert.notEqual(code, 0, output)
      assert.match(output, failure)
    } else assert.equal(code, 0, output)
    return output
  }
  const asked = (name: string) => existsSync(join(home, name)) ? readFileSync(join(home, name), 'utf8') : ''
  return { home, read, save, run, asked }
}
