import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { attribution, checks } from '../settings.ts'
import { fixture } from './run.ts'

const protections = ['PATCH', 'PUT /private-vulnerability-reporting', 'PUT /branches/main/protection']
const required = checks.map(context => ({ context, app_id: 15368 }))

describe('the GitHub stack', { concurrency: 4 }, () => {
  test('protects the repository and main, takes over the ruleset and then has nothing left to do', async t => {
    const { run, read } = fixture(t)
    const { ruleset } = read()
    await run('plan github')
    assert.deepEqual(read().writes, [])
    await run('apply github')
    const { repo, reporting, rule, environments, writes } = read()
    assert.deepEqual(read().ruleset, ruleset)
    assert.ok(!writes.some((w: string) => w.includes('rulesets')))
    assert.deepEqual(writes.filter((w: string) => protections.includes(w)).sort(), [...protections].sort())
    assert.equal(repo.allow_auto_merge, true)
    assert.equal(repo.visibility, 'public')
    assert.equal(repo.security_and_analysis.secret_scanning.status, 'enabled')
    assert.equal(repo.security_and_analysis.secret_scanning_push_protection.status, 'enabled')
    assert.equal(reporting, true)
    assert.equal(rule.enforce_admins.enabled, true)
    assert.equal(rule.required_pull_request_reviews.required_approving_review_count, 0)
    assert.equal(rule.allow_force_pushes.enabled, false)
    assert.equal(rule.allow_deletions.enabled, false)
    assert.deepEqual(rule.required_status_checks.checks, required)
    const { policy, policies } = environments['www-production']
    assert.equal(policy.custom_branch_policies, true)
    assert.deepEqual(policies.map((p: { name: string }) => p.name), ['main'])
    assert.match(await run('plan github'), /no changes/)
    await run('apply github')
    assert.deepEqual(read().writes, writes)
  })

  test('repairs what somebody changed on GitHub', async t => {
    const { run, read, save } = fixture(t)
    await run('apply github')
    const drift = read()
    drift.repo.allow_auto_merge = false
    drift.repo.security_and_analysis.secret_scanning_push_protection.status = 'disabled'
    drift.reporting = false
    drift.rule.required_status_checks.checks[0].app_id = 99
    drift.writes = []
    save(drift)
    const plan = await run('plan github')
    assert.match(plan, /enable auto-merge, push protection, private vulnerability reporting/)
    assert.match(plan, /\[Main\] update/)
    assert.match(plan, /\[Repository\] update/)
    assert.deepEqual(read().writes, [])
    await run('apply github')
    const fixed = read()
    assert.deepEqual(fixed.writes.sort(), [...protections].sort())
    assert.equal(fixed.repo.allow_auto_merge, true)
    assert.equal(fixed.repo.security_and_analysis.secret_scanning_push_protection.status, 'enabled')
    assert.equal(fixed.reporting, true)
    assert.deepEqual(fixed.rule.required_status_checks.checks, required)
    delete fixed.rule.required_pull_request_reviews
    save(fixed)
    assert.match(await run('plan github'), /\[Main\] update/)
  })

  test('repairs the ruleset in place, and makes it again if it is gone', async t => {
    const { run, read, save } = fixture(t)
    await run('apply github')
    const weakened = read()
    weakened.ruleset.enforcement = 'disabled'
    save({ ...weakened, writes: [] })
    assert.match(await run('plan github'), /\[Attribution\] update/)
    await run('apply github')
    assert.deepEqual(read().writes, ['PUT /rulesets/7'])
    assert.equal(read().ruleset.enforcement, 'active')
    save({ ...read(), ruleset: undefined, writes: [] })
    await run('apply github')
    assert.deepEqual(read().writes, ['POST /rulesets'])
    const [{ type, parameters }] = read().ruleset.rules
    assert.equal(type, 'required_status_checks')
    assert.deepEqual(parameters.required_status_checks, [{ context: attribution.check, integration_id: 15368 }])
    assert.deepEqual(read().ruleset.conditions.ref_name, { include: ['refs/heads/main'], exclude: [] })
    assert.match(await run('plan github'), /no changes/)
  })

  test('refuses to drop a rule that somebody added to the ruleset', async t => {
    const { run, read, save } = fixture(t)
    await run('apply github')
    const state = read()
    state.ruleset.rules.push({ type: 'required_signatures' })
    save({ ...state, writes: [] })
    assert.match(await run('plan github'), /no changes/)
    state.ruleset.enforcement = 'disabled'
    save({ ...state, writes: [] })
    await run('apply github', /has additional rules/)
    assert.deepEqual(read().writes, [])
  })

  test('leaves another repository of the same name alone', async t => {
    const { run, read, save } = fixture(t)
    const state = read()
    state.repo.id++
    save(state)
    await run('apply github', /identity mismatch/)
    assert.deepEqual(read().writes, [])
  })

  test('never publishes a private repository', async t => {
    const { run, read, save } = fixture(t)
    const state = read()
    Object.assign(state.repo, { private: true, visibility: 'private' })
    save(state)
    await run('plan github', /is not public/)
    await run('apply github', /is not public/)
    assert.deepEqual(read().writes, [])
  })

  test('waits for GitHub to show a change without sending it again', async t => {
    const { run, read, save } = fixture(t)
    save({ ...read(), staleReads: 2 })
    await run('apply github')
    assert.equal(read().staleReads, 0)
    assert.equal(read().writes.filter((w: string) => protections.includes(w)).length, protections.length)
  })

  test('fails when a setting does not take, and can finish later', async t => {
    const { run, read, save } = fixture(t)
    save({ ...read(), rejectReporting: true })
    await run('apply github', /did not confirm all settings/)
    save({ ...read(), rejectReporting: false, writes: [] })
    await run('apply github')
    assert.equal(read().reporting, true)
    assert.equal(read().rule.enforce_admins.enabled, true)
    assert.ok(!read().writes.includes('PATCH'))
  })

  test('keeps stricter rules for main and refuses to weaken them', async t => {
    const { run, read, save } = fixture(t)
    const state = read()
    state.rule = {
      enforce_admins: { enabled: true },
      required_signatures: { enabled: true },
      required_pull_request_reviews: { required_approving_review_count: 2 },
      required_status_checks: { checks: required },
    }
    save(state)
    await run('apply github')
    const updated = read()
    assert.deepEqual(updated.rule, state.rule)
    assert.ok(!updated.writes.includes('PUT /branches/main/protection'))
    updated.rule.enforce_admins.enabled = false
    save({ ...updated, writes: [] })
    await run('plan github', /additional main protections/)
    assert.deepEqual(read().writes, [])
  })
})
