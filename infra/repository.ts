import * as GitHub from '@alchemy.run/github'
import * as Repos from '@distilled.cloud/github/repos'
import { isResolved } from 'alchemy/Diff'
import * as Provider from 'alchemy/Provider'
import { protect } from 'alchemy/RemovalPolicy'
import { Resource } from 'alchemy/Resource'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Schedule from 'effect/Schedule'

export interface Repository {
  owner: string
  repository: string
  repositoryId: number
}

class RepositoryError extends Data.TaggedError('RepositoryError')<{ message: string }> {}

const target = ({ owner, repository }: Repository) => ({ owner, repo: repository })

// Only manage the repository that exists. A missing or renamed one must never
// cause the creation of an empty one under the old name.
const inspect = Effect.fn(function* (repo: Repository) {
  const live = yield* Repos.get(target(repo))
  const name = `${repo.owner}/${repo.repository}`
  if (live.id !== repo.repositoryId || live.full_name !== name || live.name !== repo.repository) {
    return yield* new RepositoryError({ message: `GitHub identity mismatch for ${name}` })
  }
  if (!live.permissions?.admin || live.archived || live.default_branch !== 'main') {
    return yield* new RepositoryError({ message: `${name} requires admin access, an active repo and main as the default branch` })
  }
  if (live.visibility !== 'public' || live.private !== false) {
    return yield* new RepositoryError({ message: `${name} is not public. Visibility is never changed here.` })
  }
  const security = live.security_and_analysis
  return {
    repository: live.name,
    autoMerge: live.allow_auto_merge === true,
    secretScanning: security?.secret_scanning?.status === 'enabled',
    pushProtection: security?.secret_scanning_push_protection?.status === 'enabled',
    privateReporting: (yield* Repos.checkPrivateVulnerabilityReporting(target(repo))).enabled,
  }
})

type Status = Effect.Success<ReturnType<typeof inspect>>
const ready = (s: Status) => s.autoMerge && s.secretScanning && s.pushProtection && s.privateReporting

// GitHub can acknowledge a write before subsequent GETs reflect it. Only
// repeat the confirmation reads. Authentication and identity errors still fail.
const confirmation = { times: 4, schedule: Schedule.exponential('500 millis') }

const configure = Effect.fn(function* (repo: Repository) {
  const api = target(repo)
  const live = yield* inspect(repo)
  if (ready(live)) return live
  if (!live.autoMerge || !live.secretScanning || !live.pushProtection) {
    yield* Repos.update({
      ...api,
      allow_auto_merge: true,
      security_and_analysis: {
        secret_scanning: { status: 'enabled' },
        secret_scanning_push_protection: { status: 'enabled' },
      },
    })
  }
  if (!live.privateReporting) yield* Repos.enablePrivateVulnerabilityReporting(api)
  const verified = yield* inspect(repo).pipe(Effect.repeat({ ...confirmation, until: ready }))
  if (!ready(verified)) {
    return yield* new RepositoryError({
      message: `GitHub did not confirm all settings for ${repo.owner}/${repo.repository}. Check access and reapply.`,
    })
  }
  return verified
})

// The GitHub provider does not expose auto-merge with security_and_analysis or private
// vulnerability reporting. Use the same authenticated GitHub client for all three.
type PublicRepository = Resource<'Infra.PublicRepository', Repository, Status>
const PublicRepository = Resource<PublicRepository>('Infra.PublicRepository', { defaultRemovalPolicy: 'protect' })

const repositoryProvider = Provider.succeed(PublicRepository, {
  read: ({ olds }) => inspect(olds),
  diff: Effect.fn(function* ({ olds, news }) {
    if (!isResolved(news)) return
    if (news.repositoryId !== olds.repositoryId || news.owner !== olds.owner || news.repository !== olds.repository) {
      return { action: 'replace' }
    }
    // Check GitHub even when the saved state says the settings are current.
    if (!ready(yield* inspect(news))) return { action: 'update' }
  }),
  reconcile: ({ news }) => configure(news),
  delete: () => Effect.void,
})

// The native resource compares its saved inputs. Also check GitHub so a rule
// removed or weakened in the UI is repaired by the next apply.
const mainProtected = Effect.fn(function* (props: GitHub.BranchProtectionProps) {
  const rule = yield* Repos.getBranchProtection({
    owner: props.owner, repo: props.repository, branch: props.branch,
  }).pipe(Effect.catchTag('NotFound', () => Effect.undefined))
  if (!rule) return false
  const checks = rule.required_status_checks?.checks ?? []
  const required = props.requiredStatusChecks?.checks ?? []
  const reviews = rule.required_pull_request_reviews
  const bypass = reviews?.bypass_pull_request_allowances
  const hasBypass = bypass?.users?.length || bypass?.teams?.length || bypass?.apps?.length
  const hasChecks = required.every(wanted =>
    checks.some(check => check.context === wanted.context && check.app_id === wanted.appId))
  if (rule.enforce_admins?.enabled && reviews && !hasBypass && hasChecks &&
      !rule.allow_force_pushes?.enabled && !rule.allow_deletions?.enabled) {
    return true
  }

  // GitHub's PUT replaces the whole rule. Never remove stricter requirements
  // in the course of repairing a missing part of the policy.
  const contexts = [...(rule.required_status_checks?.contexts ?? []), ...checks.map(check => check.context)]
  if (rule.required_signatures?.enabled || rule.required_linear_history?.enabled ||
      rule.required_conversation_resolution?.enabled || rule.lock_branch?.enabled ||
      rule.block_creations?.enabled || rule.restrictions || rule.required_status_checks?.strict ||
      reviews?.required_approving_review_count || reviews?.require_code_owner_reviews ||
      reviews?.require_last_push_approval || reviews?.dismiss_stale_reviews || reviews?.dismissal_restrictions ||
      contexts.some(context => !required.some(wanted => wanted.context === context))) {
    return yield* new RepositoryError({
      message: `${props.owner}/${props.repository} has additional main protections. Include them in the policy before applying.`,
    })
  }
  return false
})

