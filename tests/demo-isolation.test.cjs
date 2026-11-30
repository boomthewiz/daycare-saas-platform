const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
function load(source, env, imports = {}) {
  const exports = {}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(source, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
    { exports, process: { env }, require: name => imports[name] })
  return exports
}
function handler(env) {
  const settings = load('lib/demo-environment.ts', env)
  const response = (body, options = {}) => ({ body, ...options, headers: new Map(Object.entries(options.headers || {})) })
  const NextResponse = Object.assign(function(body, options) { return response(body, options) }, { next: () => response(null, { status: 200 }), json: response })
  return load('proxy.ts', env, { 'next/server': { NextResponse }, '@/lib/demo-environment': settings }).proxy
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
