/* eslint-disable @typescript-eslint/no-require-imports -- Deterministic verified snapshot tests. */
const {test}=require("node:test")
const assert=require("node:assert/strict")
const {retainVerifiedSnapshot,transientReadFailure}=require("./helpers/load-ts.cjs")("lib/verified-snapshot.ts")
test("identical verified data keeps its actual reference while meaningful changes replace it",()=>{
 const previous={rows:[{id:1,completed:false}],page:0}
 assert.equal(retainVerifiedSnapshot(previous,{rows:[{id:1,completed:false}],page:0}),previous)
 const changed={rows:[{id:1,completed:true}],page:0}
 assert.equal(retainVerifiedSnapshot(previous,changed),changed)
})
test("transient read outages never include explicit access denial",()=>{
 for(const status of [0,500,502,503,504])assert.equal(transientReadFailure(status),true)
 for(const status of [400,401,403,404,409,429,undefined])assert.equal(transientReadFailure(status),false)
 for(const code of ["42501","28000","28P01","PGRST301","PGRST302","PGRST303"])assert.equal(transientReadFailure(503,code),false)
})
