'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const agent=fs.readFileSync('frida-agent.js','utf8');

const URL_A='https://gpartner.deliverynow.vn/api/v6/assignment/update-status?id=7&source=app';
const URL_LIST='https://gpartner.deliverynow.vn/api/v6/free-pick/get-order-list?page=1';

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
const parse=x=>JSON.parse(JSON.stringify(x));
const evs=(events,type)=>events.filter(e=>e&&e.type===type);

test('159 defaults: Request Hook watches nothing; response modifier defaults to replace_body; nothing is indexed',()=>{
  const {ctx}=makeContext();
  assert.deepEqual(parse(ctx.CONFIG.requestHook),{urls:[]});
  assert.deepEqual(parse(ctx.CONFIG.jsonResponseModifier),{enabled:false,mode:'replace_body',rules:[]});
  ctx.rebuildRequestHookWatch();ctx.rebuildJSONModifierIndex();
  assert.equal(ctx.STATE.hookWatch,null);assert.equal(ctx.STATE.jsonModifierIndex,null);assert.equal(ctx.STATE.respWatch,null);
});

test('159 outgoing request: watched exact URL yields one sample with method/headers/body; others only feed the recent list',()=>{
  const {ctx,events,req}=makeContext();
  ctx.applyAgentPrefs({requestHook:{urls:[URL_A,URL_A,' ',URL_LIST]}});
  assert.equal(ctx.STATE.hookWatchCount,2);
  const r=req(URL_A,{headers:{Authorization:'Bearer x','x-foody-location':'1,2,3,2024-01-01'},body:'{"a":1}'});
  assert.equal(ctx.toolHandleOutgoingRequest(URL_A,r),false);
  const sample=evs(events,'hook_request_sample');
  assert.equal(sample.length,1);
  assert.equal(sample[0].url,URL_A);assert.equal(sample[0].method,'POST');assert.equal(sample[0].body,'{"a":1}');
  assert.equal(sample[0].headers.Authorization,'Bearer x');
  ctx.toolHandleOutgoingRequest(URL_A,req(URL_A,{body:'{"a":2}'}));
  assert.equal(evs(events,'hook_request_sample').length,1,'throttled: a second request within 5 s is not re-reported');
  ctx.toolHandleOutgoingRequest(URL_A+'&x=1',req(URL_A+'&x=1',{body:'{}'}));
  assert.equal(evs(events,'hook_request_sample').length,1,'query must match exactly');
  ctx.toolHandleOutgoingRequest('https://other.example/x',req('https://other.example/x'));
  ctx.handleToolMessageForTest=null;
  ctx.toolHandleMessage({type:'tool_recent_urls',kind:'request'});
  const recent=evs(events,'tool_recent_urls')[0];
  assert.equal(recent.kind,'request');assert.ok(recent.urls.some(u=>u.url==='https://other.example/x'));
  ctx.toolHandleMessage({type:'hook_resync'});
  assert.equal(evs(events,'hook_request_sample').length,2,'resync re-reports the retained sample');
});

