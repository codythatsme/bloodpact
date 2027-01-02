import { homedir } from 'node:os'
import { join } from 'node:path'

// Pinned by number. A renamed or replaced repository must never receive these settings.
export const repo = { owner: 'codythatsme', repository: 'bloodpact', repositoryId: 1512289218 }

// GitHub Actions jobs that every pull request reports. Branch protection requires the first list.
// The attribution check has a ruleset of its own.
export const checks = ['Check website']
export const attribution = { name: 'Require commit attribution checks', check: 'Check commit attribution' }

export const cloudflareAccount = 'f1ee45cf1a7adbd421b1541588d23216'

// The login in Bloodpact with the administrative Cloudflare token.
export const provisioner = 'Bloodpact Cloudflare provisioner'

export const website = { name: 'bloodpact-www', domain: 'bloodpact.tech', environment: 'www-production' }

// Every secret the website workflow uses, with the stack that sets it.
export const secrets: Record<string, Record<string, string>> = {
  'www-production': { CLOUDFLARE_API_TOKEN: 'website' },
}

// Alchemy's record of what it manages, with the publishing token. Every checkout on this machine shares it.
export const stateDirectory = join(homedir(), '.local/state/bloodpact-infra')
