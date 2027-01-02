import * as GitHub from '@alchemy.run/github'
import { adopt } from 'alchemy/AdoptPolicy'
import * as Alchemy from 'alchemy'
import * as Effect from 'effect/Effect'
import { githubProviders, publicRepository } from './repository.ts'
import { attribution, checks, repo, website } from './settings.ts'
import { state } from './state.ts'

export default Alchemy.Stack(
  'BloodpactGitHub',
  { providers: githubProviders, state },
  Effect.gen(function* () {
    yield* publicRepository(repo, checks)
    // GitHub identifies a ruleset by its name, so take over the one that is there.
    yield* GitHub.Ruleset('Attribution', {
      owner: repo.owner,
      repository: repo.repository,
      name: attribution.name,
      conditions: { include: ['refs/heads/main'] },
      requiredStatusChecks: { checks: [{ context: attribution.check, integrationId: 15368 }] },
    }).pipe(adopt(true))
    const production = yield* GitHub.Environment('Production', {
      owner: repo.owner,
      repository: repo.repository,
      name: website.environment,
      deploymentBranchPolicy: { customBranchPolicies: ['main'] },
    })
    return { environment: production.htmlUrl }
  }),
)
