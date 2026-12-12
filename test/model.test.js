import test from 'node:test';
import assert from 'node:assert/strict';
import {applyWants,decodeBackup,encodeBackup,mergeWants} from '../model.js';

test('v1 backups migrate without loss or duplicate records',()=>{
 const decoded=decodeBackup({format:'pokedex-hunt-wants',version:1,red:[25,25,100],orange:[25,101,101]});
 assert.deepEqual(decoded,{25:'red',100:'red',101:'orange'});
 assert.deepEqual(encodeBackup(decoded),{format:'pokedex-hunt-wants',version:1,red:[25,100],orange:[101]});
});

test('existing add and merge rules keep red as the stronger priority',()=>{
 assert.deepEqual(applyWants({25:'orange'},[25],[100]),{25:'red',100:'orange'});
 assert.deepEqual(mergeWants({25:'orange',100:'red'},{25:'red',100:'orange',101:'orange'}),{25:'red',100:'red',101:'orange'});
});

test('v1 validation rejects invalid numbers and formats',()=>{
 assert.throws(()=>decodeBackup({format:'other',version:1,red:[],orange:[]}));
 assert.throws(()=>decodeBackup({format:'pokedex-hunt-wants',version:1,red:[0],orange:[]}));
 assert.throws(()=>decodeBackup({format:'pokedex-hunt-wants',version:1,red:[],orange:[1026]}));
});
