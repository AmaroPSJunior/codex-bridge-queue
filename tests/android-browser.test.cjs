'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validate,execute,returnToChatgpt}=require('../executors/android-browser');

function fixture(inspectPage){
 let foreground='com.android.chrome';
 const calls=[];
 async function run(spec){
  const a=spec.args;calls.push(a);
  let stdout='';
  if(a[0]==='devices')stdout='List of devices attached\n192.168.0.16:40267 device product:duchamp model:2311DRK48G device:duchamp\n';
  else if(a.includes('getprop'))stdout='2311DRK48G\n';
  else if(a.includes('pm')&&a.includes('path'))stdout='package:/data/app/example/base.apk\n';
  else if(a.includes('monkey')){foreground='com.termux';stdout='Events injected: 1\n';}
  else if(a.includes('input'))stdout='';
  else if(a.includes('uiautomator'))stdout='UI hierchary dumped to: /sdcard/codex-bridge-termux-test.xml\n';
  else if(a.includes('cat'))stdout='<hierarchy><node class="com.termux.view.TerminalView" text="Amaro"/><node class="android.view.View" text="bash: Amaro: command not found"/></hierarchy>';
  else if(a.includes('rm'))stdout='';
  else if(a.includes('am')&&a.includes('start')){
   foreground=a.includes('com.openai.chatgpt')?'com.openai.chatgpt':'com.android.chrome';
   stdout='Starting: Intent\n';
  }else if(a.includes('dumpsys'))stdout='topResumedActivity: ActivityRecord{abc '+foreground+'/com.example.MainActivity}\n';
  else throw new Error('Unexpected adb args: '+JSON.stringify(a));
  return {code:0,stdout:JSON.stringify({status:'completed',workspaceReleased:true}),commandResult:{exit_code:0,stdout,stderr:'',error_code:null,started_at:new Date().toISOString(),completed_at:new Date().toISOString()}};
 }
 return {run,calls,getForeground:()=>foreground,inspectPage};
}

test('read action validates an HTTP(S) URL and rejects unsafe schemes',()=>{
 assert.equal(validate({action:'android.browser.read',url:'https://www.pernambucanas.com.br/'}).url,'https://www.pernambucanas.com.br/');
 assert.throws(()=>validate({action:'android.browser.read',url:'javascript:alert(1)'}),/invalid_url/);
});

test('read opens the page, captures text, and returns ChatGPT to foreground',async()=>{
 const f=fixture(async()=>({title:'Pernambucanas',origin:'https://www.pernambucanas.com.br',text:'Oferta de teste R$ 99,90',truncated:false}));
 const result=await execute({action:'android.browser.read',url:'https://www.pernambucanas.com.br/'},{inspectPage:f.inspectPage},f.run);
 const envelope=JSON.parse(result.stdout),page=JSON.parse(envelope.answer);
 assert.equal(envelope.status,'completed');
 assert.equal(page.text,'Oferta de teste R$ 99,90');
 assert.equal(page.returned_to_chatgpt,true);
 assert.equal(f.getForeground(),'com.openai.chatgpt');
 assert.ok(f.calls.some(a=>a.some(value=>value.includes('https://www.pernambucanas.com.br/'))));
});

test('idle timeout still returns ChatGPT and reports the stopped action',async()=>{
 const f=fixture(async()=>{const e=new Error('no page change');e.code='browser_page_unavailable';throw e;});
 let clock=0;
 const result=await execute(
  {action:'android.browser.read',url:'https://www.pernambucanas.com.br/'},
  {inspectPage:f.inspectPage,idleTimeoutMs:50,pollIntervalMs:10,now:()=>clock,sleep:async ms=>{clock+=ms;}},
  f.run
 );
 const envelope=JSON.parse(result.stdout),partial=JSON.parse(envelope.answer);
 assert.equal(envelope.status,'failed');
 assert.equal(envelope.error,'browser_idle_timeout');
 assert.equal(partial.returned_to_chatgpt,true);
 assert.equal(f.getForeground(),'com.openai.chatgpt');
});

