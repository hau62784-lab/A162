'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const agent=fs.readFileSync('frida-agent.js','utf8');

const URL_A='https://gpartner.deliverynow.vn/api/v6/free-pick/get-order-list?page=1&size=5';

function makeContext(){
  const events=[];
  const ctx={send:x=>events.push(x),recv:()=>{},setTimeout:()=>1,clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{},Date,Math,JSON,String,Number,Object,Array,RegExp,Error,parseInt,parseFloat,isFinite,isNaN};
  vm.createContext(ctx);vm.runInContext(agent,ctx);
  return {ctx,events};
}

// Deterministic NSData / NSString doubles for the response rewrite path. Each
// string that crosses the bridge is recorded so assertions see the exact bytes.
function installBridge(ctx){
  const state={decoded:0,outputs:[],releases:[]};
  function mkData(text,firstBytes){
    const buf=Buffer.from(String(text),'utf8');
    return {
      text:String(text),
      bytes:()=>({readU8:()=>firstBytes?firstBytes[0]:buf[0],add:n=>({readU8:()=>firstBytes?firstBytes[n]:buf[n]})}),
      handle:{owned:true},
      release(){this.released=true;state.releases.push(this);}
    };
  }
  ctx.ObjC={available:true,classes:{
    NSString:{
      alloc:()=>({initWithData_encoding_:(data)=>{state.decoded++;return data&&typeof data.text==='string'?{toString:()=>data.text}:null;}}),
      stringWithString_:s=>({dataUsingEncoding_:()=>{const d=mkData(s);state.outputs.push(d.text);return d;}})
    },
    NSData:{alloc:()=>({initWithData_:d=>d?mkData(d.text):null})}
  }};
  return {state,mkData};
}

function field(key,value,type){return {key,value,type:type||'number'};}
function rule(url,fields,enabled){return {id:'synthetic-'+url,url,enabled:enabled!==false,fields};}
function config(rules,enabled){return {enabled:enabled!==false,mode:'modify_fields',rules};}
function setup(ctx,rules,enabled){ctx.CONFIG.jsonResponseModifier=config(rules,enabled);ctx.rebuildJSONModifierIndex();}
function apply(ctx,url,text){const r=ctx.jsonModifierRuleForURL(url);return r?ctx.modifyJSONResponseText(text,r):null;}

test('157 defaults (updated in 159): master off, replace_body default, empty rules, no response is touched',()=>{
  const {ctx}=makeContext();
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.CONFIG.jsonResponseModifier)),{enabled:false,mode:'replace_body',rules:[]});
  ctx.rebuildJSONModifierIndex();
  assert.equal(ctx.STATE.jsonModifierIndex,null);
  assert.equal(ctx.STATE.jsonModifierRuleCount,0);
  assert.equal(ctx.jsonModifierRuleForURL(URL_A),null);
  const prefs=fs.readFileSync('Sources/APFPrefs.m','utf8');
  assert.match(prefs,/return @\{ @"enabled": @NO, @"mode": @"replace_body", @"rules": @\[\] \};/);
  assert.match(prefs,/@"jsonResponseModifier": APFNormalizedJSONResponseModifier\(_jsonResponseModifier\)/);
  assert.match(fs.readFileSync('Sources/APFPrefs.h','utf8'),/@property \(nonatomic, strong\) NSDictionary \*jsonResponseModifier;/);
});

test('157 example: only configured Number fields change, Text keeps string type, other keys intact',()=>{
  const {ctx}=makeContext();
  setup(ctx,[rule(URL_A,[field('display','100'),field('status','100')])]);
  const source='{"display":5,"status":1,"message":"OK","data":[]}';
  assert.equal(apply(ctx,URL_A,source),'{"display":100,"status":100,"message":"OK","data":[]}');
  const parsed=JSON.parse(apply(ctx,URL_A,source));
  assert.equal(typeof parsed.display,'number');assert.equal(parsed.display,100);
  assert.equal(typeof parsed.status,'number');assert.equal(parsed.status,100);
  assert.equal(parsed.message,'OK');assert.deepEqual(parsed.data,[]);

  setup(ctx,[rule(URL_A,[field('display','100','text'),field('status','100','number')])]);
  assert.equal(apply(ctx,URL_A,source),'{"display":"100","status":100,"message":"OK","data":[]}');
  assert.equal(typeof JSON.parse(apply(ctx,URL_A,source)).display,'string');
});

