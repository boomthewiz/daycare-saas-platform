/* eslint-disable @typescript-eslint/no-require-imports -- Isolated synthetic PostgreSQL. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {createClinicalDatabase,ids,actor}=require('./helpers/clinical-access-db.cjs')
const ddl=name=>fs.readFileSync(path.join(__dirname,'../supabase/migrations',name),'utf8')
const catalog=async db=>(await db.query('SELECT public.owner_addon_catalog() v')).rows[0].v

test('ABA catalog is unlocked-owner-only, center-scoped, expiry-aware, and unavailable on the isolated demo database',async()=>{
 const db=await createClinicalDatabase()
 try{
  await db.exec('RESET ROLE')
  await db.exec(ddl('20261216032000_support_addon_enrollment.sql'))
  await db.exec(ddl('20261217224000_owner_addon_catalog.sql'))
  await db.query('INSERT INTO rejoyce_security.clinical_modules VALUES($1,true,1)',[ids.foreignOrg])
  await actor(db);assert.deepEqual(await catalog(db),{abaEnabled:false},'foreign enrollment does not cross tenants')
  await db.exec('RESET ROLE')
  await db.query("INSERT INTO rejoyce_security.organization_addon_grants VALUES($1,'aba','support',true,now()+interval '1 day',1)",[ids.org])
  await actor(db);assert.deepEqual(await catalog(db),{abaEnabled:true})
  assert.equal((await db.query('SELECT public.effective_capabilities() v')).rows[0].v.clinical,false)
  await db.exec('RESET ROLE')
  await db.query("UPDATE rejoyce_security.organization_addon_grants SET expires_at=now()-interval '1 minute' WHERE organization_id=$1",[ids.org])
  await actor(db);assert.deepEqual(await catalog(db),{abaEnabled:false})
  await actor(db,ids.staff,ids.staffDevice);assert.equal(await catalog(db),null)
  await db.exec('RESET ROLE')
  await db.query("UPDATE public.users SET role='admin' WHERE id=$1",[ids.staff])
  await actor(db,ids.staff,ids.staffDevice);assert.equal(await catalog(db),null)
  await actor(db,ids.owner,'00000000-0000-4000-8000-000000000000');assert.equal(await catalog(db),null)
  await db.exec('RESET ROLE; SET ROLE anon')
  await assert.rejects(catalog(db),/permission denied/)
  await db.exec('RESET ROLE; SET ROLE service_role')
  await assert.rejects(catalog(db),/permission denied/)
  await db.exec('RESET ROLE; CREATE TABLE rejoyce_security.demo_guest_config(singleton boolean)')
  await actor(db);assert.equal(await catalog(db),null)
 }finally{await db.close()}
})
