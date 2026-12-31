import * as Cloudflare from '@alchemy.run/cloudflare'
import * as Alchemy from 'alchemy'
import * as Effect from 'effect/Effect'
import { accessSync } from 'node:fs'

const assets = { notFoundHandling: '404-page' } as const

export default Alchemy.Stack(
  'bloodpact',
  // Each release adds one immutable version. The private infrastructure stack
  // owns the parent Worker, domain, and credentials across releases.
  { providers: Cloudflare.providers(), state: Alchemy.inMemoryState() },
  Effect.gen(function* () {
    if ((yield* Alchemy.AlchemyContext).dev) {
      const site = yield* Cloudflare.Website.StaticSite('www', {
        command: 'node dev.ts build',
        outdir: 'dist',
        memo: false,
        assets,
        dev: { host: '127.0.0.1', port: 4750, strictPort: true },
      })
      return { url: site.url }
    }

    // Publish the same files that passed the browser tests. The deploy job
    // runs no generator, package scripts or build tools with its credential.
    for (const file of ['index.html', '404.html', '_headers']) accessSync('dist/' + file)
    const release = yield* Cloudflare.Worker('Release', {
      version: { parent: 'bloodpact-www', traffic: 100, tag: process.env.GITHUB_SHA },
      assets: { directory: 'dist', ...assets },
    })
    return { version: release.versionId, deployment: release.deploymentId }
  }),
)