test('157 exact URL match includes the query string; no prefix, host or substring matching',()=>{
  const {ctx}=makeContext();
  setup(ctx,[rule(URL_A,[field('display','100')])]);
  const src='{"display":5}';
  assert.equal(apply(ctx,URL_A,src),'{"display":100}');
  for(const other of [
    'https://gpartner.deliverynow.vn/api/v6/free-pick/get-order-list',
    'https://gpartner.deliverynow.vn/api/v6/free-pick/get-order-list?page=1&size=5&extra=1',
    'https://gpartner.deliverynow.vn/api/v6/free-pick/get-order-list?size=5&page=1',
    'https://gpartner.deliverynow.vn/api/v6/free-pick/get-order-list?page=10&size=5',
    'https://gpartner.deliverynow.vn.evil/api/v6/free-pick/get-order-list?page=1&size=5',
    URL_A+' '
  ]){
    assert.equal(ctx.jsonModifierRuleForURL(other),null,other);
    assert.equal(apply(ctx,other,src),null,other);
  }
  // Configured URLs are trimmed once, but the request URL must still match exactly.
  setup(ctx,[rule('  '+URL_A+'  ',[field('display','100')])]);
  assert.equal(ctx.jsonModifierRuleForURL(URL_A)===null,false);
  assert.equal(apply(ctx,URL_A,src),'{"display":100}');
});

test('157 nested objects and arrays are rewritten, missing paths are created, arrays are not clobbered',()=>{
  const {ctx}=makeContext();
  setup(ctx,[rule(URL_A,[
    field('data.items.0.status','9'),field('data.items.1.status','8'),
    field('data.user.name','B','text'),field('data.user.age','30'),
    field('data.meta.flag','1'),field('count','2')
  ])]);
  const source=JSON.stringify({data:{items:[{status:1,keep:'x'},{status:2}],user:{name:'A'}},count:0});
  const out=JSON.parse(apply(ctx,URL_A,source));
  assert.deepEqual(out.data.items,[{status:9,keep:'x'},{status:8}]);
  assert.deepEqual(out.data.user,{name:'B',age:30});
  assert.deepEqual(out.data.meta,{flag:1});
  assert.equal(out.count,2);

  setup(ctx,[rule(URL_A,[field('0.a','7')])]);
  assert.equal(apply(ctx,URL_A,'[{"a":1,"b":2}]'),'[{"a":7,"b":2}]');
  setup(ctx,[rule(URL_A,[field('arr.1','9')])]);
  assert.equal(apply(ctx,URL_A,'{"arr":[1]}'),'{"arr":[1,9]}');
});

test('157 existing scalars and null parents are never overwritten, only missing paths are filled',()=>{
  const {ctx}=makeContext();
  setup(ctx,[rule(URL_A,[field('a.b','1'),field('b.c','1'),field('c.y','2')])]);
  const out=JSON.parse(apply(ctx,URL_A,'{"a":"text","b":null,"c":{"x":1}}'));
  assert.equal(out.a,'text');assert.equal(out.b,null);assert.deepEqual(out.c,{x:1,y:2});
  assert.equal(apply(ctx,URL_A,'[1]'),null,'a scalar/array root cannot host object paths');
  setup(ctx,[rule(URL_A,[field('arr.5.x','1')])]);
  assert.equal(apply(ctx,URL_A,'{"arr":[1]}'),null);
});

test('157 Number values are validated strictly and invalid entries are dropped instead of corrupting JSON',()=>{
  const {ctx}=makeContext();
  const ok={'100':100,'12.5':12.5,'-2':-2,'+3':3,'.5':0.5,'1e3':1000,'007':7};
  for(const [raw,expected] of Object.entries(ok)){
    const f=ctx.jsonModifierFieldFromConfig(field('v',raw));
    assert.equal(f.value,expected,raw);assert.equal(f.type,'number');
  }
  for(const raw of ['','   ','abc','1,5','0x10','Infinity','NaN','1 2','--1','1e']){
    assert.equal(ctx.jsonModifierFieldFromConfig(field('v',raw)),null,raw);
  }
  assert.equal(ctx.jsonModifierFieldFromConfig(field('v','0','text')).value,'0');
  assert.equal(ctx.jsonModifierFieldFromConfig(field('v',null,'text')).value,'');
  setup(ctx,[rule(URL_A,[field('good','1'),field('bad','not-a-number'),field('worse','1,5')])]);
  assert.equal(apply(ctx,URL_A,'{"good":0,"bad":0,"worse":0}'),'{"good":1,"bad":0,"worse":0}');
  setup(ctx,[rule(URL_A,[field('bad','not-a-number')])]);
  assert.equal(apply(ctx,URL_A,'{"bad":0}'),null,'a rule with no valid fields is ignored');
});

