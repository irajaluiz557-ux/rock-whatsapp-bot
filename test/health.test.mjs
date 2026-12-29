import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryRatio,recoveryHistory,canRecover,MEMORY_HIGH} from '../lib/health.mjs';
test('pressão de memória usa working set e ignora limite desconhecido',()=>{
 assert.ok(memoryRatio(946,0,954)>MEMORY_HIGH);
 assert.ok(memoryRatio(946,200,954)<MEMORY_HIGH);
 assert.equal(memoryRatio(123,0,Infinity),null);
 assert.equal(memoryRatio(123,0,0),null);
});
test('limita a recuperação a três tentativas em uma janela móvel',()=>{
 const t=Date.now();
 assert.equal(canRecover([t-1000,t-2000],t),true);
 assert.equal(canRecover([t-1000,t-2000,t-3000],t),false);
 assert.deepEqual(recoveryHistory([t-31*60*1000,t-60000,t+1000,null],t),[t-60000]);
});
