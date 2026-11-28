'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createGate}=require('../executors/auto-continue');
function fixture(fn){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-gate-'));try{fn(dir);}finally{fs.rmSync(dir,{recursive:true,force:true});}}
test('disabled by default, does not write state',()=>fixture(dir=>{
 const gate=createGate({dir,env:{}});gate.record('a','failed');assert.equal(gate.canClaim(),true);assert.deepEqual(fs.readdirSync(dir),[]);
}));
test('successful preauthorized tasks bounded and persisted',()=>fixture(dir=>{
 const env={CODEX_BRIDGE_AUTOCONTINUE:'1',CODEX_BRIDGE_AUTOCONTINUE_MAX:'2'};
 const gate=createGate({dir,env});gate.record('a','succeeded');gate.record('a','succeeded');
 assert.equal(gate.status().count,1);assert.equal(gate.canClaim(),true);
 const restarted=createGate({dir,env});restarted.record('b','succeeded');
 assert.equal(restarted.canClaim(),false);assert.equal(createGate({dir,env}).status().count,2);
}));
test('failure is recorded without blocking later queued work',()=>fixture(dir=>{
 const env={CODEX_BRIDGE_AUTOCONTINUE:'1'};
 createGate({dir,env}).record('a','failed');
 const restarted=createGate({dir,env});
 assert.equal(restarted.status().count,1);
 assert.equal(restarted.canClaim(),true);
}));
test('migrates a legacy failure block but preserves the task cap',()=>fixture(dir=>{
 const env={CODEX_BRIDGE_AUTOCONTINUE:'1',CODEX_BRIDGE_AUTOCONTINUE_MAX:'3'};
 fs.writeFileSync(path.join(dir,'autocontinue-state.json'),JSON.stringify({version:1,count:1,blocked:true,lastTaskId:'a'}));
 const resumed=createGate({dir,env});
 assert.equal(resumed.canClaim(),true);
 assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'autocontinue-state.json'),'utf8')).blocked,false);
 resumed.record('b','failed');resumed.record('c','failed');
 assert.equal(resumed.canClaim(),false);
}));
test('corrupt state fails closed',()=>fixture(dir=>{
 fs.writeFileSync(path.join(dir,'autocontinue-state.json'),'{broken');
 assert.equal(createGate({dir,env:{CODEX_BRIDGE_AUTOCONTINUE:'1'}}).canClaim(),false);
}));
