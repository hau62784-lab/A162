'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const agent=fs.readFileSync('frida-agent.js','utf8');
const read=f=>fs.readFileSync(f,'utf8');
const URL_A='https://gpartner.deliverynow.vn/api/v6/assignment/update-status?id=7&source=app';
const URL_B='https://gpartner.deliverynow.vn/api/v6/assignment/update-status?id=8&source=app';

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
    r.setHTTPMethod_=m=>{r.method=String(m);};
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
    NSURL:{URLWithString_:u=>/^https?:\/\//.test(u)?{u}:null},
    NSMutableURLRequest:{requestWithURL_:n=>req(n.u,{method:'GET',body:null})},
    NSMutableDictionary:{alloc:()=>({init:()=>({map:{},setObject_forKey_(v,k){this.map[k]=v;}})})}
  }};
  return {ctx,events,timers,req,task,data};
}

const evs=(events,type)=>events.filter(e=>e&&e.type===type);

test('160 agent: a saved request (method + headers + body) is sent again with no in-memory sample, e.g. after the app restarted or the URL was renamed',()=>{
  const {ctx,events}=makeContext();
  ctx.applyAgentPrefs({requestHook:{urls:[URL_B]}});
  const sent=[];
  ctx.STATE.networkingObj={sendRequest_responseType_incrementalUpdates_responseSender_(cp){sent.push({cp,own:ctx.toolHandleOutgoingRequest(cp.url,cp)});}};
  assert.equal(ctx.STATE.hookSamples[URL_B],undefined,'no live sample for this URL');
  ctx.toolHandleMessage({type:'hook_send',requestId:'s1',url:URL_B,method:'post',headers:{Authorization:'Bearer saved','Content-Length':'1'},body:'{"k":1}',refreshTimestamp:false});
  assert.equal(evs(events,'hook_send_rejected').length,0);
  assert.equal(sent.length,1);
  const cp=sent[0].cp;
  assert.equal(cp.url,URL_B);assert.equal(cp.method,'POST');
  assert.equal(cp.headers.Authorization,'Bearer saved');assert.equal(cp.body.text,'{"k":1}');
  assert.equal(cp.headers['Content-Length'],String(Buffer.byteLength('{"k":1}')));
  assert.equal(sent[0].own,true,'the tool request is not captured as a new sample');
  assert.equal(ctx.STATE.hookSendingHandle,'');
});

test('160 agent: resend without a sample is rejected with a clear reason when the method or the networking channel is missing',()=>{
  const {ctx,events}=makeContext();
  ctx.applyAgentPrefs({requestHook:{urls:[URL_B]}});
  ctx.toolHandleMessage({type:'hook_send',requestId:'n1',url:URL_B,method:'POST',headers:{},body:'{}'});
  assert.match(evs(events,'hook_send_rejected')[0].reason,/kênh mạng/);
  ctx.STATE.networkingObj={sendRequest_responseType_incrementalUpdates_responseSender_(){throw new Error('must not send');}};
  ctx.toolHandleMessage({type:'hook_send',requestId:'n2',url:URL_B,headers:{},body:'{}'});
  assert.match(evs(events,'hook_send_rejected')[1].reason,/phương thức/);
  ctx.toolHandleMessage({type:'hook_send',requestId:'n3',url:URL_B,method:'PO ST',headers:{},body:'{}'});
  assert.equal(evs(events,'hook_send_rejected').length,3,'an invalid method is not trusted');
});

test('160 agent: per-field values support text, number, bool, null and json and patch only the chosen paths of the live body',()=>{
  const {ctx}=makeContext();
  const f=(key,type,value)=>ctx.jsonModifierFieldFromConfig({key,type,value});
  assert.equal(f('a','bool','true').value,true);assert.equal(f('a','bool',' FALSE ').value,false);assert.equal(f('a','bool','yes'),null);
  assert.equal(f('a','null','').value,null);assert.equal(f('a','null','').type,'null');
  assert.deepEqual(JSON.parse(JSON.stringify(f('a','json','{"x":[1,2]}').value)),{x:[1,2]});assert.equal(f('a','json','{bad'),null);
  assert.equal(f('a','number','12.5').value,12.5);assert.equal(f('a','number','abc'),null);assert.equal(f('a','text','007').value,'007');
  const rule={fields:[f('data.fee','number','5000'),f('data.vip','bool','true'),f('data.note','null',''),f('data.tags','json','["a","b"]'),f('items.1.name','text','đổi')]};
  const out=JSON.parse(ctx.modifyJSONResponseText('{"code":0,"data":{"fee":1,"vip":false,"note":"x","keep":42},"items":[{"name":"a"},{"name":"b"}]}',rule));
  assert.deepEqual(out,{code:0,data:{fee:5000,vip:true,note:null,keep:42,tags:['a','b']},items:[{name:'a'},{name:'đổi'}]});
});

test('160 agent: a fields rule and a full-body rule can both be indexed; a body rule wins when both exist',()=>{
  const {ctx}=makeContext();
  ctx.applyAgentPrefs({jsonResponseModifier:{enabled:true,mode:'replace_body',rules:[
    {id:'1',url:URL_A,enabled:true,fields:[{key:'a',type:'bool',value:'true'}]},
    {id:'2',url:URL_B,enabled:true,body:'{"all":1}'}]}});
  ctx.rebuildJSONModifierIndex();
  assert.equal(ctx.jsonModifierRuleForURL(URL_A).mode,'fields');
  assert.equal(ctx.jsonModifierRuleForURL(URL_B).mode,'replace');
});