test('159 hook_send rebuilds the request with the edited body/headers, tags it, sends through RCTNetworking and skips the capture hook',()=>{
  const {ctx,events,req}=makeContext();
  ctx.applyAgentPrefs({requestHook:{urls:[URL_A]}});
  const sent=[];
  ctx.STATE.networkingObj={sendRequest_responseType_incrementalUpdates_responseSender_(cp,type,inc){sent.push({cp,type,inc,own:ctx.toolHandleOutgoingRequest(cp.url,cp)});}};
  ctx.toolHandleOutgoingRequest(URL_A,req(URL_A,{headers:{a:'1'},body:'{"old":1}'}));
  ctx.toolHandleMessage({type:'hook_send',requestId:'r1',url:URL_A,headers:{Authorization:'T','Content-Length':'999','bad:name':'x','x-foody-location':'1,2,3,2020-01-01 00:00:00'},body:'{"new":true}',refreshTimestamp:true});
  assert.equal(sent.length,1);
  const cp=sent[0].cp;
  assert.equal(cp.body.text,'{"new":true}');
  assert.equal(cp.headers.Authorization,'T');assert.equal(cp.headers['Content-Length'],String(Buffer.byteLength('{"new":true}')));
  assert.equal(cp.headers['bad:name'],undefined);
  assert.notEqual(cp.headers['x-foody-location'],'1,2,3,2020-01-01 00:00:00');assert.match(cp.headers['x-foody-location'],/^1,2,3,/);
  assert.equal(sent[0].type,'text');assert.equal(sent[0].inc,false);
  assert.equal(sent[0].own,true,'the tool request is skipped by the capture hook');
  assert.ok(cp.timeout>15&&cp.timeout<15.011,'timeout carries the tag');
  assert.equal(ctx.STATE.hookSendingHandle,'');
  assert.equal(evs(events,'hook_request_sample').length,1,'own request never becomes a sample');
  // single flight per URL, unknown URL, unwatched URL
  ctx.toolHandleMessage({type:'hook_send',requestId:'r2',url:URL_A,headers:{},body:'{}'});
  assert.match(evs(events,'hook_send_rejected')[0].reason,/đang chờ phản hồi/);
  ctx.toolHandleMessage({type:'hook_send',requestId:'r3',url:'https://x.example/y',headers:{},body:''});
  assert.match(evs(events,'hook_send_rejected')[1].reason,/chưa nằm trong danh sách/);
});

test('159 empty body clears HTTPBody; send is refused until the app produced a sample',()=>{
  const {ctx,events,req}=makeContext();
  ctx.applyAgentPrefs({requestHook:{urls:[URL_A]}});
  ctx.STATE.networkingObj={sendRequest_responseType_incrementalUpdates_responseSender_(){}};
  ctx.toolHandleMessage({type:'hook_send',requestId:'x',url:URL_A,headers:{},body:'{}'});
  assert.match(evs(events,'hook_send_rejected')[0].reason,/Chưa có request mẫu/);
  ctx.toolHandleOutgoingRequest(URL_A,req(URL_A,{body:'{"a":1}'}));
  let sentReq=null;
  ctx.STATE.networkingObj={sendRequest_responseType_incrementalUpdates_responseSender_(cp){sentReq=cp;}};
  ctx.toolHandleMessage({type:'hook_send',requestId:'y',url:URL_A,headers:{},body:''});
  assert.equal(sentReq.body,null);
});

test('159 tagged response is captured by the tool, reported once, and never reaches other handlers; late chunks are swallowed',()=>{
  const {ctx,events,req,task,data}=makeContext();
  ctx.applyAgentPrefs({requestHook:{urls:[URL_LIST]}});
  let cp=null;
  ctx.STATE.networkingObj={sendRequest_responseType_incrementalUpdates_responseSender_(c){cp=c;}};
  ctx.toolHandleOutgoingRequest(URL_LIST,req(URL_LIST,{method:'GET'}));
  ctx.toolHandleMessage({type:'hook_send',requestId:'q1',url:URL_LIST,headers:{},body:''});
  const t=task(cp,200,{'X-A':'b'});
  assert.equal(ctx.hookToolChunk(URL_LIST,200,t,data('{"code":0,')),true);
  assert.equal(evs(events,'hook_response').length,0,'incomplete JSON waits');
  assert.equal(ctx.hookToolChunk(URL_LIST,200,t,data('"data":{}}')),true);
  const resp=evs(events,'hook_response');
  assert.equal(resp.length,1);assert.equal(resp[0].requestId,'q1');assert.equal(resp[0].status,200);
  assert.equal(resp[0].body,'{"code":0,"data":{}}');assert.equal(resp[0].headers['X-A'],'b');assert.equal(resp[0].error,null);
  assert.equal(ctx.STATE.hookPendingCount,0);
  assert.equal(ctx.hookToolChunk(URL_LIST,200,t,data('late')),true,'a late chunk of a finished tool request is swallowed');
  const foreign=task(req(URL_LIST,{timeout:60}),200);
  assert.equal(ctx.hookToolChunk(URL_LIST,200,foreign,data('{}')),false,'the app\'s own responses are untouched');
  // new request after completion works again
  ctx.toolHandleMessage({type:'hook_send',requestId:'q2',url:URL_LIST,headers:{},body:''});
  assert.equal(evs(events,'hook_send_rejected').length,0);
});