test('157 prototype-pollution keys and malformed paths are rejected before parsing',()=>{
  const {ctx}=makeContext();
  for(const key of ['__proto__.x','a.constructor.prototype.y','a.__proto__','a..b','   ','a. prototype.x']){
    assert.equal(ctx.jsonModifierPathSegments(key),null,key);
    assert.equal(ctx.jsonModifierFieldFromConfig(field(key,'1')),null,key);
  }
  setup(ctx,[rule(URL_A,[
    field('__proto__.polluted','1'),field('constructor.prototype.polluted','1'),field('a..b','1')
  ])]);
  assert.equal(ctx.STATE.jsonModifierRuleCount,0);
  assert.equal(apply(ctx,URL_A,'{"safe":1}'),null);
  assert.equal(vm.runInContext('({}).polluted',ctx),undefined);
  assert.equal(vm.runInContext('Object.prototype.polluted',ctx),undefined);
});

test('157 invalid or non-JSON bodies keep the original response; leading BOM and array roots are supported',()=>{
  const {ctx}=makeContext();
  setup(ctx,[rule(URL_A,[field('display','100')])]);
  for(const body of ['','   ','<html>error</html>','{bad json','{"display":1','"text"','123','null','true','[]']){
    assert.equal(apply(ctx,URL_A,body),null,JSON.stringify(body));
  }
  assert.equal(apply(ctx,URL_A,JSON.stringify({display:1})),'{"display":100}');
  assert.equal(apply(ctx,URL_A,'\uFEFF'+JSON.stringify({display:1})),'{"display":100}');
  setup(ctx,[rule(URL_A,[field('1','5')])]);
  assert.equal(apply(ctx,URL_A,'[1,2,3]'),'[1,5,3]');
});

test('157 master switch, per-URL switch, wrong mode and duplicate URLs are handled deterministically',()=>{
  const {ctx}=makeContext();
  setup(ctx,[rule(URL_A,[field('display','100')])],false);
  assert.equal(ctx.STATE.jsonModifierIndex,null);
  ctx.CONFIG.jsonResponseModifier.mode='replace_body';ctx.rebuildJSONModifierIndex();
  assert.equal(ctx.STATE.jsonModifierIndex,null);
  setup(ctx,[rule(URL_A,[field('display','100')],false)]);
  assert.equal(ctx.STATE.jsonModifierRuleCount,0);
  assert.equal(ctx.jsonModifierRuleForURL(URL_A),null);
  setup(ctx,[
    rule(URL_A,[field('display','1')]),
    rule(URL_A,[field('display','2'),field('added','3')])
  ]);
  assert.equal(ctx.STATE.jsonModifierRuleCount,1);
  assert.equal(apply(ctx,URL_A,'{"display":0}'),'{"display":2,"added":3}');
  ctx.CONFIG.jsonResponseModifier.rules={};ctx.rebuildJSONModifierIndex();
  assert.equal(ctx.STATE.jsonModifierIndex,null);
});

test('157 hot reload rebuilds the exact-URL index from prefs without restarting the agent',()=>{
  const {ctx}=makeContext();
  setup(ctx,[rule(URL_A,[field('display','100')])]);
  assert.equal(apply(ctx,URL_A,'{"display":1}'),'{"display":100}');
  // Simulate APFPrefsDidChangeNotification -> FridaController {type:prefs} -> agent.
  ctx.applyAgentPrefs({jsonResponseModifier:config([rule(URL_A.replace('page=1','page=2'),[field('display','200')])])});
  assert.equal(ctx.STATE.jsonModifierRuleCount,1);
  assert.equal(apply(ctx,URL_A,'{"display":1}'),null);
  assert.equal(apply(ctx,URL_A.replace('page=1','page=2'),'{"display":1}'),'{"display":200}');
  ctx.applyAgentPrefs({jsonResponseModifier:config([rule(URL_A,[field('display','300')])],false)});
  assert.equal(ctx.STATE.jsonModifierIndex,null);
  assert.equal(apply(ctx,URL_A,'{"display":1}'),null);
});

