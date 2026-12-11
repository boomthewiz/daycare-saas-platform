/* eslint-disable @typescript-eslint/no-require-imports -- Node CommonJS route harness. */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const userId = '00000000-0000-4000-8000-000000000001'
const sessionId = '00000000-0000-4000-8000-000000000002'
const token = 'verified.' + Buffer.from(JSON.stringify({ sub: userId, session_id: sessionId })).toString('base64url') + '.signature'
const status = state => ({ state, canSetPin: true })

function load(route, options = {}) {
  const calls = []
  const states = [...(options.states || [status('locked'), status('unlocked')])]
  const admin = {
    auth: { getUser: async value => {
      calls.push(['verify', value])
      return options.auth || { data: { user: { id: userId, is_anonymous: false } }, error: null }
    } },
    rpc: async (name, args) => {
      calls.push([name, args])
      if (name === 'manage_device_session') return { data: states.shift() || status('locked'), error: options.stateError || null }
      return options.limit || { data: [{ allowed: true, retry_after: 0, attempt_id: 'attempt' }], error: null }
    },
    from: table => {
      calls.push(['from', table])
      const q = {}
      for (const method of ['select','eq','insert','delete']) q[method] = (...args) => { calls.push([method,...args]); return q }
      q.single = async () => ({ data: options.profile === undefined ? { id: userId, status: 'active', pin_hash: 'secret', pin_reset_required: false } : options.profile, error: null })
      q.then = (resolve, reject) => Promise.resolve({ error: table === 'email_login_challenges' ? options.challengeError || null : null }).then(resolve, reject)
      return q
    },
  }
  const cache = new Map()
  function compile(file) {
    if (cache.has(file)) return cache.get(file)
    const filename = path.resolve(__dirname, '..', file)
    const mod = new Module(filename, module)
    mod.filename = filename; mod.paths = module.paths
    mod.require = name => name === 'fixture-fetch' ? async (url, init) => { calls.push(['password-update', url, init]); return { ok: options.updateOk !== false } } : name === '@/lib/supabase-admin' ? { supabaseAdmin: admin }
      : name === '@/lib/device-session-server' ? compile('lib/device-session-server.ts')
      : name === 'bcryptjs' ? { compare: async () => { calls.push(['compare']); return options.matches !== false } }
      : name === '@supabase/supabase-js' ? { createClient: () => ({ auth: { signOut: async args => { calls.push(['auth-sign-out', args]); return { error: null } }, signInWithPassword: async args => { calls.push(['password', args]); return options.passwordAuth || { data: { user: { id: userId }, session: { access_token: token, refresh_token: 'refresh' } }, error: null } }, signInWithOtp: async args => { calls.push(['email', args]); return { error: options.emailError || null } }, verifyOtp: async args => { calls.push(['otp', args]); return options.otp || { data: { user: { id: userId }, session: { access_token: token, refresh_token: 'refresh' } }, error: null } } } }) }
      : require(name)
    mod._compile("const fetch = require('fixture-fetch');\n" + ts.transpileModule(fs.readFileSync(filename,'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText, filename)
    cache.set(file, mod.exports)
    return mod.exports
  }
  return { ...compile('app/api/' + route + '/route.ts'), calls }
}
const req = (body, bearer = token) => new Request('https://www.rejoyceapp.com/api/device-session', {
  method: body === undefined ? 'GET' : 'POST', headers: { ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}), 'Content-Type':'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
})

test('password login uses Auth-verified identity and the existing device proof gate', async () => {
  for (const state of ['unlocked', 'setup']) {
    const h = load('password-login', { states: [status(state)] })
    const response = await h.POST(req({ email: ' Person@Example.invalid ', password: 'a synthetic password', userId: 'victim', sessionId: 'victim' }))
    assert.equal(response.status, 200)
    assert.equal((await response.json()).state, state)
    assert.deepEqual(h.calls.find(c => c[0] === 'password')[1], { email: 'person@example.invalid', password: 'a synthetic password' })
    const trust = h.calls.find(c => c[0] === 'manage_device_session')[1]
    assert.equal(trust.p_user_id, userId)
    assert.equal(trust.p_session_id, sessionId)
    assert.equal(trust.p_action, 'complete_email')
    assert.match(trust.p_proof_hash, /^[a-f0-9]{64}$/)
    assert.ok(h.calls.findIndex(c => c[0] === 'password') < h.calls.findIndex(c => c[0] === 'insert'))
    assert.equal(h.calls.some(c => c[0] === 'email'), false)
  }
})

test('a demo guest cannot use password sign-in to issue another trusted device', async () => {
  const h = load('password-login', { auth: { data: { user: { id: userId, app_metadata: { rejoyce_demo_guest: true } } }, error: null } })
  const response = await h.POST(req({ email: 'guest@example.invalid', password: 'synthetic password' }))
  assert.equal(response.status,401)
  assert.equal((await response.json()).session,undefined)
  assert.equal(h.calls.some(c => c[0] === 'insert' || c[0] === 'manage_device_session'),false)
  assert.deepEqual(h.calls.find(c => c[0] === 'auth-sign-out')[1],{scope:'local'})
})

test('invalid password, inactive account and missing proof never return password session tokens', async () => {
  for (const options of [
    { passwordAuth: { data: { user: null, session: null }, error: { message: 'private auth detail' } } },
    { states: [status('inactive')] }, { states: [status('full_login')] }, { challengeError: {} },
    { auth: { data: { user: { id: 'other' } }, error: null } },
  ]) {
    const h = load('password-login', options)
    const response = await h.POST(req({ email: 'person@example.invalid', password: 'synthetic password' }))
    assert.ok([401, 503].includes(response.status))
    const body = await response.json()
    assert.equal(body.session, undefined)
    assert.doesNotMatch(JSON.stringify(body), /private auth detail/)
    if (options.passwordAuth) assert.equal(h.calls.some(c => c[0] === 'insert'), false)
  }
})

test('password login rejects malformed inputs and fails closed when rate limited', async () => {
  for (const password of [null, '', 123, 'x'.repeat(1025)]) {
    const h = load('password-login')
    assert.equal((await h.POST(req({ email: 'person@example.invalid', password }))).status, 400)
    assert.equal(h.calls.length, 0)
  }
  for (const limit of [{ data: [{ allowed: false, retry_after: 35 }], error: null }, { data: null, error: {} }]) {
    const h = load('password-login', { limit })
    const response = await h.POST(req({ email: 'person@example.invalid', password: 'synthetic password' }))
    assert.equal(response.status, limit.data ? 429 : 503)
    if (limit.data) assert.equal(response.headers.get('retry-after'), '35')
    assert.equal(h.calls.some(c => c[0] === 'password'), false)
  }
})

test('password Auth rate limits and outages stay recoverable without exposing provider details', async () => {
  for (const [statusCode, code, expected] of [[429, 'over_request_rate_limit', 429], [504, 'unexpected_failure', 503], [400, 'invalid_credentials', 401]]) {
    const h = load('password-login', { passwordAuth: { data: { user: null, session: null }, error: { status: statusCode, code, message: 'private provider detail' } } })
    const response = await h.POST(req({ email: 'person@example.invalid', password: 'synthetic password' }))
    assert.equal(response.status, expected)
    assert.doesNotMatch(JSON.stringify(await response.json()), /private provider detail/)
    assert.equal(h.calls.some(c => c[0] === 'insert'), false)
    if (expected === 429) assert.equal(response.headers.get('retry-after'), '60')
  }
})

test('password changes require a recently unlocked verified account', async () => {
  for (const state of ['locked', 'inactive', 'full_login', 'setup']) {
    const h = load('account-password', { states: [status(state)] })
    assert.equal((await h.POST(req({ password: 'synthetic password' }))).status, 401)
    assert.equal(h.calls.some(c => c[0] === 'password-update'), false)
  }
  const stale = load('account-password', { states: [{ state: 'unlocked', canSetPin: false }] })
  assert.equal((await stale.POST(req({ password: 'synthetic password' }))).status, 401)
  const missing = load('account-password')
  assert.equal((await missing.POST(req({ password: 'synthetic password' }, null))).status, 401)
})

test('password updates reject weak and oversized Unicode passwords, use only the caller token and report failures', async () => {
  for (const password of ['short', 'é'.repeat(37)]) {
    const h = load('account-password', { states: [status('unlocked')] })
    assert.equal((await h.POST(req({ password }))).status, 400)
    assert.equal(h.calls.some(c => c[0] === 'password-update'), false)
  }
  const h = load('account-password', { states: [status('unlocked')] })
  assert.equal((await h.POST(req({ password: 'synthetic password', userId: 'victim' }))).status, 200)
  const update = h.calls.find(c => c[0] === 'password-update')
  assert.equal(update[2].headers.Authorization, 'Bearer ' + token)
  assert.deepEqual(JSON.parse(update[2].body), { password: 'synthetic password' })
  const failed = load('account-password', { states: [status('unlocked')], updateOk: false })
  assert.equal((await failed.POST(req({ password: 'synthetic password' }))).status, 400)
})

test('missing, invalid, anonymous and mismatched bearer identities cannot manage sessions', async () => {
  for (const options of [{ bearer: null }, { auth: { data: { user: null }, error: {} } },
    { auth: { data: { user: { id: 'other' } }, error: null } },
    { auth: { data: { user: { id: userId, is_anonymous: true } }, error: null } }]) {
    const h = load('device-session', options)
    assert.equal((await h.POST(req({action:'unlock',pin:'1234'}, options.bearer === null ? null : token))).status,401)
    assert.equal(h.calls.some(c=>c[0]==='manage_device_session'),false)
  }
})
test('untrusted or expired devices cannot use a PIN to create full authentication', async () => {
  const h=load('device-session',{states:[status('full_login')]})
  assert.equal((await h.POST(req({action:'unlock',pin:'1234'}))).status,401)
  assert.equal(h.calls.some(c=>['compare','reserve_pin_login_attempt'].includes(c[0])),false)
})
test('correct PIN unlocks only the verified session and releases only its own attempt', async () => {
  const h=load('device-session')
  const r=await h.POST(req({action:'unlock',pin:'1234',userId:'victim',sessionId:'victim'}))
  assert.equal(r.status,200); assert.equal((await r.json()).state,'unlocked')
  assert.equal(r.headers.get('cache-control'),'private, no-store')
  const changes=h.calls.filter(c=>c[0]==='manage_device_session')
  assert.equal(changes[1][1].p_action,'unlock')
  for(const c of changes) { assert.equal(c[1].p_user_id,userId); assert.equal(c[1].p_session_id,sessionId) }
  assert.ok(h.calls.some(c=>c[0]==='eq'&&c[1]==='id'&&c[2]==='attempt'))
  assert.equal(h.calls.some(c=>c[0]==='generateLink'),false)
})
test('incorrect PIN consumes its reservation and never unlocks', async () => {
  const h=load('device-session',{matches:false})
  assert.equal((await h.POST(req({action:'unlock',pin:'9999'}))).status,401)
  assert.equal(h.calls.some(c=>c[0]==='delete'),false)
  assert.equal(h.calls.filter(c=>c[0]==='manage_device_session').length,1)
})
test('parallel-admission limiter blocks before PIN comparison and exposes retry timing', async () => {
  const h=load('device-session',{limit:{data:[{allowed:false,retry_after:899}],error:null}})
  const r=await h.POST(req({action:'unlock',pin:'1234'}))
  assert.equal(r.status,429); assert.equal(r.headers.get('retry-after'),'899')
  assert.equal(h.calls.some(c=>c[0]==='compare'),false)
})
test('limiter failure cannot fall through to credential validation', async () => {
  for(const limit of [{data:null,error:{}},{data:[],error:null},{data:[{allowed:true,retry_after:0}],error:null}]) {
    const h=load('device-session',{limit})
    assert.equal((await h.POST(req({action:'unlock',pin:'1234'}))).status,503)
    assert.equal(h.calls.some(c=>c[0]==='compare'),false)
  }
})
test('deadline crossing during PIN verification still requires full login', async () => {
  const h=load('device-session',{states:[status('locked'),status('full_login')]})
  assert.equal((await (await h.POST(req({action:'unlock',pin:'1234'}))).json()).state,'full_login')
  assert.equal(h.calls.some(c=>c[0]==='delete'),false)
})
test('status polling never records activity or PIN use', async () => {
  const h=load('device-session')
  await h.GET(req())
  assert.ok(h.calls.filter(c=>c[0]==='manage_device_session').every(c=>c[1].p_action==='status'))
})
test('unknown operations are rejected before database access', async () => {
  const h=load('device-session')
  assert.equal((await h.POST(req({action:'reset_full_auth'}))).status,400)
  assert.deepEqual(h.calls,[])
})
test('legacy email-link completion is rejected by the public device-session endpoint', async () => {
  const h=load('device-session')
  assert.equal((await h.POST(req({action:'complete_email',proof:'a'.repeat(64)}))).status,400)
  assert.deepEqual(h.calls,[])
})
test('email login requests one-time codes without signup or link redirects', async () => {
  const h=load('email-login')
  const r=await h.POST(req({email:'person@example.invalid'}))
  assert.deepEqual(await r.json(),{success:true})
  const sent=h.calls.find(c=>c[0]==='email')[1]
  assert.deepEqual(sent.options,{shouldCreateUser:false})
  assert.equal(h.calls.some(c=>c[0]==='insert'),false)
  assert.equal(h.calls.some(c=>c[0]==='delete'),false)
})

test('Supabase templates contain OTPs and no email links', () => {
  const login = fs.readFileSync(path.resolve(__dirname, '../supabase/templates/email-otp.html'), 'utf8')
  const signup = fs.readFileSync(path.resolve(__dirname, '../supabase/templates/confirm-signup.html'), 'utf8')
  for (const template of [login, signup]) {
    assert.match(template, /{{ \.Token }}/)
    assert.doesNotMatch(template, /ConfirmationURL|href\s*=/i)
  }
  assert.equal(fs.existsSync(path.resolve(__dirname, '../supabase/templates/magic-link.html')), false)
  assert.equal(fs.existsSync(path.resolve(__dirname, '../app/auth/confirm/page.tsx')), false)
})

test('unknown emails get the same public response without sending a code', async () => {
  const h=load('email-login',{profile:null})
  assert.deepEqual(await (await h.POST(req({email:'nobody@example.invalid'}))).json(),{success:true})
  assert.equal(h.calls.some(c=>c[0]==='email'),false)
})


test('email code establishes trust only for the Auth-verified session', async () => {
  const h = load('email-login/verify', { states: [status('unlocked')] })
  const response = await h.POST(req({email:' Person@Example.invalid ', code:'123456', userId:'victim', sessionId:'victim'}))
  assert.equal(response.status,200)
  assert.equal(response.headers.get('cache-control'),'private, no-store')
  assert.deepEqual(await response.json(), {state:'unlocked',hasOrganization:false,session:{access_token:token,refresh_token:'refresh'}})
  assert.deepEqual(h.calls.find(c=>c[0]==='otp')[1],{email:'person@example.invalid',token:'123456',type:'email'})
  const trust = h.calls.find(c=>c[0]==='manage_device_session')[1]
  assert.equal(trust.p_user_id,userId); assert.equal(trust.p_session_id,sessionId)
  assert.equal(trust.p_action,'complete_email')
  assert.match(trust.p_proof_hash,/^[a-f0-9]{64}$/)
  assert.ok(h.calls.findIndex(c=>c[0]==='otp') < h.calls.findIndex(c=>c[0]==='insert'))
  assert.ok(h.calls.some(c=>c[0]==='eq'&&c[1]==='id'&&c[2]==='attempt'))
})

test('invalid, expired or replayed email codes never establish trust or return tokens', async () => {
  const h=load('email-login/verify',{otp:{data:{user:null,session:null},error:{message:'Expired'}}})
  const response=await h.POST(req({email:'person@example.invalid',code:'12345678'}))
  assert.equal(response.status,401)
  assert.equal((await response.json()).session,undefined)
  assert.equal(h.calls.some(c=>['insert','manage_device_session','delete'].includes(c[0])),false)
})

test('email OTP cannot bypass admission limits, malformed limits or missing proof storage', async () => {
  for (const limit of [{data:[{allowed:false,retry_after:500}],error:null}, {data:null,error:{}}, {data:[{allowed:true,retry_after:0}],error:null}]) {
    const h=load('email-login/verify',{limit})
    const response=await h.POST(req({email:'person@example.invalid',code:'12345678'}))
    assert.equal(response.status,limit.data?.[0]?.allowed===false?429:503)
    assert.equal(h.calls.some(c=>c[0]==='otp'),false)
  }
  const h=load('email-login/verify',{challengeError:{message:'Unavailable'}})
  assert.equal((await h.POST(req({email:'person@example.invalid',code:'12345678'}))).status,503)
  assert.equal(h.calls.some(c=>c[0]==='manage_device_session'),false)
})

test('inactive accounts or denied trust never receive session tokens', async () => {
  for (const state of ['inactive','full_login','locked']) {
    const h=load('email-login/verify',{states:[status(state)]})
    const response=await h.POST(req({email:'person@example.invalid',code:'12345678'}))
    assert.equal(response.status,401); assert.equal((await response.json()).session,undefined)
  }
})

test('malformed email codes are rejected before authentication work', async () => {
  for(const code of ['1234','1234567','123456789','abcdefgh',123456]) {
    const h=load('email-login/verify')
    assert.equal((await h.POST(req({email:'person@example.invalid',code}))).status,400)
    assert.deepEqual(h.calls,[])
  }
})


test('previously issued eight-digit codes still reach Auth during rollout', async () => {
  const h=load('email-login/verify',{states:[status('unlocked')]})
  assert.equal((await h.POST(req({email:'person@example.invalid',code:'12345678'}))).status,200)
  assert.equal(h.calls.find(c=>c[0]==='otp')[1].token,'12345678')
})

test('verified first-time email sign-in returns required setup before workspace access', async () => {
  const h=load('email-login/verify',{states:[status('setup')]})
  const response=await h.POST(req({email:'new@example.invalid',code:'123456'}))
  assert.equal(response.status,200)
  assert.equal((await response.json()).state,'setup')
})


test('email login limiter returns a retryable response with its retry timing', async () => {
  const h=load('email-login',{limit:{data:[{allowed:false,retry_after:37}],error:null}})
  const response=await h.POST(req({email:'person@example.invalid'}))
  assert.equal(response.status,429)
  assert.equal(response.headers.get('retry-after'),'37')
  assert.deepEqual(await response.json(),{error:'Please wait before requesting another code.'})
  assert.equal(h.calls.some(c=>c[0]==='email'),false)
})

test('Supabase email OTP cooldown returns its remaining time without creating link proofs', async () => {
  const h=load('email-login',{emailError:{code:'over_email_send_rate_limit',message:'Retry after 49 seconds'}})
  const response=await h.POST(req({email:'person@example.invalid'}))
  assert.equal(response.status,429)
  assert.equal(response.headers.get('retry-after'),'49')
  assert.deepEqual(await response.json(),{error:'Please wait before requesting another code.'})
  assert.equal(h.calls.some(c=>c[0]==='insert'||c[0]==='delete'),false)
})

test('unexpected email provider errors remain service failures', async () => {
  const h=load('email-login',{emailError:{code:'unexpected_auth_error',message:'private provider details'}})
  const response=await h.POST(req({email:'person@example.invalid'}))
  assert.equal(response.status,503)
  assert.deepEqual(await response.json(),{error:'Unable to send a code right now. Please try again shortly.'})
})


test('status and non-PIN actions use one atomic ownership-checked RPC', async () => {
  for (const action of ['status', 'activity', 'lock', 'logout']) {
    const h = load('device-session', { states: [status(action === 'logout' ? 'full_login' : 'locked')] })
    const response = action === 'status' ? await h.GET(req()) : await h.POST(req({ action, userId: 'victim', sessionId: 'victim' }))
    assert.equal(response.status, action === 'logout' ? 401 : 200)
    const calls = h.calls.filter(c => c[0] === 'manage_device_session')
    assert.equal(calls.length, 1)
    assert.equal(calls[0][1].p_action, action)
    assert.equal(calls[0][1].p_user_id, userId)
    assert.equal(calls[0][1].p_session_id, sessionId)
  }
})