test('159 non-JSON response finishes on the idle timer; a timeout reports an error',()=>{
  const {ctx,events,timers,req,task,data}=makeContext();
  ctx.applyAgentPrefs({requestHook:{urls:[URL_A]}});
  let cp=null;ctx.STATE.networkingObj={sendRequest_responseType_incrementalUpdates_responseSender_(c){cp=c;}};
  ctx.toolHandleOutgoingRequest(URL_A,req(URL_A,{body:'x'}));
  ctx.toolHandleMessage({type:'hook_send',requestId:'n1',url:URL_A,headers:{},body:'x'});
  ctx.hookToolChunk(URL_A,500,task(cp,500),data('<html>oops</html>'));
  assert.equal(evs(events,'hook_response').length,0);
  timers[timers.length-1]();
  assert.equal(evs(events,'hook_response')[0].body,'<html>oops</html>');assert.equal(evs(events,'hook_response')[0].status,500);
  ctx.toolHandleMessage({type:'hook_send',requestId:'n2',url:URL_A,headers:{},body:'x'});
  const timeoutFn=timers[timers.length-1];timeoutFn();
  assert.equal(evs(events,'hook_response')[1].error,'timeout');
});

test('159 response replace: whole body replaced on the first chunk, later chunks of the task emptied, other tasks replaced again',()=>{
  const {ctx,req,task,data}=makeContext();
  const body='{"display":100,"data":[1,2,3]}';
  ctx.applyAgentPrefs({jsonResponseModifier:{enabled:true,mode:'replace_body',rules:[{id:'a',url:URL_LIST,enabled:true,body}]}});
  assert.equal(ctx.STATE.jsonModifierRuleCount,1);
  const t1=task(req(URL_LIST),200);
  const first=ctx.toolProcessResponseChunk(URL_LIST,200,t1,data('{"code":0,"data":{"orders":['));
  assert.equal(first.text,body);
  const second=ctx.toolProcessResponseChunk(URL_LIST,200,t1,data(']}}'));
  assert.equal(second.text,'');
  const t2=task(req(URL_LIST),200);
  assert.equal(ctx.toolProcessResponseChunk(URL_LIST,200,t2,data('{"x":1}')).text,body);
  assert.equal(ctx.toolProcessResponseChunk(URL_LIST+'&p=2',200,t2,data('{"x":1}')),null,'exact URL only');
  ctx.applyAgentPrefs({jsonResponseModifier:{enabled:false,mode:'replace_body',rules:[{id:'a',url:URL_LIST,enabled:true,body}]}});
  assert.equal(ctx.toolProcessResponseChunk(URL_LIST,200,task(req(URL_LIST),200),data('{}')),null,'master off keeps the original');
  ctx.applyAgentPrefs({jsonResponseModifier:{enabled:true,mode:'replace_body',rules:[{id:'a',url:URL_LIST,enabled:false,body}]}});
  assert.equal(ctx.STATE.jsonModifierIndex,null,'rule switch off');
});

