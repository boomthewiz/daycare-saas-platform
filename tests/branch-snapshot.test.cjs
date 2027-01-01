/* eslint-disable @typescript-eslint/no-require-imports -- Synthetic branch state-machine tests. */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {normalizeBranchRows,verifiedBranchSnapshot,failedBranchSnapshot,chooseVerifiedBranch,branchInputsVerified,branchListKey}=require('./helpers/load-ts.cjs')('lib/branch-snapshot.ts')
const key='tenant-user', north={id:'north',name:'North',active:true},south={id:'south',name:'South',active:true}
test('known branches retain explicit selection and identical verified snapshot',()=>{
 const first=verifiedBranchSnapshot(key,null,'north',[north,south])
 assert.equal(first.status,'verified');assert.equal(first.label,'North')
 assert.equal(verifiedBranchSnapshot(key,first,null,[{...north},{...south}]),first)
 assert.equal(branchInputsVerified(first,key,['north']),true)
 assert.equal(branchInputsVerified(first,'foreign',['north']),false)
 assert.equal(branchInputsVerified(first,key,['missing']),false)
 assert.equal(verifiedBranchSnapshot(key,null,null,[]).label,'All branches')
})
test('transient branch failure is read-only, denied/foreign and malformed do not expose prior metadata',()=>{
 const first=verifiedBranchSnapshot(key,null,'north',[north,south])
 const stale=failedBranchSnapshot(key,first,503)
 assert.equal(stale.status,'stale');assert.equal(stale.label,'North');assert.equal(stale.selected,'north');assert.equal(branchListKey(stale),branchListKey(first))
 assert.equal(branchInputsVerified(stale,key,['north']),false);assert.equal(chooseVerifiedBranch(stale,''),null)
 for(const [status,code] of [[403,'42501'],[401,null],[503,'42501'],[400,null]]){
  const denied=failedBranchSnapshot(key,stale,status,code)
  assert.equal(denied.status,'denied');assert.equal(denied.label,null);assert.deepEqual(denied.branches,[])
  assert.equal(branchInputsVerified(denied,key,[]),false)
 }
 assert.equal(failedBranchSnapshot('foreign',first,503).status,'denied')
 assert.equal(normalizeBranchRows(null),null);assert.equal(normalizeBranchRows([north,{...north}]),null)
})
test('confirmed branch revocation blocks selection until a deliberate available branch or All choice',()=>{
 const first=verifiedBranchSnapshot(key,null,'north',[north,south])
 for(const rows of [[south],[{...north,active:false},south]]){
  const revoked=verifiedBranchSnapshot(key,first,null,rows)
  assert.equal(revoked.status,'selection_required');assert.equal(revoked.selected,'north');assert.equal(revoked.label,null)
  assert.equal(branchInputsVerified(revoked,key,[]),false)
  assert.equal(chooseVerifiedBranch(revoked,'north'),null)
  assert.equal(verifiedBranchSnapshot(key,revoked,null,[north,south]).status,'selection_required','restored availability still requires deliberate selection')
  assert.equal(chooseVerifiedBranch(revoked,'south').label,'South')
  const all=chooseVerifiedBranch(revoked,'');assert.equal(all.status,'verified');assert.equal(all.label,'All branches')
  assert.notEqual(branchListKey(revoked),branchListKey(first))
  assert.equal(branchInputsVerified(all,key,['south'],true,branchListKey(first)),false)
 }
 assert.equal(verifiedBranchSnapshot(key,null,'unknown',[south]).status,'selection_required')
 const renamed=verifiedBranchSnapshot(key,first,null,[{...north,name:'Renamed'},south])
 assert.equal(renamed.label,'Renamed');assert.equal(branchListKey(renamed),branchListKey(first))
})
