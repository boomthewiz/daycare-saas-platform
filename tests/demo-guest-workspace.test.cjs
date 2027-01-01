/* eslint-disable @typescript-eslint/no-require-imports -- Synthetic database/Auth test harness. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { randomUUID } = require('node:crypto')
const test = require('node:test')
const ts = require('typescript')
const { PGlite } = require('@electric-sql/pglite')

const DEMO = 'https://demo.rejoyceapp.com'
const DB = 'https://edpzfikqquwnfyuqyhxe.supabase.co'
const hash = '$2b$10$'+'a'.repeat(53)

function loadRoute(options = {}) {
  const user = randomUUID(), reservation = randomUUID(), sid = randomUUID()
  const calls = []
  const supabaseAdmin = {
    async rpc(name,args) {
      calls.push([name,args])
      if (name === 'reserve_demo_guest_workspace') return options.reserve || { data: reservation, error: null }
      return options.provision || { data: new Date(Date.now()+30*60*1000).toISOString(), error: null }
    },
    auth: { admin: {
      async createUser(config) {
        calls.push(['create',config])
        return options.create || { data: { user: { id: user } }, error: null }
      },
      async deleteUser(id) { calls.push(['delete',id]) },
    } },
  }
  const imports = {
    'next/server': { NextResponse: { json: (body,{status,headers}) => new Response(JSON.stringify(body), {status,headers}) } },
    'node:crypto': require('node:crypto'),
    'bcryptjs': { hash: async () => hash },
    '@supabase/supabase-js': { createClient(url) {
      assert.equal(url,DB)
      return { auth: { async signInWithPassword(config) {
        calls.push(['signIn',config])
        return options.signIn || { data: { session: { access_token: 'synthetic-access', refresh_token: 'synthetic-refresh' } },error:null }
      } } }
    } },
    '@/lib/demo-environment': { demoDatabaseUrl:DB, isDemoEnvironment:options.demo !== false },
    '@/lib/supabase-admin': { supabaseAdmin },
    '@/lib/device-session-server': { verifiedIdentity: async request => {
      assert.equal(request.headers.get('authorization'),'Bearer synthetic-access')
      return options.identity === false ? null : { user:{id:user}, sessionId:sid }
    } },
  }
  const src = fs.readFileSync('app/api/demo-session/route.ts','utf8')
  const { outputText } = ts.transpileModule(src, { compilerOptions: { module:ts.ModuleKind.CommonJS, esModuleInterop:true } })
  const exports = {}
  vm.runInNewContext(outputText, { exports, require(name) {
    assert.ok(Object.hasOwn(imports,name),name)
    return imports[name]
  }, Request, URL, process: { env: {
    NEXT_PUBLIC_SUPABASE_URL: options.db || DB,
    DEMO_GUEST_SESSIONS_ENABLED: options.flag ?? 'true',
    DEMO_GUEST_PREVIEW_ENABLED: options.previewFlag,
    VERCEL_ENV: options.stage,
    VERCEL_URL: options.deployment,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture',
  } } })
  const post = (headers, selection='role=owner') => exports.POST(new Request(DEMO+'/api/demo-session?'+selection,{
    method:'POST',headers:{ origin:DEMO, 'sec-fetch-site':'same-origin',...headers },
  }))
  return { post,calls,user,reservation,sid }
}

test('only the exact demo backend uses opaque apikey authentication', async () => {
  const code = fs.readFileSync('lib/supabase-admin.ts','utf8')
  const {outputText} = ts.transpileModule(code, {compilerOptions:{module:ts.ModuleKind.CommonJS}})
  const key = 'sb_secret_fixture_only'
  const loads = (url, secret, isDemoEnvironment=true) => {
    let config
    const calls=[]
    vm.runInNewContext(outputText,{exports:{},URL,Headers,Request,process:{env:{NEXT_PUBLIC_SUPABASE_URL:url,SUPABASE_SERVICE_ROLE_KEY:secret}},
      fetch:async (...args)=>{calls.push(args);return new Response()},
      require:(name)=>name==='@supabase/supabase-js' ? {createClient:(url,value,opts)=>{config=opts}} : {demoDatabaseUrl:DB,isDemoEnvironment},
    })
    return { config,calls }
  }
  const d=loads(DB,key)
  await d.config.global.fetch(DB+'/rest/v1/rpc/reserve_demo_guest_workspace',{headers:{apikey:key,authorization:'Bearer '+key}})
  assert.equal(d.calls[0][1].headers.get('apikey'),key)
  assert.equal(d.calls[0][1].headers.has('authorization'),false)
  assert.equal(d.calls[0][1].redirect,'error')
  assert.throws(()=>d.config.global.fetch('https://not-the-demo.invalid/'),/Unexpected demo service destination/)
  await d.config.global.fetch(DB+'/auth/v1/user',{headers:{apikey:key,authorization:'Bearer actual-user-token'}})
  assert.equal(d.calls[1][1].headers.get('authorization'),'Bearer actual-user-token')
  assert.equal(loads(DB,'signed.legacy.fixture').config.global,undefined)
  assert.equal(loads(DB,key,false).config.global,undefined)
  assert.equal(loads('https://production.invalid',key).config.global,undefined)
})

test('guest POST is inert outside the opt-in demo database and rejects browser cross-origin', async () => {
  for (const options of [{demo:false},{db:'https://production.invalid'},{flag:''}]) {
    const h = loadRoute(options)
    assert.equal((await h.post({host:'demo.rejoyceapp.com'})).status,503)
    assert.deepEqual(h.calls,[])
  }
  const h = loadRoute()
  assert.equal((await h.post({origin:'https://not-rejoyce.invalid'})).status,403)
  assert.equal((await h.post({'sec-fetch-site':'same-site'})).status,403)
  assert.deepEqual(h.calls,[])
})

test('hosted preflight only permits the exact explicitly enabled Vercel preview', async () => {
  const deployment = 'fixture-rejoyce-demo.vercel.app'
  for (const opts of [{deployment}, {deployment:'fixture-rejoyce-demo.vercel.app/other',previewFlag:'true'}, {deployment:'example.invalid',previewFlag:'true'}]) {
    const h = loadRoute({stage:'preview',...opts})
    assert.equal((await h.post({origin:'https://'+deployment})).status,503)
    assert.deepEqual(h.calls,[])
  }
  const valid = loadRoute({stage:'preview',deployment,previewFlag:'true'})
  assert.equal((await valid.post()).status,403)
  assert.equal((await valid.post({origin:'https://not-this-preview.vercel.app'})).status,403)
  assert.deepEqual(valid.calls,[])
  assert.equal((await valid.post({origin:'https://'+deployment})).status,200)
  const production = loadRoute({stage:'production',deployment,previewFlag:'true'})
  assert.equal((await production.post({origin:'https://'+deployment})).status,403)
})

test('a role is required and only exact public practice roles are admitted', async () => {
  const h = loadRoute()
  for (const query of ['', 'role=', 'role=Owner', 'role=system_admin', 'role=owner&role=teacher']) {
    assert.equal((await h.post(undefined,query)).status,400)
  }
  assert.deepEqual(h.calls,[])
  for (const role of ['owner','admin','teacher']) {
    const single=loadRoute()
    assert.equal((await single.post(undefined,'role='+role)).status,200)
    assert.equal(single.calls[1][1].app_metadata.rejoyce_demo_role,role)
  }
})

test('only a reserved and verified synthetic Auth user receives per-guest tokens', async () => {
  const h = loadRoute()
  const response = await h.post()
  assert.equal(response.status,200)
  assert.match(response.headers.get('cache-control'),/no-store/)
  assert.deepEqual(Object.keys(await response.clone().json()).sort(),['expiresAt','session'])
  assert.deepEqual((await response.json()).session,{access_token:'synthetic-access',refresh_token:'synthetic-refresh'})
  assert.deepEqual(h.calls.map(([name])=>name),['reserve_demo_guest_workspace','create','signIn','provision_demo_guest_workspace'])
  const created = h.calls[1][1]
  assert.equal(created.email,'guest-'+h.reservation+'@rejoyce-demo.invalid')
  assert.equal(created.email_confirm,true)
  assert.equal(created.app_metadata.rejoyce_demo_guest,true)
  assert.ok(created.password.length>=40)
  assert.equal(h.calls[3][1].p_user,h.user)
  assert.equal(h.calls[3][1].p_session,h.sid)
})

test('bounded admission does not create Auth and ambiguous setup releases no tokens', async () => {
  const exhausted = loadRoute({reserve:{data:null,error:null}})
  assert.equal((await exhausted.post()).status,429)
  assert.deepEqual(exhausted.calls.map(([name])=>name),['reserve_demo_guest_workspace'])
  for (const options of [{identity:false},{provision:{error:{message:'secret provider detail'}}}]) {
    const h = loadRoute(options)
    const response = await h.post()
    assert.equal(response.status,503)
    const payload = await response.json()
    assert.deepEqual(Object.keys(payload),['error'])
    assert.doesNotMatch(payload.error,/secret/)
    assert.deepEqual(h.calls.at(-1),['delete',h.user])
  }
})

test('demo SQL provisions separate tenants and existing device policy rejects expiry', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE ROLE supabase_auth_admin;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz,raw_app_meta_data jsonb);
      CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),created_at timestamptz DEFAULT now(),not_after timestamptz);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT (current_setting('request.jwt.claims',true)::jsonb->>'sub')::uuid$$;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT current_setting('request.jwt.claims',true)::jsonb$$;
      CREATE TABLE public.organizations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text,organization_type text);
      CREATE TABLE public.users(id uuid PRIMARY KEY,organization_id uuid REFERENCES public.organizations(id),full_name text,role text,email text,pin_hash text,
        status text DEFAULT 'active',pin_reset_required boolean DEFAULT false);
      CREATE TABLE public.organization_locations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid REFERENCES public.organizations(id),name text);
      CREATE TABLE public.clients(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid REFERENCES public.organizations(id),first_name text,last_name text);
      CREATE TABLE public.client_locations(organization_id uuid,location_id uuid,client_id uuid);
      
      CREATE TABLE public.staff_locations(organization_id uuid,user_id uuid,location_id uuid);
      CREATE TABLE public.client_care_members(organization_id uuid,client_id uuid,user_id uuid);
      CREATE TABLE public.user_permissions(organization_id uuid,user_id uuid,can_view_attendance bool,can_record_attendance bool,can_correct_attendance bool,
        can_manage_users bool,can_manage_clients bool,can_manage_sessions bool,can_review_sessions bool,can_view_reports bool);
      CREATE TABLE public.tasks(organization_id uuid,client_id uuid,teacher_id uuid,title text,description text,generated_date date,due_at timestamptz);
      CREATE TABLE public.session_types(organization_id uuid,name text,code text,default_duration_minutes integer);
      ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
      GRANT USAGE ON SCHEMA auth TO authenticated;
      GRANT SELECT ON public.clients TO authenticated;
      CREATE FUNCTION public.fixture_org() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT organization_id FROM public.users WHERE id=auth.uid()$$;
      CREATE POLICY fixture_tenant ON public.clients TO authenticated USING(organization_id=public.fixture_org());
    `)
    const existing = fs.readFileSync('supabase/migrations/20260919061400_enforce_pin_session_policy.sql','utf8')
    await db.exec(existing.split('-- RPC guards are appended below')[0])
    await db.exec(`
      CREATE TABLE rejoyce_security.attendance_scopes(organization_id uuid,user_id uuid,branch_id uuid);
      CREATE TABLE rejoyce_security.activity_classes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,branch_id uuid,name text);
      CREATE TABLE rejoyce_security.activity_class_children(organization_id uuid,class_id uuid,child_id uuid);
      CREATE TABLE rejoyce_security.activity_class_staff(organization_id uuid,class_id uuid,user_id uuid);
      CREATE TABLE rejoyce_security.service_model_settings(organization_id uuid,model text,version integer,updated_by uuid,updated_at timestamptz);
      CREATE TABLE rejoyce_security.reporting_settings(organization_id uuid,timezone text,updated_by uuid);
      CREATE TABLE rejoyce_security.scheduling_timezone_settings(organization_id uuid,timezone text,version integer,updated_by uuid,updated_at timestamptz);
    `)
    // Use the real meal and handoff table definitions rather than loosen
    // constraints in this small provisioning/lease fixture.
    await db.exec(`
      ALTER TABLE public.users ADD UNIQUE(id,organization_id);
      ALTER TABLE public.clients ADD UNIQUE(id,organization_id);
      ALTER TABLE public.organization_locations ADD UNIQUE(id,organization_id);
      ALTER TABLE rejoyce_security.activity_classes ADD UNIQUE(id,organization_id);
    `)
    const mealSchema = fs.readFileSync('supabase/migrations/20261116010521_meal_operations_foundation.sql','utf8')
    await db.exec(mealSchema.slice(mealSchema.indexOf('CREATE TABLE'),mealSchema.indexOf('CREATE FUNCTION rejoyce_security.meal_owner')))
    const handoffSchema = fs.readFileSync('supabase/migrations/20261227041418_classroom_handoff_mvp.sql','utf8')
    await db.exec(handoffSchema.slice(handoffSchema.indexOf('CREATE TABLE'),handoffSchema.indexOf('-- Managers have')))
    const snapshotSchema = fs.readFileSync('supabase/migrations/20261227050658_handoff_source_snapshots.sql','utf8')
    await db.exec(snapshotSchema.slice(snapshotSchema.indexOf('ALTER TABLE'),snapshotSchema.indexOf('CREATE FUNCTION rejoyce_security.keep_handoff_source_snapshot')))
    await db.exec(fs.readFileSync('supabase/demo/guest-workspaces.sql','utf8'))
    await assert.rejects(db.query('SELECT public.reserve_demo_guest_workspace()'),{code:'42501'})
    await db.exec(fs.readFileSync('supabase/demo/guest-roles.sql','utf8'))
    await db.exec('UPDATE rejoyce_security.session_policy SET enforced=true;')
    await assert.rejects(db.query('SELECT public.reserve_demo_guest_workspace()'),{code:'42501'})
    await db.exec('UPDATE rejoyce_security.demo_guest_config SET enabled=true;')
    await db.exec('SET ROLE authenticated;')
    await assert.rejects(db.query('SELECT public.reserve_demo_guest_workspace()'),{code:'42501'})
    await assert.rejects(db.query('SELECT public.provision_demo_guest_workspace(NULL,NULL,NULL,NULL)'),{code:'42501'})
    await db.exec('RESET ROLE;')

    async function createFixture(role) {
      const user=randomUUID(), session=randomUUID()
      await db.exec('SET ROLE service_role;')
      const { rows:[{ id }] } = await db.query('SELECT public.reserve_demo_guest_workspace() AS id')
      await db.exec('RESET ROLE;')
      await db.query('INSERT INTO auth.users VALUES ($1,$2,now(),$3::jsonb)',[user,'guest-'+id+'@rejoyce-demo.invalid',JSON.stringify({rejoyce_demo_guest:true,rejoyce_demo_role:role})])
      await db.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[session,user])
      await db.exec('SET ROLE service_role;')
      const { rows:[{ expires }] } = await db.query('SELECT public.provision_demo_guest_workspace($1,$2,$3,$4) AS expires',[id,user,session,hash])
      await assert.rejects(db.query('SELECT public.provision_demo_guest_workspace($1,$2,$3,$4)',[id,user,session,hash]),{code:'42501'})
      await db.exec('RESET ROLE;')
      return {user,session,id,expires}
    }
    const one = await createFixture('owner'), admin = await createFixture('admin'), two = await createFixture('teacher')
    const { rows: profiles } = await db.query("SELECT role FROM public.users WHERE email LIKE 'guest-%' ORDER BY role")
    assert.deepEqual(profiles.map(row => row.role), ['admin','owner','teacher'])
    const { rows:[teacher] } = await db.query('SELECT can_record_attendance,can_manage_users FROM public.user_permissions WHERE user_id=$1',[two.user])
    assert.deepEqual(teacher,{can_record_attendance:true,can_manage_users:false})
    const {rows:[mealGrant]}=await db.query('SELECT plan_meals,record_meals,review_meals FROM rejoyce_security.meal_scopes WHERE user_id=$1',[two.user])
    assert.deepEqual(mealGrant,{plan_meals:false,record_meals:true,review_meals:false})
    const {rows:[adminMealGrant]}=await db.query('SELECT plan_meals,record_meals,review_meals FROM rejoyce_security.meal_scopes WHERE user_id=$1',[admin.user])
    assert.deepEqual(adminMealGrant,{plan_meals:true,record_meals:true,review_meals:true})
    const {rows:[handoff]}=await db.query(`SELECT h.*,p.id AS plan_id,w.sample_staff_id
      FROM rejoyce_security.classroom_handoffs h JOIN rejoyce_security.meal_plans p
        ON p.organization_id=h.organization_id AND p.class_id=h.class_id AND p.branch_id=h.branch_id
      JOIN rejoyce_security.demo_guest_workspaces w ON w.organization_id=h.organization_id`)
    assert.equal(handoff.recipient_id,two.user)
    assert.equal(handoff.sender_id,handoff.sample_staff_id)
    assert.equal(handoff.acknowledged_at,null)
    assert.equal(handoff.source_snapshot.taskSourcesAvailable,false)
    assert.deepEqual(handoff.source_snapshot.items.map(i=>[i.kind,i.id,i.state]),[['meal',handoff.plan_id,'plan_due']])
    assert.equal((await db.query('SELECT id FROM rejoyce_security.meal_records')).rows.length,0)
    assert.equal((await db.query('SELECT id FROM rejoyce_security.meal_participation')).rows.length,0)
    assert.equal((await db.query('SELECT id FROM rejoyce_security.meal_plans')).rows.length,3)
    const { rows:[adminGrants] } = await db.query('SELECT can_correct_attendance,can_manage_clients FROM public.user_permissions WHERE user_id=$1',[admin.user])
    assert.deepEqual(adminGrants,{can_correct_attendance:true,can_manage_clients:true})
    assert.equal((await db.query('SELECT 1 FROM public.tasks WHERE teacher_id=$1',[two.user])).rows.length,2)
    assert.ok(new Date(one.expires).getTime()-Date.now()<=30*60*1000)
    const { rows:[count] } = await db.query("SELECT count(*)::int AS count FROM rejoyce_security.activity_classes WHERE name='Sunshine Classroom'")
    assert.equal(count.count,3)
    const { rows:[staff] } = await db.query("SELECT count(*)::int count FROM rejoyce_security.demo_guest_workspaces w JOIN public.users u ON u.id=w.sample_staff_id AND u.organization_id=w.organization_id LEFT JOIN auth.users a ON a.id=u.id WHERE u.role IN ('teacher','owner') AND u.email IS NULL AND u.pin_hash IS NULL AND a.id IS NULL")
    assert.equal(staff.count, 3, 'the sample staff cannot sign in')
    const { rows:[types] } = await db.query("SELECT count(*)::int count FROM public.session_types WHERE code='play'")
    assert.equal(types.count, 3, 'each guest can schedule a sample activity')
    for (const guest of [one,admin,two]) {
      await db.query("SELECT set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:guest.user,session_id:guest.session})])
      await db.exec('SET ROLE authenticated;')
      const { rows } = await db.query('SELECT organization_id FROM public.clients ORDER BY first_name')
      assert.equal(rows.length,2)
      assert.equal(rows[0].organization_id,rows[1].organization_id)
      guest.visibleTenant=rows[0].organization_id
      await db.exec('RESET ROLE;')
    }
    assert.notEqual(one.visibleTenant,two.visibleTenant)
    const alternate=randomUUID()
    await db.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[alternate,two.user])
    await assert.rejects(db.query("INSERT INTO public.device_sessions VALUES($1,$2,now(),now(),now()+interval '99 minutes')",
      [alternate,two.user]),{code:'42501'})
    await db.query("UPDATE public.device_sessions SET unlocked_until=clock_timestamp()+interval '99 minutes' WHERE session_id=$1",[two.session])
    const { rows:[cap] } = await db.query('SELECT unlocked_until<=not_after AS locked FROM public.device_sessions JOIN auth.sessions ON id=session_id WHERE session_id=$1',[two.session])
    assert.equal(cap.locked,true)
    await db.query("UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id=$1",[two.session])
    await db.exec('SET ROLE authenticated;')
    assert.equal((await db.query('SELECT id FROM public.clients')).rows.length,0)
    await db.exec('RESET ROLE;')
    const { rows:[ended] } = await db.query("SELECT public.manage_device_session($1,$2,'activity') AS state",[two.user,two.session])
    assert.equal(ended.state.state,'full_login')
    await db.exec("INSERT INTO rejoyce_security.demo_guest_workspaces(requested_at) SELECT clock_timestamp() FROM generate_series(1,9);")
    assert.equal((await db.query('SELECT public.reserve_demo_guest_workspace() AS res')).rows[0].res,null)
  } finally { await db.close() }
})
