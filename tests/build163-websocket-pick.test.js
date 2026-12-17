'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const relay=require('../server/websocket-relay.js');

const wsH=fs.readFileSync('Sources/APFWebSocketClient.h','utf8');
const wsM=fs.readFileSync('Sources/APFWebSocketClient.m','utf8');
const host=fs.readFileSync('Sources/TestViewController.m','utf8');
const relaySource=fs.readFileSync('server/websocket-relay.js','utf8');
const project=fs.readFileSync('project.yml','utf8');
const workflow=fs.readFileSync('.github/workflows/build.yml','utf8');
const codemagic=fs.readFileSync('codemagic.yaml','utf8');

test('Build 163: native WebSocket client targets the exact Render /ws relay, without token or extra query',()=>{
  assert.match(wsH,/FOUNDATION_EXPORT NSString \*const APFWebSocketDefaultURLString;/);
  assert.match(wsM,/NSString \*const APFWebSocketDefaultURLString = @"wss:\/\/ws-opsk\.onrender\.com\/ws";/);
  assert.match(wsM,/webSocketTaskWithURL:url/);
  assert.match(wsM,/receiveMessageWithCompletionHandler/);
  assert.match(wsM,/sendMessage:message completionHandler/);
  assert.match(wsM,/sendPingWithPongReceiveHandler/);
  assert.match(wsM,/NSURLSessionWebSocketDelegate/);
  assert.match(wsM,/didOpenWithProtocol/);
  assert.match(wsM,/didCloseWithCode:\(NSURLSessionWebSocketCloseCode\)closeCode/);
  assert.match(wsM,/didCompleteWithError/);
  assert.doesNotMatch(wsM,/\btoken\b/i,'relay integration must not require a token');
  assert.doesNotMatch(wsH,/\btoken\b/i);
  assert.doesNotMatch(relaySource,/\btoken\b/i);
});

test('Build 163: client reconnects with backoff, enforces ping/pong and connect timeout, and disconnects cleanly',()=>{
  assert.match(wsM,/static const NSTimeInterval delays\[\] = \{ 1, 2, 4, 8, 15, 30 \};/);
  assert.match(wsM,/NSUInteger index = MIN\(self\.reconnectAttempts, \(NSUInteger\)5\);/);
  assert.match(wsM,/static const NSTimeInterval APFWebSocketPingInterval = 20\.0;/);
  assert.match(wsM,/static const NSTimeInterval APFWebSocketPongTimeout = 8\.0;/);
  assert.match(wsM,/static const NSTimeInterval APFWebSocketConnectTimeout = 30\.0;/);
  assert.match(wsM,/scheduleReconnectWithReason/);
  assert.match(wsM,/self\.reconnectAttempts = 0;/);
  assert.match(wsM,/cancelWithCloseCode:NSURLSessionWebSocketCloseCodeNormalClosure/);
  assert.match(wsM,/if \(self\.manuallyClosed \|\| self\.reconnectTimer\) return;/);
  assert.match(wsM,/self\.manuallyClosed = NO;/);
  assert.match(wsM,/ensureConnected/);
});

