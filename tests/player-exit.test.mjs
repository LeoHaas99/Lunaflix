import test from 'node:test';import assert from 'node:assert/strict';import {PlayerExitMonitor} from '../app/player-exit.mjs';
test('checks active player every two seconds and notifies once on exit',async()=>{
 let running=true,calls=0,exits=0;const monitor=new PlayerExitMonitor(async()=>{calls++;return running;},async()=>{exits++;});
 monitor.started();await monitor.poll(20000);await monitor.poll(21000);assert.equal(calls,1);running=false;await monitor.poll(22000);assert.equal(exits,1);await monitor.poll(24000);assert.equal(calls,2);await monitor.poll(37000);assert.equal(calls,3);assert.equal(exits,1);
});
test('failed process check does not report closure and can retry',async()=>{
 let fail=true,exits=0;const monitor=new PlayerExitMonitor(async()=>{if(fail)throw Error('unavailable');return false;},async()=>exits++);monitor.started();await assert.rejects(monitor.poll(20000));assert.equal(exits,0);fail=false;await monitor.poll(22000);assert.equal(exits,1);
});
