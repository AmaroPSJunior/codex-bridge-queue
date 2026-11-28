'use strict';
const crypto=require('node:crypto');
function fail(code){const e=new Error(code);e.code=code;throw e;}
function validate(p){
 if(!p||typeof p!=='object'||Array.isArray(p))fail('invalid_input');
 const allowed={
  'android.browser.inspect':['action'],
  'android.browser.open':['action','url'],
  'android.browser.back':['action'],
  'android.browser.tap':['action','x','y'],
  'android.browser.scroll':['action','direction']
 };
 const keys=Object.keys(p),shape=allowed[p.action];
 if(!shape||keys.some(k=>!shape.includes(k))||shape.some(k=>!keys.includes(k)))fail('invalid_input');
 if(p.action==='android.browser.open'){
  if(typeof p.url!=='string'||p.url.length>2048)fail('invalid_url');
  let u;try{u=new URL(p.url);}catch{fail('invalid_url');}
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password||p.url.includes("'")||/[\u0000-\u001f\u007f]/.test(p.url))fail('invalid_url');
  p={...p,url:u.href};
 }
 if(p.action==='android.browser.tap'&&(!Number.isSafeInteger(p.x)||!Number.isSafeInteger(p.y)||p.x<0||p.y<0))fail('invalid_coordinates');
 if(p.action==='android.browser.scroll'&&!['up','down'].includes(p.direction))fail('invalid_direction');
 return p;
}
function parseAttrs(s){
 const out={};for(const m of s.matchAll(/([\w-]+)="([^"]*)"/g))out[m[1]]=m[2]
  .replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
 return out;
}
async function execute(payload,options,run){
 const results=[];let workspaceReleased=true;
 try{
  const p=validate(payload);
  async function adb(args,timeout=15000,outputLimit=65536){
   const r=await run({command:'adb',args,cwd:'.',timeout_ms:timeout,max_output_bytes:outputLimit},{...options,progress:args.some(x=>x==='cat'||x==='dumpsys')?undefined:options.progress,nonInterruptible:true});
   let parsed;try{parsed=JSON.parse(r.stdout);}catch{fail('adb_failed');}
   workspaceReleased=workspaceReleased&&parsed.workspaceReleased===true;
   const info=r.commandResult||{};
   results.push({exit_code:info.exit_code??null,error_code:info.error_code??null,started_at:info.started_at??null,completed_at:info.completed_at??null});
   if(r.code!==0||parsed.status!=='completed')fail('adb_failed');
   return info.stdout||'';
  }
  const list=await adb(['devices','-l']);
  const found=[...list.matchAll(/^((?:\d{1,3}\.){3}\d{1,3}:\d+)\s+device\b.*$/gm)];
  if(found.length!==1)fail(found.length?'multiple_devices':'device_unavailable');
  const target=found[0][1],parts=target.split(':'),port=Number(parts[1]),ip=parts[0].split('.').map(Number);
  if(ip.length!==4||ip.some(x=>x<0||x>255)||!Number.isInteger(port)||port<1||port>65535||!(ip[0]===10||ip[0]===192&&ip[1]===168||ip[0]===172&&ip[1]>=16&&ip[1]<=31))fail('device_unavailable');
  const model=(await adb(['-s',target,'shell','getprop','ro.product.model'])).trim();
  if(model!=='2311DRK48G')fail('device_identity_mismatch');
  async function requireChromeForeground(){
   const state=await adb(['-s',target,'shell','dumpsys','activity','activities'],15000,524288);
   const foreground=state.split(/\r?\n/).some(line=>(line.includes('mResumedActivity')||line.includes('topResumedActivity'))&&line.includes('com.android.chrome/'));
   if(!foreground)fail('chrome_not_foreground');
  }
  if(p.action==='android.browser.inspect'){
   await requireChromeForeground();
   const chrome=(await adb(['-s',target,'shell','pm','path','com.android.chrome'])).trim();
   if(!/^package:\/data\/app\//.test(chrome))fail('chrome_unavailable');
   const temp='/sdcard/codex-bridge-'+crypto.randomUUID()+'.xml';
   await adb(['-s',target,'shell','uiautomator','dump',temp],20000);
   let xml='',cleanupFailed=false;
   try{xml=await adb(['-s',target,'shell','cat',temp],15000,524288);}
   finally{try{await adb(['-s',target,'shell','rm','-f',temp]);}catch{cleanupFailed=true;workspaceReleased=false;}}
   if(cleanupFailed)fail('cleanup_uncertain');
   const nodes=[];
   for(const m of xml.matchAll(/<node\b([^>]*)\/?\s*>/g)){
    const a=parseAttrs(m[1]);if(a.password==='true'||a['visible-to-user']==='false')continue;
    const label=(a.text||a['content-desc']||'').trim();
    if(label)nodes.push({text:label.slice(0,240),bounds:a.bounds||null});
    if(nodes.length>=100)break;
   }
   return complete(JSON.stringify({model,browser:'com.android.chrome',visible_elements:nodes}),results,workspaceReleased);
  }
  if(p.action==='android.browser.open'){
   const installed=(await adb(['-s',target,'shell','pm','path','com.android.chrome'])).trim();
   if(!/^package:\/data\/app\//.test(installed))fail('chrome_unavailable');
   await adb(['-s',target,'shell','am','start','-a','android.intent.action.VIEW','-d',`'${p.url}'`,'-p','com.android.chrome']);
  }else if(p.action==='android.browser.back'){
   await requireChromeForeground();
   await adb(['-s',target,'shell','input','keyevent','4']);
  }else{
   await requireChromeForeground();
   const size=(await adb(['-s',target,'shell','wm','size'])).match(/(?:Physical|Override) size:\s*(\d+)x(\d+)/);
   if(!size)fail('screen_size_unavailable');
   const width=Number(size[1]),height=Number(size[2]);
   if(p.action==='android.browser.tap'){
    if(p.x>=width||p.y>=height)fail('invalid_coordinates');
    await adb(['-s',target,'shell','input','tap',String(p.x),String(p.y)]);
   }else{
    const x=Math.floor(width/2),mid=Math.floor(height/2),delta=Math.max(120,Math.floor(height/4));
    const y1=p.direction==='down'?mid-delta:mid+delta,y2=p.direction==='down'?mid+delta:mid-delta;
    await adb(['-s',target,'shell','input','swipe',String(x),String(y1),String(x),String(y2),'350']);
   }
  }
  return complete(JSON.stringify({model,browser:'com.android.chrome',action:p.action,completed:true}),results,workspaceReleased);
 }catch(e){
  const code=['invalid_input','invalid_url','invalid_coordinates','invalid_direction','multiple_devices','device_unavailable','device_identity_mismatch','chrome_unavailable','screen_size_unavailable','chrome_not_foreground','cleanup_uncertain','adb_failed'].includes(e.code)?e.code:'browser_action_failed';
  return {code:1,executionMode:'command',commandResult:{exit_code:null,stdout:'',stderr:'',error_code:code,steps:results},stdout:JSON.stringify({status:'failed',answer:'',error:code,workspaceReleased}),stderr:''};
 }
}
function complete(answer,steps,released){
 const first=steps[0]||{},last=steps[steps.length-1]||{};
 const result={exit_code:0,stdout:answer,stderr:'',error_code:null,started_at:first.started_at||new Date().toISOString(),completed_at:last.completed_at||new Date().toISOString(),steps};
 return {code:0,executionMode:'command',commandResult:result,stdout:JSON.stringify({status:'completed',answer,error:null,workspaceReleased:released}),stderr:''};
}
module.exports={validate,execute};
