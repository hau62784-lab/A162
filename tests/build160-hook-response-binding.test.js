'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const agent=fs.readFileSync('frida-agent.js','utf8');
const URL_A='https://gpartner.deliverynow.vn/api/v6/assignment/update-status?id=7&source=app';
function makeContext(){
  const events=[];const timers=[];
  const ctx={send:x=>events.push(x),recv:()=>{},setTimeout:(fn)=>{timers.push(fn);return timers.length;},clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{},Date,Math,JSON,String,Number,Object,Array,RegExp,Error,parseInt,parseFloat,isFinite,isNaN,NULL:null};
  vm.createContext(ctx);vm.runInContext(agent,ctx);
  let hid=0;
  const data=text=>{const buf=Buffer.from(String(text),'utf8');const id=++hid;return {text:String(text),handle:{toString:()=>'data'+id},length:()=>({valueOf:()=>buf.length}),bytes:()=>({readU8:()=>buf[0],add:n=>({readU8:()=>buf[n]})})};};
  const nsDict=o=>{const keys=Object.keys(o);return {allKeys:()=>({count:()=>({valueOf:()=>keys.length}),objectAtIndex_:i=>({toString:()=>keys[i]})}),objectForKey_:k=>({toString:()=>o[k.toString()]})};};
  let rid=0;
  function req(url,opt){opt=opt||{};
    const r={url,method:opt.method||'POST',headers:Object.assign({},opt.headers),body:opt.body==null?null:data(opt.body),timeout:opt.timeout||60,id:++rid};
    r.handle={toString:()=>'req'+r.id};
    r.isKindOfClass_=()=>true;
    r.URL=()=>({absoluteString:()=>({toString:()=>r.url})});
    r.HTTPMethod=()=>({toString:()=>r.method});
    r.allHTTPHeaderFields=()=>nsDict(r.headers);
    r.HTTPBody=()=>r.body;
    r.mutableCopy=()=>{const c=req(r.url,{method:r.method,headers:r.headers,body:r.body?r.body.text:null,timeout:r.timeout});return c;};
    r.setAllHTTPHeaderFields_=d=>{r.headers=Object.assign({},d.map);};
    r.setHTTPBody_=d=>{r.body=d&&d.text!==undefined?d:null;};
    r.setValue_forHTTPHeaderField_=(v,k)=>{r.headers[k]=v;};
    r.setTimeoutInterval_=t=>{r.timeout=t;};
    r.timeoutInterval=()=>r.timeout;
    r.setURL_=v=>{r.url=typeof v==='string'?v:v.absoluteString();};
    return r;}
  let tid=0;
  function task(request,status,headers){const n=++tid;
    return {handle:{toString:()=>'task'+n},respondsToSelector_:()=>true,taskIdentifier:()=>({valueOf:()=>n}),currentRequest:()=>request,
      response:()=>({allHeaderFields:()=>nsDict(headers||{'Content-Type':'application/json'})})};}
  ctx.ObjC={available:true,mainQueue:{},schedule:(q,fn)=>fn(),selector:x=>x,Block:function(o){this.o=o;},classes:{
    NSString:{alloc:()=>({initWithData_encoding_:d=>d?{toString:()=>d.text}:null}),stringWithString_:s=>({dataUsingEncoding_:()=>data(s)})},
    NSData:{alloc:()=>({initWithData_:d=>d?data(d.text):null,init:()=>data('')})},
    NSMutableDictionary:{alloc:()=>({init:()=>({map:{},setObject_forKey_(v,k){this.map[k]=v;}})})}
  }};
  return {ctx,events,timers,req,task,data};
}

const evs=(events,type)=>events.filter(e=>e&&e.type===type);
function setup(){
  const h=makeContext();const {ctx,req}=h;
  ctx.applyAgentPrefs({requestHook:{urls:[URL_A]}});
  let cp=null;ctx.STATE.networkingObj={sendRequest_responseType_incrementalUpdates_responseSender_(c){cp=c;}};
  ctx.toolHandleOutgoingRequest(URL_A,req(URL_A,{body:'{"a":1}'}));
  ctx.toolHandleMessage({type:'hook_send',requestId:'r1',url:URL_A,headers:{},body:'{"a":2}'});
  return Object.assign(h,{cp:()=>cp});
}
// A response-side task that does not expose its request (tag unreadable), like a wrapper object.
function blindTask(n){return {handle:{toString:()=>'blind'+n},respondsToSelector_:()=>false,taskIdentifier:()=>({valueOf:()=>n}),
  response:()=>({allHeaderFields:()=>({allKeys:()=>({count:()=>({valueOf:()=>0})})}),statusCode:()=>({valueOf:()=>204}),URL:()=>({absoluteString:()=>({toString:()=>URL_A})})})};}

