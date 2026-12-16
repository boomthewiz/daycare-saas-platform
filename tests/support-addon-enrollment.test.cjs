/* eslint-disable @typescript-eslint/no-require-imports -- Isolated synthetic PostgreSQL. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {createClinicalDatabase,ids,actor}=require('./helpers/clinical-access-db.cjs')
const dbMigration=fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261216032000_support_addon_enrollment.sql'),'utf8')
async function staff(db,aal='aal2'){
 await actor(db)
 await db.query("SELECT set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:ids.owner,session_id:ids.device,role:'authenticated',aal})])
}
const lookup=async(db)=>(await db.query('SELECT public.support_addon_context($1,$2,1) v',[ids.org,'CASE-123'])).rows[0].v
const mutate=async(db,action='grant',version=0,days=30,org=ids.org)=>(await db.query('SELECT public.set_support_addon_grant($1,$2,$3,$4,$5,$6,1) v',[org,action,days,version,'CASE-123',action==='grant'?'pilot':'ended'])).rows[0].v
const caps=async(db)=>(await db.query('SELECT public.effective_capabilities() v')).rows[0].v
const access=async(db)=>(await db.query('SELECT public.clinical_program_access($1) v',[ids.client])).rows[0].v
async function setup(){
 const db=await createClinicalDatabase()
 await db.exec('RESET ROLE');await db.exec(dbMigration)
 return db
}

test('only an unlocked MFA support administrator can issue time-bounded, audited exact-center ABA grants',async()=>{
 const db=await setup();try{
  await staff(db)
  await assert.rejects(mutate(db),/Support access/)
  await db.exec(`RESET ROLE; UPDATE auth.sessions SET aal='aal2' WHERE id='${ids.device}';
    INSERT INTO rejoyce_security.support_workforce VALUES('${ids.owner}','billing',true,1)`)
  await staff(db);await assert.rejects(mutate(db),/management unavailable/)
  await db.exec(`RESET ROLE;UPDATE rejoyce_security.support_workforce SET role='administrator' WHERE user_id='${ids.owner}'`)
  await staff(db,'aal1');await assert.rejects(mutate(db),/MFA/)
  await staff(db);assert.equal((await lookup(db)).enabled,false)
  await assert.rejects(mutate(db,'grant',0,91),/duration/)
  await assert.rejects(mutate(db,'grant',0,30,'00000000-0000-0000-0000-000000000000'),/management unavailable/)
  const issued=await mutate(db)
  assert.equal(issued.manualOn,true);assert.equal(issued.version,1);assert.equal(issued.enabled,true)
  assert.equal((await caps(db)).clinical,false,'no individual authorization is created by a center grant')
  assert.equal((await access(db)).read,false)
  await assert.rejects(mutate(db,'grant',0,30),/changed/)
  await assert.rejects(db.query('TABLE rejoyce_security.organization_addon_grants'),/permission denied/)
  await db.exec('RESET ROLE')
  let audit=(await db.query('SELECT organization_id,actor_id,action,ticket,reason FROM rejoyce_security.addon_support_audit')).rows
  assert.deepEqual(audit,[{organization_id:ids.org,actor_id:ids.owner,action:'grant',ticket:'CASE-123',reason:'pilot'}])
  await assert.rejects(db.exec('DELETE FROM rejoyce_security.addon_support_audit'),/append-only/)
 }finally{await db.close()}
})

test('clinical authorization requires center plus individual approval; expiry and revocation preserve records and independent enrollment',async()=>{
 const db=await setup();try{
  await db.exec(`UPDATE auth.sessions SET aal='aal2' WHERE id='${ids.device}';
   INSERT INTO rejoyce_security.support_workforce VALUES('${ids.owner}','administrator',true,1);
   INSERT INTO rejoyce_security.clinical_program_grants VALUES('${ids.org}','${ids.owner}',true,true,1)`)
  await staff(db);assert.equal((await access(db)).read,false);assert.equal((await caps(db)).clinical,false)
  await mutate(db);assert.equal((await access(db)).read,true);assert.equal((await caps(db)).clinical,true)
  await db.query('INSERT INTO public.client_targets(organization_id,client_id,title) VALUES($1,$2,$3)',[ids.org,ids.client,'Synthetic goal'])
  await db.exec("RESET ROLE; UPDATE rejoyce_security.organization_addon_grants SET expires_at=now()-interval '1 second'")
  await staff(db);assert.equal((await access(db)).read,false);assert.equal((await caps(db)).clinical,false)
  assert.equal((await db.query('SELECT id FROM public.client_targets')).rows.length,0)
  await mutate(db,'grant',1)
  const revoked=await mutate(db,'revoke',2,null)
  assert.equal(revoked.enabled,false);assert.equal((await caps(db)).clinical,false)
  await db.exec(`RESET ROLE; UPDATE rejoyce_security.clinical_modules SET enabled=true WHERE organization_id='${ids.org}'`)
  await staff(db);assert.equal((await caps(db)).clinical,true)
  await mutate(db,'grant',3)
  const legacy=await mutate(db,'revoke',4,null)
  assert.equal(legacy.manualOn,false);assert.equal(legacy.enabled,true)
  assert.equal((await db.query('SELECT title FROM public.client_targets')).rows[0].title,'Synthetic goal')
 }finally{await db.close()}
})