test('159 response sample: one complete original response per URL is reported (chunks joined), re-armed by json_capture',()=>{
  const {ctx,events,req,task,data}=makeContext();
  ctx.applyAgentPrefs({jsonResponseModifier:{enabled:false,mode:'replace_body',rules:[{id:'a',url:URL_LIST,enabled:true}]}});
  assert.equal(ctx.STATE.respWatchCount,1);
  const t=task(req(URL_LIST),200,{'Content-Type':'application/json'});
  assert.equal(ctx.toolProcessResponseChunk(URL_LIST,200,t,data('{"code":0,')),null);
  assert.equal(evs(events,'json_response_sample').length,0);
  ctx.toolProcessResponseChunk(URL_LIST,200,t,data('"data":[]}'));
  const s=evs(events,'json_response_sample');
  assert.equal(s.length,1);assert.equal(s[0].url,URL_LIST);assert.equal(s[0].status,200);assert.equal(s[0].body,'{"code":0,"data":[]}');
  ctx.toolProcessResponseChunk(URL_LIST,200,task(req(URL_LIST),200),data('{"again":1}'));
  assert.equal(evs(events,'json_response_sample').length,1,'one sample until re-armed');
  ctx.toolHandleMessage({type:'json_capture',url:URL_LIST});
  ctx.toolProcessResponseChunk(URL_LIST,200,task(req(URL_LIST),200),data('{"again":1}'));
  assert.equal(evs(events,'json_response_sample').length,2);
  ctx.toolHandleMessage({type:'json_capture',url:'https://new.example/x'});
  assert.ok(ctx.STATE.respWatch['https://new.example/x']);
});

test('159 legacy field rules from Build 157/158 keep working until a full body replaces them',()=>{
  const {ctx,req,task,data}=makeContext();
  ctx.applyAgentPrefs({jsonResponseModifier:{enabled:true,rules:[{id:'a',url:URL_LIST,enabled:true,fields:[{key:'display',value:'100',type:'number'}]}]}});
  const out=ctx.toolProcessResponseChunk(URL_LIST,200,task(req(URL_LIST),200),data('{"display":5,"k":1}'));
  assert.deepEqual(JSON.parse(out.text),{display:100,k:1});
  ctx.applyAgentPrefs({jsonResponseModifier:{enabled:true,mode:'bogus',rules:[{id:'a',url:URL_LIST,enabled:true,body:'{}'}]}});
  assert.equal(ctx.STATE.jsonModifierIndex,null,'unknown mode is ignored');
});

test('159 blocked URL list blocks several exact URLs, ignores hosts and prefixes, and falls back to the legacy single URL',()=>{
  const {ctx,req,events}=makeContext();
  ctx.CONFIG.blockedURLs=[' https://a.example/api/v6/x?token=1 ','https://b.example/api/v6/y','https://a.example/api/v6/x?token=1',42,'',null];
  ctx.CONFIG.blockedURL='https://legacy.example/old';
  ctx.rebuildBlockedURLSet();
  assert.deepEqual(Object.keys(ctx.STATE.blockedURLSet),['https://a.example/api/v6/x?token=1','https://b.example/api/v6/y']);
  const first='https://a.example/api/v6/x?token=1';
  const args=[null,null,'original-handle'];const r=req(first,{body:'{}'});
  ctx.ObjC.classes.NSURL={URLWithString_:s=>({absoluteString:()=>s.toString()})};
  ctx.ObjC.classes.NSString.stringWithString_=s=>({toString:()=>String(s),dataUsingEncoding_:()=>null});
  assert.equal(ctx.applyRequestURLBlock(first,r,args),true);
  assert.notEqual(args[2],'original-handle');
  assert.ok(JSON.stringify(events).includes('[URL BLOCK] Đã chặn đúng URL được cấu hình: '+first));
  for(const url of ['https://a.example/api/v6/x','https://a.example/','https://c.example/api/v6/y']){
    const a=[null,null,'original-handle'];assert.equal(ctx.applyRequestURLBlock(url,req(url),a),false);assert.equal(a[2],'original-handle');
  }
  ctx.CONFIG.blockedURLs=[];ctx.rebuildBlockedURLSet();
  assert.deepEqual(Object.keys(ctx.STATE.blockedURLSet),['https://legacy.example/old']);
});

