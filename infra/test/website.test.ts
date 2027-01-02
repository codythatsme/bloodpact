import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { cloudflareAccount, provisioner } from '../settings.ts'
import { fixture } from './run.ts'

const target = { owner: 'codythatsme', repository: 'bloodpact', environment: 'www-production' }

describe('the website stack', { concurrency: 4 }, () => {
  test('makes a Worker with a token that can publish nothing else', async t => {
    const { home, run, read, asked } = fixture(t)
    await run('apply github website --new')
    const { workers, tokens, environments, writes } = read()
    assert.deepEqual(Object.keys(workers), ['bloodpact-www'])
    const worker = workers['bloodpact-www']
    assert.equal(worker.domain, 'bloodpact.tech')
    assert.equal(worker.enabled, false)
    assert.equal(worker.previews_enabled, false)
    assert.equal(tokens.length, 1)
    assert.equal(tokens[0].name, 'bloodpact-www-production')
    assert.equal(tokens[0].policies.length, 1)
    assert.equal(tokens[0].policies[0].permission_groups.length, 1)
    assert.deepEqual(tokens[0].policies[0].resources, {
      ['com.cloudflare.api.account.' + cloudflareAccount]: {
        ['com.cloudflare.edge.worker.script.' + worker.tag]: '*',
      },
    })
    const place = environments['www-production']
    assert.deepEqual(place.policies.map((p: { name: string }) => p.name), ['main'])
    assert.deepEqual(place.variables, { CLOUDFLARE_ACCOUNT_ID: cloudflareAccount })
    assert.deepEqual(place.secrets, { CLOUDFLARE_API_TOKEN: true })
    assert.ok(asked('bloodpact.asked').startsWith(
      `give --title ${provisioner} --env CLOUDFLARE_API_TOKEN=password --for Alchemy apply for bloodpact.tech -- `))

    // The saved identity of everything that is live. Another name, type or property makes Alchemy replace or overwrite it,
    // and for the Worker that puts the placeholder over the last release.
    const folder = join(home, '.local/state/bloodpact-infra')
    const saved = (stack: string, resource: string) => {
      const { resourceType: type, props } = JSON.parse(readFileSync(join(folder, 'state', stack, 'production', resource + '.json'), 'utf8'))
      return { type, props }
    }
    assert.deepEqual(readdirSync(join(folder, 'state')).sort(), ['BloodpactGitHub', 'BloodpactWebsite'])
    assert.equal(saved('BloodpactGitHub', 'Repository').type, 'Infra.PublicRepository')
    assert.equal(saved('BloodpactGitHub', 'Main').type, 'GitHub.BranchProtection')
    assert.equal(saved('BloodpactGitHub', 'Attribution').type, 'GitHub.Ruleset')
    assert.deepEqual(saved('BloodpactGitHub', 'Production'), {
      type: 'GitHub.Environment',
      props: {
        owner: target.owner, repository: target.repository, name: target.environment,
        deploymentBranchPolicy: { customBranchPolicies: ['main'] },
      },
    })
    assert.deepEqual(saved('BloodpactWebsite', 'Website'), {
      type: 'Cloudflare.Worker',
      props: {
        name: 'bloodpact-www', domain: 'bloodpact.tech', workersDev: false, isExternal: true,
        assets: { directory: 'empty', notFoundHandling: '404-page' },
      },
    })
    assert.equal(saved('BloodpactWebsite', 'Publisher').type, 'Cloudflare.ApiToken.AccountApiToken')
    assert.deepEqual(saved('BloodpactWebsite', 'Account'), {
      type: 'GitHub.Variable', props: { ...target, name: 'CLOUDFLARE_ACCOUNT_ID', value: cloudflareAccount },
    })
    const { type, props: { value, ...props } } = saved('BloodpactWebsite', 'PublisherSecret')
    assert.ok(value)
    assert.deepEqual({ type, props }, { type: 'GitHub.Secret', props: { ...target, name: 'CLOUDFLARE_API_TOKEN' } })

    // The state has the publishing token, so only its owner may read it.
    for (const entry of readdirSync(folder, { recursive: true })) {
      assert.equal(statSync(join(folder, String(entry))).mode & 0o077, 0, String(entry))
    }

    const plan = await run('plan')
    assert.equal(plan.match(/no changes/g)?.length, 2, plan)
    await run('apply website')
    assert.deepEqual(read().writes, writes)
  })

  test('refuses to take missing state for a missing Worker', async t => {
    const { run, read, asked } = fixture(t)
    await run('plan', /no saved state for the website/)
    await run('apply website', /no saved state for the website/)
    await run('apply', /Name the stacks/)
    await run('apply www', /Unknown stack www/)
    assert.deepEqual(read().writes, [])
    assert.equal(asked('bloodpact.asked'), '')
  })

  test('the secrets on GitHub are the ones that are declared', async t => {
    const { home, run } = fixture(t)
    const answer = (path: string, ...names: string[]) => writeFileSync(
      join(home, `repos_codythatsme_bloodpact_${path}.json`),
      JSON.stringify({ secrets: names.map(name => ({ name, updated_at: '2027-01-02T08:00:00Z' })) }))
    answer('environments_www-production_secrets', 'CLOUDFLARE_API_TOKEN')
    answer('actions_secrets')
    assert.match(await run('secrets'), /CLOUDFLARE_API_TOKEN +set 2027-01-02/)
    answer('environments_www-production_secrets')
    assert.match(await run('secrets', /./), /MISSING\. Run node infra\/dev\.ts apply website/)
    answer('environments_www-production_secrets', 'CLOUDFLARE_API_TOKEN')
    answer('actions_secrets', 'FORGOTTEN')
    assert.match(await run('secrets', /./), /\(repository\) +FORGOTTEN +UNKNOWN/)
  })
})