test('160 native: Request Hook saves headers and the sample to a protected file so a request can be sent again after leaving the app',()=>{
  const hook=read('Sources/APFRequestHookController.m');
  for(const key of ['headersText','headersEdited','hasSample','sampleAt','lastResponse','binary','tooLarge'])assert.ok(hook.includes('row[@"'+key+'"]'),key);
  assert.match(hook,/UIApplicationDidEnterBackgroundNotification/);assert.match(hook,/UIApplicationWillTerminateNotification/);
  assert.match(hook,/NSDataWritingFileProtectionCompleteUntilFirstUserAuthentication/);assert.match(hook,/NSURLIsExcludedFromBackupKey/);
  assert.match(hook,/entry\.fromDisk = entry\.hasSample;/,'a restored sample counts as a sample');
  assert.match(hook,/entry\.hasSample = \[row\[@"hasSample"\] boolValue\] && entry\.headersText\.length > 0;/,'old files without headers cannot be resent');
  assert.match(hook,/@"method": _entry\.method \?: @""/,'the saved method travels with hook_send');
  assert.match(hook,/watched && !\[watched containsObject:entry\.url\]/,'removed URLs do not keep their data');
  assert.match(hook,/entry\.fromDisk = NO;/,'a live sample replaces the restored one');
});

test('160 native: the URL of an existing hook can be edited and the saved sample moves with it',()=>{
  const hook=read('Sources/APFRequestHookController.m'),kit=read('Sources/APFJSONEditorKit.m');
  assert.match(hook,/@"Sửa URL" style:UIBarButtonItemStylePlain/);
  assert.match(hook,/- \(BOOL\)renameURL:\(NSString \*\)oldURL to:\(NSString \*\)newURL/);
  assert.match(hook,/urls\[index\] = newURL;/);assert.match(hook,/prefs\.requestHook = @\{ @"urls": urls \};\s*\[prefs save\];/);
  assert.match(hook,/\[store renameURL:oldURL to:newURL\];\s*self\.url = newURL;/);
  assert.match(hook,/URL này đã có trong danh sách\./);
  assert.match(kit,/- \(void\)setUrl:\(NSString \*\)url \{\s*_url = \[url copy\];\s*_urlLabel\.text = _url \?: @"";/);
});

test('160 native: every JSON editor opens full screen and keeps edits in sync with the source editor',()=>{
  const kit=read('Sources/APFJSONEditorKit.m'),h=read('Sources/APFJSONEditorKit.h');
  assert.match(h,/showsExpandButton/);assert.match(h,/expandTitle/);
  assert.match(kit,/@interface APFFullScreenEditorController : UIViewController/);
  assert.match(kit,/@"Toàn màn"/);assert.match(kit,/UIModalPresentationFullScreen/);
  assert.match(kit,/_editor\.showsExpandButton = NO;/,'no nested full screen');
  assert.match(kit,/if \(s && s\.onChange\) s\.onChange\(text\);/,'edits reach the owner while typing');
  assert.match(kit,/source\.text = _editor\.text;/);
  assert.match(kit,/UIKeyboardWillChangeFrameNotification/);
  const hook=read('Sources/APFRequestHookController.m');
  for(const t of ['Body request','Headers request','Phản hồi · Body'])assert.ok(hook.includes(t),t);
  const mod=read('Sources/APFJSONModifierController.m');
  for(const t of ['Response sửa','Mẫu gốc'])assert.ok(mod.includes('expandTitle = @"'+t+'"'),t);
});

test('160 native: JSON Response Modifier edits single fields or the whole response',()=>{
  const mod=read('Sources/APFJSONModifierController.m'),prefs=read('Sources/APFPrefs.m');
  assert.match(mod,/@\[@"Cả response", @"Từng trường", @"Mẫu gốc"\]/);
  assert.match(mod,/APFFieldPickerController/);assert.match(mod,/APFFlattenJSON/);
  assert.match(mod,/rule\[@"fields"\] = saved; \[rule removeObjectForKey:@"body"\];/);
  assert.match(mod,/rule\[@"body"\] = body; \[rule removeObjectForKey:@"fields"\];/);
  assert.match(mod,/Thay kiểu sửa đang lưu\?/,'switching style asks first');
  assert.match(mod,/if \(_mode == 1\) \[self saveFields\]; else \[self saveFullBody\];/);
  assert.match(mod,/@"Đường dẫn không hợp lệ"/);
  assert.match(prefs,/@\[@"text", @"number", @"bool", @"null", @"json"\] containsObject:type/);
});

test('160 agent files stay identical and the new Swift-free sources are still bracket-balanced',()=>{
  assert.equal(read('frida-agent.js').replace(/\r\n/g,'\n'),read('Sources/frida-agent-bundle.js').replace(/\r\n/g,'\n'));
  for(const f of ['APFJSONEditorKit.m','APFRequestHookController.m','APFJSONModifierController.m','APFPrefs.m']){
    const src=read('Sources/'+f).replace(/'(?:\\.|[^'\\])'/g,"''").replace(/@?"(?:\\.|[^"\\\n])*"/g,'""').replace(/\/\/.*$/gm,'');
    let depth={'(':0,'[':0,'{':0};const pairs={')':'(',']':'[','}':'{'};
    for(const c of src){if(depth[c]!==undefined)depth[c]++;else if(pairs[c]){depth[pairs[c]]--;assert.ok(depth[pairs[c]]>=0,f+' unbalanced '+c);}}
    assert.deepEqual(depth,{'(':0,'[':0,'{':0},f);
  }
});
