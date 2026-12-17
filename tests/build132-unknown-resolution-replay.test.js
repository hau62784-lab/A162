const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const menu = fs.readFileSync(path.join(root, 'Sources/APFMenu.m'), 'utf8');
const menuH = fs.readFileSync(path.join(root, 'Sources/APFMenu.h'), 'utf8');
const controller = fs.readFileSync(path.join(root, 'Sources/FridaController.m'), 'utf8');
const agent = fs.readFileSync(path.join(root, 'Sources/frida-agent-bundle.js'), 'utf8');
const standalone = fs.readFileSync(path.join(root, 'frida-agent.js'), 'utf8');

test('Build138 UNKNOWN reconciliation decisions persist and replay only after target recovery handshake', () => {
  assert.match(menuH, /unknownPickResolutionReplayRecords/);
  assert.match(menu, /AutoPickPro_UnknownPickResolutionReplay_V1/);
  assert.match(menu, /APFStoreUnknownPickResolutionReplayRecord\(/);
  assert.match(menu, /completeUnknownPickResolutionReplayForRequestIds:/, 'agent ACK removes only applied native replay decisions');
  assert.match(menu, /if \(\[result\[@"restored"\] boolValue\]\) \{[\s\S]*?return;/,
    'restored UNKNOWN updates the local ledger and exits before any user notification/log');
  assert.match(controller, /innerType isEqualToString:@"pick_recovery_ready"[\s\S]*?replay_unknown_resolutions/,
    'native replay is sent only after the Agent confirms migration and restore are complete');
  assert.doesNotMatch(controller.slice(controller.indexOf('FRIDA.HOOK.SCRIPT_READY'), controller.indexOf('if (self.logHandler)', controller.indexOf('FRIDA.HOOK.SCRIPT_READY'))),
    /replay_unknown_resolutions/, 'SCRIPT_READY must not race target startup recovery');
  assert.match(controller, /innerType isEqualToString:@"unknown_replay_ack"[\s\S]*?completeUnknownPickResolutionReplayForRequestIds:/);
  assert.match(agent, /type === 'replay_unknown_resolutions'/);
  assert.match(agent, /sendEvent\('pick_recovery_ready'/);
  assert.match(agent, /sendEvent\('unknown_replay_ack'/);
  assert.match(agent, /var replayOnly = data\.replay === true/);
  assert.match(agent, /persistResolvedPickRequestId\(requestId\)/);
  assert.match(agent, /PICK_REQUEST_RESOLVED_STORE_KEY/);
  assert.equal(agent, standalone, 'bundled and standalone agent source must remain byte-identical');
});
