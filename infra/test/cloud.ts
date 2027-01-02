// Stand in for GitHub and Cloudflare. Every Node process of the tests loads this. No request leaves the process.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { cloudflareAccount, repo, website } from '../settings.ts'

const file = join(homedir(), 'cloud.json')
const github = `/repos/${repo.owner}/${repo.repository}`
const cloudflare = '/client/v4/accounts/' + cloudflareAccount
const ok = (result: unknown) => Response.json({ success: true, errors: [], messages: [], result, result_info: { page: 1, total_pages: 1 } })

async function simulate(request: Request) {
  const { origin, pathname } = new URL(request.url)
  // Alchemy looks for a newer version of itself before it plans.
  if (origin === 'https://registry.npmjs.org') return Response.json({})
  const text = await request.clone().text()
  const json = () => JSON.parse(text)
  // From here to the reply nothing waits, so that requests made side by side keep each other's changes.
  const state = JSON.parse(readFileSync(file, 'utf8'))
  const reply = (route: string) => {
    if (request.method !== 'GET') state.writes.push(route)
    const response = origin === 'https://api.github.com' ? onGitHub(route, state, json) : onCloudflare(route, state, json)
    assert.ok(response, 'Unexpected request: ' + origin + ' ' + route)
    writeFileSync(file, JSON.stringify(state))
    return response
  }
  if (origin === 'https://api.github.com') {
    assert.match(request.headers.get('authorization') ?? '', /^(Bearer|token) from-gh$/)
    assert.ok(pathname.startsWith(github), 'Another repository: ' + pathname)
    return reply((request.method + ' ' + pathname.slice(github.length)).trim())
  }
  assert.equal(origin, 'https://api.cloudflare.com')
  assert.equal(request.headers.get('authorization'), 'Bearer from-bloodpact')
  return reply(request.method + ' ' + pathname.replace(cloudflare, ''))
}

function onGitHub(route: string, state: any, json: () => any) {
  const [, verb, place, rest = ''] = route.match(/^(\w+) \/environments\/([\w-]+)(\/.*)?$/) ?? []
  if (place) {
    const env = state.environments[place] ??= { policies: [], secrets: {}, variables: {} }
    switch (verb + ' ' + rest) {
      case 'PUT ':
        env.policy = json().deployment_branch_policy
        return Response.json({ id: 1, name: place, html_url: 'https://github.com/' + place })
      case 'GET /deployment-branch-policies':
        return Response.json({ total_count: env.policies.length, branch_policies: env.policies })
      case 'POST /deployment-branch-policies':
        env.policies.push({ id: 1, ...json() })
        return Response.json(env.policies.at(-1))
      case 'GET /secrets/public-key':
        return Response.json({ key_id: '1', key: 'L/gbmE1gLxXCLpXFAHMPbXUy6nhPLhZ7tOgxyGjD0lU=' })
      case 'PUT /secrets/CLOUDFLARE_API_TOKEN':
        env.secrets.CLOUDFLARE_API_TOKEN = true
        return new Response(null, { status: 201 })
      case 'GET /variables/CLOUDFLARE_ACCOUNT_ID':
        return env.variables.CLOUDFLARE_ACCOUNT_ID
          ? Response.json({ name: 'CLOUDFLARE_ACCOUNT_ID', value: env.variables.CLOUDFLARE_ACCOUNT_ID })
          : Response.json({ message: 'Not Found' }, { status: 404 })
      case 'POST /variables':
        env.variables[json().name] = json().value
        return new Response(null, { status: 201 })
    }
    return
  }
  switch (route) {
    case 'GET':
      return Response.json(state.repo)
    case 'PATCH':
      Object.assign(state.repo, json())
      return Response.json(state.repo)
    case 'GET /private-vulnerability-reporting':
      if (state.reporting && state.staleReads > 0) {
        state.staleReads--
        return Response.json({ enabled: false })
      }
      return Response.json({ enabled: state.reporting })
    case 'PUT /private-vulnerability-reporting':
      if (!state.rejectReporting) state.reporting = true
      return new Response(null, { status: 204 })
    case 'GET /rulesets':
      return Response.json(state.ruleset ? [state.ruleset] : [])
    case 'GET /rulesets/7':
      return state.ruleset ? Response.json(state.ruleset) : Response.json({ message: 'Not Found' }, { status: 404 })
    case 'POST /rulesets':
    case 'PUT /rulesets/7':
      state.ruleset = { id: 7, ...json() }
      return Response.json(state.ruleset)
    case 'GET /branches/main/protection':
      return state.rule ? Response.json(state.rule) : Response.json({ message: 'Unprotected' }, { status: 404 })
    case 'PUT /branches/main/protection': {
      const rule = json()
      state.rule = {
        url: 'https://api.github.com/rule',
        enforce_admins: { enabled: rule.enforce_admins },
        allow_force_pushes: { enabled: rule.allow_force_pushes },
        allow_deletions: { enabled: rule.allow_deletions },
        required_pull_request_reviews: rule.required_pull_request_reviews,
        required_status_checks: rule.required_status_checks ?? undefined,
      }
      return Response.json(state.rule)
    }
  }
}

function onCloudflare(route: string, state: any, json: () => any) {
  const [, verb, name, rest = ''] = route.match(/^(\w+) \/workers\/scripts\/([\w-]+)(\/.*)?$/) ?? []
  if (name) {
    const worker = state.workers[name]
    if (!worker && verb === 'GET') {
      const errors = [{ code: 10007, message: 'This Worker does not exist on your account.' }]
      return Response.json({ success: false, errors, messages: [], result: null }, { status: 404 })
    }
    switch (verb + ' ' + rest) {
      case 'POST /assets-upload-session':
        return ok({ buckets: [], jwt: 'uploaded' })
      case 'PUT ':
        state.workers[name] = { tag: name.padEnd(32, '0') }
        return ok({ id: name, tag: state.workers[name].tag })
      case 'GET /settings':
        return ok({ tags: [] })
      case 'GET /deployments':
        return ok({ deployments: [] })
      case 'GET /subdomain':
        return ok({ enabled: worker.enabled ?? true, previews_enabled: worker.previews_enabled ?? true })
      case 'POST /subdomain':
        Object.assign(worker, json())
        return ok(json())
    }
    return
  }
  switch (route) {
    case 'GET /client/v4/zones':
      return ok([{ id: 'zone', name: website.domain, status: 'active', account: { id: cloudflareAccount } }])
    case 'GET /workers/domains':
      return ok([])
    case 'PUT /workers/domains':
      state.workers[json().service].domain = json().hostname
      return ok({ id: 'domain', hostname: json().hostname, service: json().service, zone_id: 'zone' })
    case 'POST /tokens':
      state.tokens.push(json())
      return ok({ id: 'token-' + state.tokens.length, ...json(), status: 'active', value: 'publisher-of-' + json().name })
  }
}

// Report an unexpected request at once. Both SDKs retry network failures.
globalThis.fetch = (input, init) => simulate(new Request(input, init)).catch((error) => {
  console.error(error)
  process.exit(1)
})