test('160 binding by task key (handle/taskIdentifier) delivers the response and swallows late chunks',()=>{
  const {ctx,events,data}=setup();
  const t=blindTask(2);
  ctx.hookBindTask(ctx.STATE.hookPending.r1,ctx.pickTaskKey(t));
  assert.equal(ctx.hookToolChunk(URL_A,200,t,data('{"ok":1}')),true);
  const r=evs(events,'hook_response');
  assert.equal(r.length,1);assert.equal(r[0].status,200);assert.equal(r[0].body,'{"ok":1}');assert.equal(r[0].error,null);
  assert.equal(ctx.hookToolChunk(URL_A,200,t,data('late')),true,'late chunk of finished bound task is swallowed');
  assert.equal(ctx.STATE.hookPendingCount,0);
  assert.equal(Object.keys(ctx.STATE.hookPendingByTask).length,0);
});

test('160 unreadable tag falls back to the single pending request for that URL, but never when the app sent the same URL meanwhile',()=>{
  let h=setup();
  assert.equal(h.ctx.hookToolChunk(URL_A,200,blindTask(3),h.data('{"ok":1}')),true);
  assert.equal(evs(h.events,'hook_response').length,1);
  h=setup();
  h.ctx.toolHandleOutgoingRequest(URL_A,h.req(URL_A,{body:'x'}));   // the app itself sends the same URL
  assert.equal(h.ctx.hookToolChunk(URL_A,200,blindTask(4),h.data('{"ok":1}')),false,'ambiguous: leave the response to the app');
});

test('160 a readable foreign tag is never taken by the fallback',()=>{
  const {ctx,events,task,req,data}=setup();
  assert.equal(ctx.hookToolChunk(URL_A,200,task(req(URL_A,{timeout:60}),200),data('{}')),false);
  assert.equal(evs(events,'hook_response').length,0);
});

test('160 completion without body (HTTP status only) is reported right away instead of a timeout',()=>{
  const {ctx,events,timers}=setup();
  const t=blindTask(5);
  ctx.hookBindTask(ctx.STATE.hookPending.r1,ctx.pickTaskKey(t));
  ctx.hookTaskCompleted(t,null);
  timers[timers.length-1]();
  const r=evs(events,'hook_response');
  assert.equal(r.length,1);assert.equal(r[0].status,204);assert.equal(r[0].body,'');assert.equal(r[0].error,null);
});

test('160 network error text from the completion callback is reported',()=>{
  const {ctx,events,timers}=setup();
  const t=blindTask(6);
  ctx.hookBindTask(ctx.STATE.hookPending.r1,ctx.pickTaskKey(t));
  ctx.hookTaskCompleted(t,'The request timed out. (-1001)');
  timers[timers.length-1]();
  assert.equal(evs(events,'hook_response')[0].error,'The request timed out. (-1001)');
});

test('160 data that cannot be decoded is reported with its size instead of silently timing out',()=>{
  const {ctx,events,timers}=setup();
  const t=blindTask(7);
  ctx.hookBindTask(ctx.STATE.hookPending.r1,ctx.pickTaskKey(t));
  const gz={handle:{toString:()=>'gz'},length:()=>({valueOf:()=>600000}),bytes:()=>({readU8:()=>0x1f,add:()=>({readU8:()=>0x8b})}),base64EncodedStringWithOptions_:()=>({toString:()=>''})};
  assert.equal(ctx.hookToolChunk(URL_A,200,t,gz),true);   // > 512 KB gzip is dropped by decodeDataToString
  assert.equal(evs(events,'hook_response').length,0);
  timers[timers.length-1]();
  const r=evs(events,'hook_response')[0];
  assert.match(r.error,/600000 byte/);assert.equal(r.status,200);
});

test('160 plain timeout still reports "timeout" and logs whether a task was ever bound',()=>{
  const {ctx,events,timers}=setup();
  timers[timers.length-1]();
  assert.equal(evs(events,'hook_response')[0].error,'timeout');
  assert.ok(events.some(e=>e&&e.type==='log'||e&&e.type==='logs'||JSON.stringify(e).includes('taskBound=no')));
});

test('160 agent wiring: task binding and completion hooks are installed inside the tool markers; state is cleaned on dispose',()=>{
  assert.match(agent,/APF-TOOL-BEGIN request-tool-binding\s+installHookTaskBindingHook\(\);\s+installHookCompletionHook\(\);\s+\/\/ APF-TOOL-END request-tool-binding/);
  assert.match(agent,/STATE\.hookPendingByTask = \{\}; STATE\.hookDoneTasks = \{\};/);
  assert.equal(fs.readFileSync('Sources/frida-agent-bundle.js','utf8'),agent,'bundle is in sync');
});