test('157 data path returns owned replacement data, skips GZIP and never drops the previous live buffer early',()=>{
  const {ctx}=makeContext();
  const bridge=installBridge(ctx);
  setup(ctx,[rule(URL_A,[field('display','100'),field('status','100')])]);

  const original=bridge.mkData('{"display":5,"status":1,"message":"OK"}');
  const first=ctx.maybeModifyJSONResponseData(URL_A,original);
  assert.ok(first);assert.notEqual(first,original);assert.equal(first.handle&&first.handle.owned,true);
  assert.equal(ctx.STATE.jsonModifierLastData,first);
  assert.deepEqual(JSON.parse(bridge.state.outputs[0]),{display:100,status:100,message:'OK'});
  assert.equal(original.text,'{"display":5,"status":1,"message":"OK"}','original data object is untouched');

  const second=ctx.maybeModifyJSONResponseData(URL_A,original);
  assert.ok(second);assert.notEqual(second,first);
  assert.equal(first.released,true,'previous owning buffer is released only after the next successful rewrite');
  assert.equal(ctx.STATE.jsonModifierLastData,second);

  const gzip=bridge.mkData('{"display":5}',[0x1f,0x8b]);
  const before=bridge.state.releases.length;
  assert.equal(ctx.maybeModifyJSONResponseData(URL_A,gzip),null);
  assert.equal(ctx.STATE.jsonModifierLastData,second);
  assert.equal(bridge.state.releases.length,before);

  const sentinel=ctx.STATE.jsonModifierLastData;
  ctx.ObjC.classes.NSString.alloc=()=>{throw Error('synthetic bridge failure');};
  assert.equal(ctx.maybeModifyJSONResponseData(URL_A,original),null);
  assert.equal(ctx.STATE.jsonModifierLastData,sentinel,'bridge failure keeps the last live buffer');
});

test('157 unmatched URL and disabled config never build or return replacement data',()=>{
  const {ctx}=makeContext();
  const bridge=installBridge(ctx);
  setup(ctx,[rule(URL_A,[field('display','100')])],false);
  const original=bridge.mkData('{"display":5}');
  assert.equal(ctx.maybeModifyJSONResponseData(URL_A,original),null);
  assert.equal(bridge.state.decoded,0,'disabled config must not decode the body');
  setup(ctx,[rule(URL_A,[field('display','100')])]);
  assert.equal(ctx.maybeModifyJSONResponseData('https://gpartner.deliverynow.vn/other',original),null);
  assert.equal(bridge.state.decoded,0,'unmatched URL must not decode the body');
  assert.equal(bridge.state.outputs.length,0);
});

test('157 agent hook rewrites the chunk inside didReceiveData and leaves sendRequest/completion intact (159 wiring)',()=>{
  const didReceive=agent.indexOf("'- shpNetworkingModule:shpRequest:didReceiveData:'");
  const rewrite=agent.indexOf('var rewritten = toolProcessResponseChunk(url, st, req, data);');
  assert.ok(didReceive>0&&rewrite>didReceive);
  assert.ok(rewrite-didReceive<2500,'rewrite stays inside the didReceiveData onEnter handler');
  assert.match(agent,/if \(len > 0 && \(STATE\.jsonModifierIndex \|\| STATE\.respWatch\)\) \{/);
  assert.match(agent,/if \(rewritten\) \{ args\[4\] = rewritten\.handle; data = rewritten; len = data\.length\(\)\.valueOf\(\); \}/);
  assert.doesNotMatch(agent.slice(agent.indexOf("'- sendRequest:responseType:incrementalUpdates:responseSender:'"),didReceive),/toolProcessResponseChunk|maybeModifyJSONResponseData/);
});

test('157 single-message logging, build metadata and UI/menu integration are consistent',()=>{
  const {ctx,events}=makeContext();
  const n=events.length;ctx.sendLog('synthetic 157 log');
  const sent=events.slice(n);
  assert.equal(sent.length,1);assert.equal(sent[0].lines[0],'synthetic 157 log');
  assert.equal(JSON.parse(sent[0].lines[1].slice(10)).message,'synthetic 157 log');

  assert.match(agent,/var AUTOPICK_AGENT_BUILD = 162;/);
  assert.equal(fs.readFileSync('frida-agent.js','utf8').replace(/\r\n/g,'\n'),fs.readFileSync('Sources/frida-agent-bundle.js','utf8').replace(/\r\n/g,'\n'));
  assert.match(fs.readFileSync('Sources/Info.plist','utf8'),/<key>CFBundleVersion<\/key>\s*<string>162<\/string>/);
  assert.match(fs.readFileSync('project.yml','utf8'),/CURRENT_PROJECT_VERSION: "162"/);
  const workflow=fs.readFileSync('.github/workflows/build.yml','utf8');
  assert.match(workflow,/grep -Fx "162"/);assert.match(workflow,/AutoPick-Build162\.xcresult/);

  const controller=fs.readFileSync('Sources/APFJSONModifierController.m','utf8');
  for(const id of ['jsonModifierEnabled'])assert.match(controller,new RegExp('@"'+id+'"'));
  assert.match(controller,/prefs\.jsonResponseModifier = config;\s*\[prefs save\];/);
  const main=fs.readFileSync('Sources/APFMainTabController.m','utf8');
  assert.match(main,/#import "APFJSONModifierController\.h"/);
  assert.match(main,/JSON Response Modifier · %@/);
  assert.match(main,/- \(void\)openJSONModifier \{/);
  assert.match(fs.readFileSync('Sources/APFMenu.m','utf8'),/JSON Response Modifier: %@/);
});