test('ChatGPT return falls back to the fixed launcher and verifies foreground',async()=>{
 let foreground='com.android.chrome';
 const calls=[];
 const adb=async args=>{
  calls.push(args);
  if(args.includes('pm')&&args.includes('path'))return 'package:/data/app/chatgpt/base.apk\n';
  if(args.includes('am')&&args.includes('start')){const e=new Error('launcher intent unavailable');e.code='adb_failed';throw e;}
  if(args.includes('monkey')){foreground='com.openai.chatgpt';return 'Events injected: 1\n';}
  if(args.includes('dumpsys'))return 'topResumedActivity: ActivityRecord{abc '+foreground+'/com.example.MainActivity}\n';
  throw new Error('Unexpected args '+JSON.stringify(args));
 };
 assert.equal(await returnToChatgpt(adb,'192.168.0.16:40267'),true);
 assert.ok(calls.some(args=>args.includes('monkey')&&args.includes('com.openai.chatgpt')));
 assert.equal(foreground,'com.openai.chatgpt');
});


test('browser input validates bounded text and a closed key list',()=>{
 assert.deepEqual(validate({action:'android.browser.input',text:'Amaro',key:'Enter'}),{action:'android.browser.input',text:'Amaro',key:'Enter'});
 assert.deepEqual(validate({action:'android.browser.input',key:'Enter'}),{action:'android.browser.input',key:'Enter'});
 assert.throws(()=>validate({action:'android.browser.input',text:'x'.repeat(4001)}),/invalid_text/);
 assert.throws(()=>validate({action:'android.browser.input',text:''}),/invalid_input/);
 assert.throws(()=>validate({action:'android.browser.input',key:'Shell'}),/invalid_key/);
 assert.throws(()=>validate({action:'android.termux.run_amaro',text:'rm -rf /'}),/invalid_input/);
});

test('browser input is applied through CDP and returns to ChatGPT',async()=>{
 const f=fixture(async()=>({title:'Form',origin:'https://example.com',text:'Submitted',truncated:false}));
 let applied;
 const result=await execute(
  {action:'android.browser.input',text:'Amaro',key:'Enter'},
  {inputPage:async(_adb,p)=>{applied=p;return {title:'Form',origin:'https://example.com',text:'Submitted',truncated:false};}},
  f.run
 );
 const envelope=JSON.parse(result.stdout),page=JSON.parse(envelope.answer);
 assert.equal(envelope.status,'completed');
 assert.equal(page.input_applied,true);
 assert.equal(page.returned_to_chatgpt,true);
 assert.equal(page.text,'Submitted');
 assert.deepEqual(applied,{action:'android.browser.input',text:'Amaro',key:'Enter'});
 assert.equal(f.getForeground(),'com.openai.chatgpt');
});

test('fixed Termux input submits only Amaro, reads its visible result, and returns to ChatGPT',async()=>{
 const f=fixture(async()=>({title:'unused',origin:'',text:'',truncated:false}));
 const result=await execute({action:'android.termux.run_amaro'},{sleep:async()=>{}},f.run);
 const envelope=JSON.parse(result.stdout),details=JSON.parse(envelope.answer);
 assert.equal(envelope.status,'completed');
 assert.equal(details.command,'Amaro');
 assert.equal(details.returned_to_chatgpt,true);
 assert.match(details.visible_text,/command not found/);
 assert.ok(f.calls.some(a=>a.includes('input')&&a.includes('text')&&a.includes('Amaro')));
 assert.ok(f.calls.some(a=>a.includes('keyevent')&&a.includes('66')));
 assert.equal(f.getForeground(),'com.openai.chatgpt');
});


test('Termux guard refuses to type behind a dialog or without terminal surface',()=>{
 const {assertTermuxReady}=require('../executors/android-browser');
 assert.doesNotThrow(()=>assertTermuxReady('<node class="com.termux.view.TerminalView" visible-to-user="true"/>'));
 assert.throws(()=>assertTermuxReady('<node class="android.app.AlertDialog" visible-to-user="true"/>'),/termux_not_ready/);
});
