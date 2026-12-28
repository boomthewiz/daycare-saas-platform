/* eslint-disable @typescript-eslint/no-require-imports -- VM-isolated Next.js proxy fixture. */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
function load(source, env, imports = {}) {
  const exports = {}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(source, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
    { exports, URL, process: { env }, require: name => {
      if (!Object.hasOwn(imports, name)) throw new Error(`Unhandled test import: ${name}`)
      return imports[name]
    } })
  return exports
}
function handler(env) {
  const settings = load('lib/demo-environment.ts', env)
  const resourcePaths = load('lib/director-resources.ts', env)
  const searchPolicy = load('lib/public-search.ts', env, { './director-resources': resourcePaths })
  const response = (body, options = {}) => ({ body, ...options, headers: new Map(Object.entries(options.headers || {})) })
  const NextResponse = Object.assign(function(body, options) { return response(body, options) }, { next: () => response(null, { status: 200 }), json: response, redirect: location => response(null, { status: 307, location }) })
  const { proxy } = load('proxy.ts', env, {
    'next/server': { NextResponse },
    '@/lib/demo-environment': settings,
    '@/lib/public-search': searchPolicy,
  })
  return request => proxy({
    ...request,
    headers: new Headers({ host: request.nextUrl.hostname || 'demo.rejoyceapp.com' }),
  })
}
test('demo fails closed when pointed at a different database', () => {
  const proxy = handler({ NEXT_PUBLIC_SITE_URL: 'https://demo.rejoyceapp.com', NEXT_PUBLIC_SUPABASE_URL: 'https://production.invalid' })
  assert.equal(proxy({ nextUrl: { pathname: '/dashboard' } }).status, 503)
})
test('demo blocks outbound/account/billing routes and marks normal pages noindex', () => {
  const proxy = handler({ NEXT_PUBLIC_SITE_URL: 'https://demo.rejoyceapp.com', NEXT_PUBLIC_SUPABASE_URL: 'https://edpzfikqquwnfyuqyhxe.supabase.co' })
  for (const pathname of ['/api/email-login', '/api/invite-user', '/api/organization-signup', '/api/create-subscription', '/api/webhook', '/api/account-password', '/onboarding-owner']) {
    assert.equal(proxy({ nextUrl: { pathname } }).status, 403, pathname)
  }
  const result = proxy({ nextUrl: { pathname: '/dashboard' } })
  assert.equal(result.status, 200)
  assert.match(result.headers.get('X-Robots-Tag'), /noindex/)
})
test('production is unaffected even if a request supplies the demo hostname', () => {
  const proxy = handler({ NEXT_PUBLIC_SITE_URL: 'https://www.rejoyceapp.com' })
  assert.equal(proxy({ nextUrl: { pathname: '/api/invite-user', hostname: 'demo.rejoyceapp.com' } }).status, 200)
})

test('only the isolated demo root redirects to the welcome login', () => {
  const nextUrl = new URL('https://demo.rejoyceapp.com/?old=1')
  nextUrl.clone = () => new URL(nextUrl)
  const demo = handler({ NEXT_PUBLIC_SITE_URL: 'https://demo.rejoyceapp.com', NEXT_PUBLIC_SUPABASE_URL: 'https://edpzfikqquwnfyuqyhxe.supabase.co' })
  const response = demo({ nextUrl })
  assert.equal(response.status, 307)
  assert.equal(response.location.href, 'https://demo.rejoyceapp.com/login')
  assert.match(response.headers.get('X-Robots-Tag'), /noindex/)
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
  assert.equal(demo({ nextUrl: new URL('https://demo.rejoyceapp.com/login') }).status, 200)
  const production = handler({ NEXT_PUBLIC_SITE_URL: 'https://www.rejoyceapp.com' })
  assert.equal(production({ nextUrl }).status, 200)
  const misconfigured = handler({ NEXT_PUBLIC_SITE_URL: 'https://demo.rejoyceapp.com', NEXT_PUBLIC_SUPABASE_URL: 'https://production.invalid' })
  assert.equal(misconfigured({ nextUrl }).status, 503)
})

test('demo does not expose marketing sitemaps or hide its noindex directive from crawlers', () => {
  const demo = handler({ NEXT_PUBLIC_SITE_URL: 'https://demo.rejoyceapp.com', NEXT_PUBLIC_SUPABASE_URL: 'https://edpzfikqquwnfyuqyhxe.supabase.co' })
  const sitemap = demo({ nextUrl: { pathname: '/sitemap.xml', hostname: 'www.rejoyceapp.com' } })
  assert.equal(sitemap.status, 404)
  assert.match(sitemap.headers.get('X-Robots-Tag'), /noindex/)
  const robots = demo({ nextUrl: { pathname: '/robots.txt' } })
  assert.match(robots.body, /Allow: \//)
  assert.doesNotMatch(robots.body, /Sitemap|Disallow/i)
})


test('new public director resources and PDF downloads retain demo noindex even for a primary-host header', () => {
  const env = { NEXT_PUBLIC_SITE_URL: 'https://demo.rejoyceapp.com', NEXT_PUBLIC_SUPABASE_URL: 'https://edpzfikqquwnfyuqyhxe.supabase.co' }
  const demo = handler(env)
  const { directorResourcePaths, directorResources } = load('lib/director-resources.ts', env)
  for (const pathname of [...directorResourcePaths, ...Object.values(directorResources).map(resource => resource.pdfPath)]) {
    const result = demo({ nextUrl: { pathname, hostname: 'www.rejoyceapp.com' } })
    assert.equal(result.status, 200, pathname)
    assert.match(result.headers.get('X-Robots-Tag'), /noindex/, pathname)
  }
})