test('159 agent wiring: tool hooks sit between APF-TOOL markers inside the existing hooks; PICK/refresh handlers never see tool responses',()=>{
  const enter=agent.indexOf("'- sendRequest:responseType:incrementalUpdates:responseSender:'");
  const recvd=agent.indexOf("'- shpNetworkingModule:shpRequest:didReceiveData:'");
  assert.ok(enter>0&&recvd>enter);
  const onEnter=agent.slice(enter,recvd);
  assert.match(onEnter,/APF-TOOL-BEGIN request-tool\s+if \(toolHandleOutgoingRequest\(url, req\)\) return;/);
  const onData=agent.slice(recvd,agent.indexOf('STATE.installed = true;'));
  const hookAt=onData.indexOf('hookToolChunk(url, st, req, data)'),listAt=onData.indexOf('var isDeliveryList');
  assert.ok(hookAt>0&&listAt>hookAt,'the tool interception happens before the order-list/PICK/assignment routing');
  assert.match(onData,/if \(len > 0 && hookToolChunk\(url, st, req, data\)\) return;/);
  assert.match(agent,/APF-TOOL-BEGIN messages\s+\} else if \(isToolMessageType\(type\)\) \{\s+toolHandleMessage\(message\);/);
  assert.match(agent,/try \{ disposeToolState\(\); \} catch \(e\) \{\}/);
  assert.match(agent,/var AUTOPICK_AGENT_BUILD = 162;/);
  assert.equal(fs.readFileSync('frida-agent.js','utf8').replace(/\r\n/g,'\n'),fs.readFileSync('Sources/frida-agent-bundle.js','utf8').replace(/\r\n/g,'\n'));
});

test('159 native surface: shared editor kit, Request Hook repeater, full-response modifier, prefs migration, project files',()=>{
  const read=f=>fs.readFileSync(f,'utf8');
  const kit=read('Sources/APFJSONEditorKit.m'),kitH=read('Sources/APFJSONEditorKit.h');
  for(const name of ['APFAgentToolBridge','APFJSONTool','APFJSONEditorView','APFRecentURLPicker','APFToolEditorBaseController'])assert.match(kitH,new RegExp('@interface '+name));
  assert.match(kit,/smartQuotesType = UITextSmartQuotesTypeNo/,'smart quotes would corrupt JSON');
  assert.match(kit,/APFIsJSONSpace/);assert.match(kit,/UIKeyboardWillChangeFrameNotification/);
  const hook=read('Sources/APFRequestHookController.m');
  assert.match(hook,/@"type": @"hook_send"/);assert.match(hook,/@"type": @"hook_resync"/);
  assert.match(hook,/prefs\.requestHook = @\{ @"urls": \[_urls copy\] \};\s*\[prefs save\];/);
  assert.match(hook,/headers \(they carry the session token\) are now saved too/);
  assert.match(hook,/NSDataWritingFileProtectionCompleteUntilFirstUserAuthentication/);assert.match(hook,/NSURLIsExcludedFromBackupKey/);
  assert.doesNotMatch(hook,/Đây là endpoint PICK/);
  assert.match(hook,/\[self performSend:body\];/);
  assert.doesNotMatch(hook,/confirmTitle:@"Body JSON chưa hợp lệ"/);
  assert.match(hook,/if \(validation.length\) \{/);
  const mod=read('Sources/APFJSONModifierController.m');
  assert.match(mod,/prefs\.jsonResponseModifier = config;\s*\[prefs save\];/);
  assert.match(mod,/rule\[@"body"\] = body;/);assert.match(mod,/@"type": @"json_capture"/);
  assert.match(mod,/Lưu & áp dụng/);
  const prefs=read('Sources/APFPrefs.m');
  assert.match(prefs,/return @\{ @"urls": @\[\] \};/);assert.match(prefs,/Migration from Build 158/);
  const tv=read('Sources/TestViewController.m');
  assert.match(tv,/if \(\[APFAgentToolBridge isToolEventType:type\]\) \{ \[APFAgentToolBridge postEventType:type payload:p\]; return; \}/);
  const project=read('project.yml'),flow=read('.github/workflows/build.yml');
  for(const f of ['APFJSONEditorKit.m','APFJSONEditorKit.h'])assert.ok(project.includes('Sources/'+f),f);
  assert.match(flow,/APFJSONEditorKit APFJSONModifierController APFRequestHookController/);
});
