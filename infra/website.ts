import * as Cloudflare from '@alchemy.run/cloudflare'
import * as GitHub from '@alchemy.run/github'
import * as Alchemy from 'alchemy'
import * as Output from 'alchemy/Output'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { repo, website } from './settings.ts'
import { state } from './state.ts'

// Create the Worker and the one token that can publish it, and leave that token in the website's GitHub environment.
// Stack and resource names identify what is live. Renaming one replaces it.
export default Alchemy.Stack(
  'BloodpactWebsite',
  {
    providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers({ baseUrl: 'github.com' })),
    state,
  },
  Effect.gen(function* () {
    const production = yield* GitHub.Environment.ref('Production', { stack: 'BloodpactGitHub', stage: 'production' })
    const { accountId } = yield* yield* Cloudflare.CloudflareEnvironment

    // A new Worker serves only a 404 until the first release from main.
    const worker = yield* Cloudflare.Worker('Website', {
      name: website.name,
      domain: website.domain,
      workersDev: false,
      assets: { directory: 'empty', notFoundHandling: '404-page' },
    })
    const token = yield* Cloudflare.ApiToken.AccountApiToken('Publisher', {
      name: website.name + '-production',
      accountId,
      policies: [{
        effect: 'allow',
        permissionGroups: ['Individual Workers Editor'],
        resources: worker.workerId.pipe(Output.map(id => ({
          [`com.cloudflare.api.account.${accountId}`]: {
            [`com.cloudflare.edge.worker.script.${id}`]: '*',
          },
        }))),
      }],
    })

    const target = { owner: repo.owner, repository: repo.repository, environment: production.name }
    yield* GitHub.Variable('Account', { ...target, name: 'CLOUDFLARE_ACCOUNT_ID', value: accountId })
    yield* GitHub.Secret('PublisherSecret', { ...target, name: 'CLOUDFLARE_API_TOKEN', value: token.value })
    return { url: worker.url, environment: production.name }
  }),
)