test('Build 163: parser accepts single/multiple ID JSON and plain text, rejects relay controls/duplicates/invalid IDs',()=>{
  assert.match(wsM,/APFWebSocketMaxOrderIDs = 500/);
  assert.match(wsM,/APFWebSocketMaxSafeInteger = 9007199254740991ULL/);
  assert.match(wsM,/NSJSONReadingFragmentsAllowed/);
  for(const key of ['orderIds','order_ids','orderId','order_id','deliveryOrderIds','delivery_order_ids','deliveryOrderId','delivery_order_id','ids','id']) {
    assert.ok(wsM.includes('@"'+key+'"'),'parser key '+key);
  }
  assert.match(wsM,/NSArray<NSString \*> \*primaryKeys = @\[@"orderIds"/);
  assert.match(wsM,/if \(!foundPrimary && dict\[@"id"\]\)/,'generic id only acts as fallback');
  assert.match(wsM,/if \(\[@\[@"ready", @"pong", @"peer_offline", @"peers", @"ping", @"error", @"ack"\] containsObject:type\]\) return;/);
  assert.match(wsM,/APFWSIsBooleanNumber/);
  assert.match(wsM,/if \(\[seen containsObject:number\]\) return;/);
  assert.match(wsM,/if \(part\.length > 1 && \[part hasPrefix:@"0"\]\) continue;/);
  assert.match(wsM,/componentsSeparatedByCharactersInSet:separators/);
  assert.match(wsM,/@"type": @"pick", @"orderIds": \[ids copy\]/);
  assert.match(wsM,/\+ \(NSArray<NSNumber \*> \*\)parseOrderIDsFromText:\(NSString \*\)text/);
  assert.match(wsM,/\+ \(NSString \*\)payloadForOrderIDs:\(NSArray<NSNumber \*> \*\)orderIDs/);
});

test('Build 163: TestViewController auto-connects, receives IDs and uses the WebSocket Batch PICK engine',()=>{
  assert.match(host,/#import "APFWebSocketClient\.h"/);
  assert.match(host,/@property \(nonatomic, strong\) APFWebSocketClient \*wsClient;/);
  assert.match(host,/\[self buildUI\];\s*\[self wireFrida\];\s*\[self setupWebSocket\];/);
  assert.match(host,/\[self buildModeAndRadiusCard\];\s*\[self buildWebSocketCard\];\s*\/\/ Order-first dashboard/);
  assert.match(host,/\[self\.wsClient connect\];/);
  assert.match(host,/self\.wsReceiveModeControl\.selectedSegmentIndex = 1;/);
  assert.match(host,/\[self\.wsClient ensureConnected\];/);
  assert.match(host,/\[self\.wsClient disconnect\];/);
  assert.match(host,/self\.wsClient\.idsHandler = \^\(NSArray<NSNumber \*> \*orderIDs\)/);
  assert.match(host,/self\.wsClient\.statusHandler = \^\(NSString \*status, BOOL connected, NSString \*detail\)/);
  assert.match(host,/self\.wsClient\.messageHandler = \^\(NSString \*text\)/);
  assert.doesNotMatch(host,/wsIDsField|wsSendTapped|wsSendRow|wsSendButton|Nhập ID:/);
  assert.match(host,/- \(void\)handleWebSocketOrderIDs:\(NSArray<NSNumber \*> \*\)orderIDs \{[\s\S]{0,250}if \(self\.wsAutoSendSwitch\.isOn\) \{[\s\S]{0,300}return;\s*\}[\s\S]{0,500}if \(\[self wsPickImmediately\]\) \{[\s\S]{0,250}\[self dispatchWebSocketPickIDs:orderIDs\];[\s\S]{0,400}\[self enqueueWebSocketConfirmationForIDs:orderIDs\];/);
  assert.match(host,/- \(void\)dispatchWebSocketPickIDs:\(NSArray<NSNumber \*> \*\)orderIDs \{[\s\S]{0,2000}\[\[FridaController shared\] manualPickWebSocketBatchIDs:orderIDs\];/);
  assert.match(host,/if \(!\[\[FridaController shared\] isAttached\]\) \{[\s\S]{0,300}Chưa Attach Foody; chưa gửi PICK\./);
  assert.match(host,/NSString \*type = \[message\[@"type"\] isKindOfClass:NSString\.class\] \? message\[@"type"\] : @"";/);
  assert.match(host,/\[type isEqualToString:@"ready"\]/);
  assert.match(host,/\[type isEqualToString:@"peer_offline"\]/);
});

test('Build 163: project, CI verify lists and build configs include APFWebSocketClient',()=>{
  for(const f of ['APFWebSocketClient.m','APFWebSocketClient.h'])assert.ok(project.includes('Sources/'+f),f);
  assert.match(workflow,/APFWebSocketClient; do/);
  assert.match(codemagic,/APFWebSocketClient; do/);
});

function wsConnect(url){
  return new Promise((resolve,reject)=>{
    const ws=new WebSocket(url);
    const messages=[];
    const waiters=[];
    ws.addEventListener('message',event=>{
      const text=typeof event.data==='string'?event.data:String(event.data);
      messages.push(text);
      for(let i=waiters.length-1;i>=0;i--){
        if(waiters[i].test(text)){const w=waiters.splice(i,1)[0];clearTimeout(w.timer);w.resolve(text);}
      }
    });
    ws.addEventListener('error',event=>{if(!opened)reject(new Error('ws error'));});
    let opened=false;
    ws.addEventListener('open',()=>{opened=true;resolve({
      ws,messages,
      waitFor(test,timeoutMs=3000){
        const found=messages.find(test);
        if(found!==undefined)return Promise.resolve(found);
        return new Promise((res,rej)=>{
          const w={test,resolve:res};
          w.timer=setTimeout(()=>{const idx=waiters.indexOf(w);if(idx>=0)waiters.splice(idx,1);rej(new Error('timeout waiting for ws message'));},timeoutMs);
          waiters.push(w);
        });
      },
      send:text=>ws.send(text),
      close:()=>new Promise(done=>{
        if(ws.readyState===WebSocket.CLOSED){done();return;}
        ws.addEventListener('close',()=>done(),{once:true});
        ws.close();
      })
    });});
  });
}

test('Build 163 relay: plain /ws broadcasts multi-ID JSON and plain-text batches between two apps, excluding sender',async(t)=>{
  if(typeof WebSocket!=='function'){t.skip('global WebSocket unavailable in this Node version');return;}
  await new Promise((resolve,reject)=>{
    relay.server.once('error',reject);
    relay.server.listen(0,'127.0.0.1',resolve);
  });
  const port=relay.server.address().port;
  let a=null,b=null;
  try{
    const health=await new Promise((resolve,reject)=>{
      http.get({host:'127.0.0.1',port,path:'/health'},res=>{
        let body='';res.setEncoding('utf8');res.on('data',c=>{body+=c;});res.on('end',()=>resolve({status:res.statusCode,body}));
      }).on('error',reject);
    });
    assert.equal(health.status,200);
    assert.match(health.body,/"ok":true/);

    a=await wsConnect('ws://127.0.0.1:'+port+'/ws');
    b=await wsConnect('ws://127.0.0.1:'+port+'/ws');
    await a.waitFor(m=>{try{return JSON.parse(m).type==='ready';}catch(e){return false;}});
    const readyB=JSON.parse(await b.waitFor(m=>{try{return JSON.parse(m).type==='ready';}catch(e){return false;}}));
    assert.equal(readyB.room,'default');

    const payloadA=JSON.stringify({type:'pick',orderIds:[111222333,444555666,777888999]});
    a.send(payloadA);
    assert.equal(await b.waitFor(m=>m===payloadA),payloadA);
    await new Promise(r=>setTimeout(r,60));
    assert.ok(!a.messages.includes(payloadA),'sender must not receive its own broadcast');

    const payloadB='900111222, 900333444, 900555666';
    b.send(payloadB);
    assert.equal(await a.waitFor(m=>m===payloadB),payloadB);
    await new Promise(r=>setTimeout(r,60));
    assert.ok(!b.messages.includes(payloadB),'reverse direction must not echo to sender');
  } finally {
    if(a)await a.close();
    if(b)await b.close();
    await new Promise(resolve=>relay.server.close(()=>resolve()));
  }
});