const branchProvider = Provider.effect(GitHub.BranchProtection, Effect.gen(function* () {
  const native = yield* Provider.findProvider(GitHub.BranchProtection)
  return {
    ...native,
    diff: Effect.fn(function* (input) {
      const change = yield* native.diff!(input)
      if (change) return change
      if (isResolved(input.news) && !(yield* mainProtected(input.news))) return { action: 'update' }
    }),
    reconcile: Effect.fn(function* (input) {
      // Adoption also calls reconcile. Leave an existing compliant rule intact.
      if (yield* mainProtected(input.news)) {
        const existing = input.output ?? (yield* native.read!({ ...input, olds: input.news }))
        if (existing) return existing
      }
      const attrs = yield* native.reconcile(input)
      const verified = yield* mainProtected(input.news).pipe(Effect.repeat({ ...confirmation, until: ok => ok }))
      if (!verified) {
        return yield* new RepositoryError({ message: 'GitHub did not confirm main protection. Check access and reapply.' })
      }
      return attrs
    }),
  }
}))

// The same for a ruleset that requires checks on main.
const rulesetHolds = Effect.fn(function* (props: GitHub.RulesetProps, rulesetId: number) {
  const live = yield* Repos.getRepoRuleset({
    owner: props.owner, repo: props.repository, ruleset_id: rulesetId,
  }).pipe(Effect.catchTag('NotFound', () => Effect.undefined))
  if (!live) return false
  const required = props.requiredStatusChecks?.checks ?? []
  const rules = live.rules ?? []
  const checks = rules.flatMap(rule => rule.type === 'required_status_checks' ? rule.parameters?.required_status_checks ?? [] : [])
  const refs = live.conditions && 'ref_name' in live.conditions ? live.conditions.ref_name : undefined
  const coversMain = props.conditions?.include?.every(ref => refs?.include?.includes(ref)) && !refs?.exclude?.length
  const hasChecks = required.every(wanted =>
    checks.some(check => check.context === wanted.context && check.integration_id === wanted.integrationId))
  if (live.target === 'branch' && live.enforcement === 'active' && !live.bypass_actors?.length && coversMain && hasChecks) return true

  // An update replaces the whole ruleset. Never drop a rule that somebody added to it.
  if (rules.some(rule => rule.type !== 'required_status_checks') ||
      checks.some(check => !required.some(wanted => wanted.context === check.context))) {
    return yield* new RepositoryError({
      message: `The ruleset "${live.name}" has additional rules. Include them in the policy before applying.`,
    })
  }
  return false
})

const rulesetProvider = Provider.effect(GitHub.Ruleset, Effect.gen(function* () {
  const native = yield* Provider.findProvider(GitHub.Ruleset)
  return {
    ...native,
    diff: Effect.fn(function* (input) {
      const change = yield* native.diff!(input)
      if (change) return change
      if (isResolved(input.news) && input.output && !(yield* rulesetHolds(input.news, input.output.rulesetId))) {
        return { action: 'update' }
      }
    }),
    reconcile: Effect.fn(function* (input) {
      if (input.output && (yield* rulesetHolds(input.news, input.output.rulesetId))) return input.output
      const attrs = yield* native.reconcile(input)
      const verified = yield* rulesetHolds(input.news, attrs.rulesetId).pipe(Effect.repeat({ ...confirmation, until: ok => ok }))
      if (!verified) {
        return yield* new RepositoryError({ message: 'GitHub did not confirm the ruleset. Check access and reapply.' })
      }
      return attrs
    }),
  }
}))

export const githubProviders = Layer.mergeAll(repositoryProvider, branchProvider, rulesetProvider)
  .pipe(Layer.provideMerge(GitHub.providers({ baseUrl: 'github.com' })))

export const publicRepository = Effect.fn(function* (repo: Repository, checks: string[]) {
  const live = yield* inspect(repo).pipe(Effect.orDie)
  const missing = [
    !live.autoMerge && 'auto-merge',
    !live.secretScanning && 'secret scanning',
    !live.pushProtection && 'push protection',
    !live.privateReporting && 'private vulnerability reporting',
  ].filter(Boolean)
  yield* Effect.logInfo(`${repo.owner}/${repo.repository} — ${missing.length
    ? 'enable ' + missing.join(', ')
    : 'auto-merge, scanning, push protection and reporting enabled'}`)
  yield* Effect.logInfo(`Policy for main — require pull requests even for admins, block force pushes and deletion. Require GitHub Actions checks ${checks.join(', ')}.`)
  const managed = yield* PublicRepository('Repository', repo)
  yield* GitHub.BranchProtection('Main', {
    owner: repo.owner,
    repository: repo.repository,
    branch: 'main',
    enforceAdmins: true,
    // GitHub.BranchProtection defaults to forbidding force pushes and deletion.
    requiredPullRequestReviews: { requiredApprovingReviewCount: 0 },
    requiredStatusChecks: { checks: checks.map(context => ({ context, appId: 15368 })) },
  }).pipe(protect())
  return managed
})
