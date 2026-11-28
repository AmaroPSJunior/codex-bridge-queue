'use strict';
const crypto=require('node:crypto');
const CHATGPT_PACKAGE='com.openai.chatgpt';
function fail(code){const e=new Error(code);e.code=code;throw e;}
function validate(p){
 if(!p||typeof p!=='object'||Array.isArray(p))fail('invalid_input');
 const allowed={
  'android.browser.inspect':['action'],
  'android.browser.open':['action','url'],
  'android.browser.read':['action','url'],
  'android.app.return_chatgpt':['action'],
  'android.browser.back':['action'],
  'android.browser.tap':['action','x','y'],
  'android.browser.scroll':['action','direction'],
  'android.browser.input':['action','text','key'],
  'android.termux.run_amaro':['action']
 };
 const keys=Object.keys(p),shape=allowed[p.action];
 const required=p.action==='android.browser.input'?['action']:shape;
 if(!shape||keys.some(k=>!shape.includes(k))||required.some(k=>!keys.includes(k)))fail('invalid_input');
 if(['android.browser.open','android.browser.read'].includes(p.action)){
  if(typeof p.url!=='string'||p.url.length>2048)fail('invalid_url');
  let u;try{u=new URL(p.url);}catch{fail('invalid_url');}
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password||p.url.includes("'")||/[\u0000-\u001f\u007f]/.test(p.url))fail('invalid_url');
  p={...p,url:u.href};
 }
 if(p.action==='android.browser.tap'&&(!Number.isSafeInteger(p.x)||!Number.isSafeInteger(p.y)||p.x<0||p.y<0))fail('invalid_coordinates');
 if(p.action==='android.browser.scroll'&&!['up','down'].includes(p.direction))fail('invalid_direction');
 if(p.action==='android.browser.input'){
  if(Object.hasOwn(p,'text')&&(typeof p.text!=='string'||p.text.length>4000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(p.text)))fail('invalid_text');
  if(Object.hasOwn(p,'key')&&!['Enter','Tab','Escape','Backspace','Delete','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown','Space'].includes(p.key))fail('invalid_key');
  if(!Object.hasOwn(p,'text')&&!Object.hasOwn(p,'key')||p.text===''&&!p.key)fail('invalid_input');
 }
 return p;
}
function parseAttrs(s){
 const out={};for(const m of s.matchAll(/([\w-]+)="([^"]*)"/g))out[m[1]]=m[2]
  .replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
 return out;
}
function connectCdp(url){
 const WS=require('ws');
 return new Promise((resolve,reject)=>{
  const ws=new WS(url,{handshakeTimeout:5000,perMessageDeflate:false,maxPayload:1048576});
  const pending=new Map();let nextId=1,closed=false;
  const failPending=error=>{for(const item of pending.values()){clearTimeout(item.timer);item.reject(error);}pending.clear();};
  ws.on('message',data=>{
   let message;try{message=JSON.parse(data.toString());}catch{return;}
   const item=pending.get(message.id);if(!item)return;
   pending.delete(message.id);clearTimeout(item.timer);
   if(message.error)item.reject(new Error('devtools_protocol_error'));else item.resolve(message.result);
  });
  ws.once('open',()=>{
   ws.on('close',()=>{closed=true;failPending(new Error('devtools_closed'));});
   ws.on('error',()=>{if(!closed)failPending(new Error('devtools_closed'));});
   resolve({send(method,params={}){
    if(closed)return Promise.reject(new Error('devtools_closed'));
    const id=nextId++;
    return new Promise((res,rej)=>{
     const timer=setTimeout(()=>{pending.delete(id);rej(new Error('devtools_timeout'));},5000);
     pending.set(id,{resolve:res,reject:rej,timer});
     try{ws.send(JSON.stringify({id,method,params}),error=>{if(error){pending.delete(id);clearTimeout(timer);rej(new Error('devtools_send_failed'));}});}
     catch{pending.delete(id);clearTimeout(timer);rej(new Error('devtools_send_failed'));}
    });
   },close(){closed=true;failPending(new Error('devtools_closed'));try{ws.close();}catch{}}});
  });
  ws.once('error',()=>reject(new Error('devtools_unavailable')));
  const timer=setTimeout(()=>{try{ws.terminate();}catch{}reject(new Error('devtools_timeout'));},6000);
  ws.once('open',()=>clearTimeout(timer));
 });
}
async function withVisibleChrome(adb,visit){
 let port=null,clients=[],value=null,error=null,cleanupFailed=false;
 try{
  const forwarded=await adb(['forward','tcp:0','localabstract:chrome_devtools_remote']);
  port=Number(forwarded.trim().split(/\s+/).at(-1));
  if(!Number.isInteger(port)||port<1||port>65535)fail('devtools_unavailable');
  const response=await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(5000)});
  if(!response.ok)fail('devtools_unavailable');
  const targets=await response.json();
  const pages=Array.isArray(targets)?targets.filter(t=>t&&t.type==='page'&&typeof t.webSocketDebuggerUrl==='string'&&/^https?:/.test(String(t.url||''))):[];
  if(!pages.length)fail('browser_page_unavailable');
  if(pages.length>8)fail('too_many_browser_tabs');
  const visible=[];
  for(const page of pages){
   let socket;
   try{
    const devtools=new URL(page.webSocketDebuggerUrl);
    if(!['ws:','wss:'].includes(devtools.protocol)||!/^\/devtools\/page\/[A-Za-z0-9_-]+$/.test(devtools.pathname))continue;
    socket=await connectCdp('ws://127.0.0.1:'+port+devtools.pathname);clients.push(socket);
    const state=await socket.send('Runtime.evaluate',{expression:'document.visibilityState',returnByValue:true});
    if(state?.result?.value==='visible')visible.push({page,socket});
   }catch{}
  }
  if(visible.length!==1)fail(visible.length?'ambiguous_browser_tab':'browser_page_unavailable');
  value=await visit(visible[0].socket,visible[0].page);
 }catch(e){error=e;}
 finally{
  for(const client of clients)try{client.close();}catch{}
  if(port!==null)try{await adb(['forward','--remove','tcp:'+port]);}catch{cleanupFailed=true;}
 }
 if(cleanupFailed)fail('cleanup_uncertain');
 if(error)throw error;
 return value;
}
async function inspectChromePage(adb){
 return withVisibleChrome(adb,async socket=>{
  const evaluated=await socket.send('Runtime.evaluate',{
   expression:'(()=>{const t=document.body?.innerText||"";return {title:document.title||"",origin:location.origin,text:t.slice(0,12000),truncated:t.length>12000}})()',
   returnByValue:true,awaitPromise:true
  });
  const value=evaluated?.result?.value;
  if(!value||typeof value!=='object')fail('browser_page_unavailable');
  return {title:String(value.title||'').slice(0,240),origin:String(value.origin||''),text:String(value.text||''),truncated:value.truncated===true};
 });
}
const BROWSER_KEY_CODES={Enter:13,Tab:9,Escape:27,Backspace:8,Delete:46,ArrowUp:38,ArrowDown:40,ArrowLeft:37,ArrowRight:39,Home:36,End:35,PageUp:33,PageDown:34,Space:32};
async function inputChromePage(adb,p){
 return withVisibleChrome(adb,async socket=>{
  if(Object.hasOwn(p,'text'))await socket.send('Input.insertText',{text:p.text});
  if(p.key){
   const code=BROWSER_KEY_CODES[p.key],key=p.key==='Space'?' ':p.key;
   await socket.send('Input.dispatchKeyEvent',{type:'keyDown',key,code:p.key,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code});
   await socket.send('Input.dispatchKeyEvent',{type:'keyUp',key,code:p.key,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code});
  }
  let page={title:'',origin:'',text:'',truncated:false};
  try{
   const evaluated=await socket.send('Runtime.evaluate',{
    expression:'(()=>{const t=document.body?.innerText||"";return {title:document.title||"",origin:location.origin,text:t.slice(0,12000),truncated:t.length>12000}})()',
    returnByValue:true,awaitPromise:true
   });
   const value=evaluated?.result?.value;
   if(value&&typeof value==='object')page={title:String(value.title||'').slice(0,240),origin:String(value.origin||''),text:String(value.text||''),truncated:value.truncated===true};
  }catch{}
  return page;
 });
}
function extractTermuxText(xml){
 const labels=[];
 for(const match of xml.matchAll(/<node\b([^>]*)\/?\s*>/g)){
  const attrs=parseAttrs(match[1]);
  if(attrs.password==='true'||attrs['visible-to-user']==='false')continue;
  const label=(attrs.text||attrs['content-desc']||'').trim();
  if(label)labels.push(label);
 }
 const text=labels.join('\n');
 const marker=text.lastIndexOf('Amaro');
 return marker>=0?text.slice(marker+5).trim().slice(0,400):'';
}
async function dumpTermuxAccessibility(adb,target){
 const temp='/sdcard/codex-bridge-termux-'+crypto.randomUUID()+'.xml';
 await adb(['-s',target,'shell','uiautomator','dump',temp],20000);
 let xml='',cleanupFailed=false;
 try{xml=await adb(['-s',target,'shell','cat',temp],15000,524288);}
 finally{try{await adb(['-s',target,'shell','rm','-f',temp]);}catch{cleanupFailed=true;}}
 if(cleanupFailed)fail('cleanup_uncertain');
 return xml;
}
function assertTermuxReady(xml){
 let terminal=false,dialog=false;
 for(const match of xml.matchAll(/<node\b([^>]*)\/?\s*>/g)){
  const attrs=parseAttrs(match[1]),cls=attrs.class||'';
  if(/TerminalView$/.test(cls)&&attrs['visible-to-user']!=='false')terminal=true;
  if(/Dialog/.test(cls)&&attrs['visible-to-user']!=='false')dialog=true;
 }
 if(!terminal||dialog)fail('termux_not_ready');
}
async function readTermuxVisibleText(adb,target){
 return extractTermuxText(await dumpTermuxAccessibility(adb,target));
}
async function returnToChatgpt(adb,target){
 const installed=(await adb(['-s',target,'shell','pm','path',CHATGPT_PACKAGE])).trim();
 if(!/^package:\/data\/app\//.test(installed))fail('chatgpt_unavailable');
 const isForeground=async()=>{
  const state=await adb(['-s',target,'shell','dumpsys','activity','activities'],15000,524288);
  return state.split(/\r?\n/).some(line=>(line.includes('mResumedActivity')||line.includes('topResumedActivity'))&&line.includes(CHATGPT_PACKAGE+'/'));
 };
 try{
  await adb(['-s',target,'shell','am','start','-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER','-p',CHATGPT_PACKAGE]);
  if(await isForeground())return true;
 }catch{}
 // Some Android launchers do not resolve the package-only MAIN intent. Use the
 // fixed package's launcher intent, then verify the resumed activity again.
 try{await adb(['-s',target,'shell','monkey','-p',CHATGPT_PACKAGE,'-c','android.intent.category.LAUNCHER','1']);}
 catch{fail('chatgpt_return_failed');}
 if(!await isForeground())fail('chatgpt_return_failed');
 return true;
}
async function waitForChromeContent(adb,inspect,requireForeground,options={}){
 const timeoutMs=Number.isSafeInteger(options.idleTimeoutMs)&&options.idleTimeoutMs>0&&options.idleTimeoutMs<=60000?options.idleTimeoutMs:60000;
 const pollMs=Number.isSafeInteger(options.pollIntervalMs)&&options.pollIntervalMs>0&&options.pollIntervalMs<=5000?options.pollIntervalMs:1000;
 const now=typeof options.now==='function'?options.now:Date.now;
 const sleep=typeof options.sleep==='function'?options.sleep:ms=>new Promise(resolve=>setTimeout(resolve,ms));
 let lastProgressAt=now(),previous='';
 while(now()-lastProgressAt<timeoutMs){
  try{
   await requireForeground();
   const page=await inspect(adb);
   if(page&&typeof page==='object'){
    const snapshot=JSON.stringify([page.title||'',page.origin||'',page.text||'']);
    if(snapshot!==previous){previous=snapshot;lastProgressAt=now();}
    if(String(page.text||'').trim())return page;
   }
  }catch(e){if(e?.code==='cleanup_uncertain')throw e;}
  const remaining=timeoutMs-(now()-lastProgressAt);
  if(remaining<=0)break;
  await sleep(Math.min(pollMs,remaining));
 }
 fail('browser_idle_timeout');
}
function failedResult(code,steps,released,answer=''){
 const first=steps[0]||{},last=steps[steps.length-1]||{};
 const commandResult={exit_code:null,stdout:answer,stderr:'',error_code:code,started_at:first.started_at||new Date().toISOString(),completed_at:last.completed_at||new Date().toISOString(),steps};
 return {code:1,executionMode:'command',commandResult,stdout:JSON.stringify({status:'failed',answer,error:code,workspaceReleased:released}),stderr:''};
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
  if(p.action==='android.app.return_chatgpt'){
   await returnToChatgpt(adb,target);
   return complete(JSON.stringify({model,app:CHATGPT_PACKAGE,returned_to_chatgpt:true}),results,workspaceReleased);
  }
  if(p.action==='android.termux.run_amaro'){
   let output='',submitted=false,operationError=null,returned=false,returnError=null;
   try{
    const installed=(await adb(['-s',target,'shell','pm','path','com.termux'])).trim();
    if(!/^package:\/data\/app\//.test(installed))fail('termux_unavailable');
    await adb(['-s',target,'shell','monkey','-p','com.termux','-c','android.intent.category.LAUNCHER','1']);
    await (options.sleep?options.sleep(800):new Promise(resolve=>setTimeout(resolve,800)));
    const termuxState=await adb(['-s',target,'shell','dumpsys','activity','activities'],15000,524288);
    if(!termuxState.split(/\r?\n/).some(line=>(line.includes('mResumedActivity')||line.includes('topResumedActivity'))&&line.includes('com.termux/')))fail('termux_not_foreground');
    assertTermuxReady(await dumpTermuxAccessibility(adb,target));
    await adb(['-s',target,'shell','input','text','Amaro']);
    await adb(['-s',target,'shell','input','keyevent','66']);
    submitted=true;
    await (options.sleep?options.sleep(500):new Promise(resolve=>setTimeout(resolve,500)));
    output=await readTermuxVisibleText(adb,target);
    if(!output)fail('termux_output_unavailable');
   }catch(e){operationError=e;}
   try{await returnToChatgpt(adb,target);returned=true;}catch(e){returnError=e;}
   const partial=JSON.stringify({model,app:'com.termux',command:'Amaro',submitted,visible_text:output,returned_to_chatgpt:returned});
   if(returnError)return failedResult(returnError.code||'chatgpt_return_failed',results,workspaceReleased,partial);
   if(operationError)return failedResult(operationError.code||'termux_action_failed',results,workspaceReleased,partial);
   return complete(partial,results,workspaceReleased);
  }
  if(p.action==='android.browser.input'){
   let page=null,operationError=null,returned=false,returnError=null;
   try{
    await requireChromeForeground();
    const installed=(await adb(['-s',target,'shell','pm','path','com.android.chrome'])).trim();
    if(!/^package:\/data\/app\//.test(installed))fail('chrome_unavailable');
    page=await (options.inputPage||inputChromePage)(adb,p);
   }catch(e){operationError=e;}
   try{await returnToChatgpt(adb,target);returned=true;}catch(e){returnError=e;}
   const partial=JSON.stringify({model,browser:'com.android.chrome',...(page||{}),input_applied:!operationError,returned_to_chatgpt:returned});
   if(returnError)return failedResult(returnError.code||'chatgpt_return_failed',results,workspaceReleased,partial);
   if(operationError)return failedResult(operationError.code||'browser_action_failed',results,workspaceReleased,partial);
   return complete(partial,results,workspaceReleased);
  }
  if(p.action==='android.browser.read'){
   let page=null,operationError=null,returned=false,returnError=null;
   try{
    const installed=(await adb(['-s',target,'shell','pm','path','com.android.chrome'])).trim();
    if(!/^package:\/data\/app\//.test(installed))fail('chrome_unavailable');
    await adb(['-s',target,'shell','am','start','-a','android.intent.action.VIEW','-d',`'${p.url}'`,'-p','com.android.chrome']);
    page=await waitForChromeContent(adb,options.inspectPage||inspectChromePage,requireChromeForeground,options);
   }catch(e){operationError=e;}
   try{await returnToChatgpt(adb,target);returned=true;}catch(e){returnError=e;}
   const partial=JSON.stringify({model,browser:'com.android.chrome',...(page||{}),returned_to_chatgpt:returned});
   if(returnError)return failedResult(returnError.code||'chatgpt_return_failed',results,workspaceReleased,partial);
   if(operationError)return failedResult(operationError.code||'browser_action_failed',results,workspaceReleased,partial);
   return complete(JSON.stringify({model,browser:'com.android.chrome',source:'chrome_devtools',...page,returned_to_chatgpt:true}),results,workspaceReleased);
  }
  if(p.action==='android.browser.inspect'){
   await requireChromeForeground();
   const chrome=(await adb(['-s',target,'shell','pm','path','com.android.chrome'])).trim();
   if(!/^package:\/data\/app\//.test(chrome))fail('chrome_unavailable');
   try{
    const page=await inspectChromePage(adb);
    return complete(JSON.stringify({model,browser:'com.android.chrome',source:'chrome_devtools',...page}),results,workspaceReleased);
   }catch(e){if(e.code==='cleanup_uncertain')throw e;}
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
  const code=['invalid_input','invalid_url','invalid_text','invalid_key','invalid_coordinates','invalid_direction','multiple_devices','device_unavailable','device_identity_mismatch','chrome_unavailable','screen_size_unavailable','chrome_not_foreground','cleanup_uncertain','browser_page_unavailable','too_many_browser_tabs','devtools_unavailable','adb_failed','browser_idle_timeout','chatgpt_unavailable','chatgpt_return_failed','termux_unavailable','termux_output_unavailable','termux_not_ready','termux_not_foreground'].includes(e.code)?e.code:'browser_action_failed';
  return {code:1,executionMode:'command',commandResult:{exit_code:null,stdout:'',stderr:'',error_code:code,steps:results},stdout:JSON.stringify({status:'failed',answer:'',error:code,workspaceReleased}),stderr:''};
 }
}
function complete(answer,steps,released){
 const first=steps[0]||{},last=steps[steps.length-1]||{};
 const result={exit_code:0,stdout:answer,stderr:'',error_code:null,started_at:first.started_at||new Date().toISOString(),completed_at:last.completed_at||new Date().toISOString(),steps};
 return {code:0,executionMode:'command',commandResult:result,stdout:JSON.stringify({status:'completed',answer,error:null,workspaceReleased:released}),stderr:''};
}
module.exports={validate,execute,returnToChatgpt,waitForChromeContent,inspectChromePage,inputChromePage,extractTermuxText,assertTermuxReady};
