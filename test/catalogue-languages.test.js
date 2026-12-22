import test from 'node:test';
import assert from 'node:assert/strict';
import {isPocketSetIn,languageName,CATALOGUE_LANGUAGES} from '../shared-catalogue.js';

test('Pocket sets are recognised without hiding real Japanese sets that look like Pocket IDs',()=>{
 // In English the Pocket pattern is any letter plus digits; in other languages S1a or M1L are real sets.
 assert.equal(isPocketSetIn({id:'A1'},'en'),true);
 assert.equal(isPocketSetIn({id:'sv01'},'en'),false);
 for(const id of ['S1a','M1L','M2a','SV1a','SM1S','XY1'])assert.equal(isPocketSetIn({id},'ja'),false,id);
 for(const id of ['A1','A1a','B1','P-A'])assert.equal(isPocketSetIn({id},'ja'),true,id);
 assert.equal(isPocketSetIn({id:'S12',serie:{id:'tcgp'}},'ja'),true);
 assert.equal(languageName('ja'),'日本語 (Japanese)');assert.equal(languageName('xx'),'xx');
 assert.equal(Object.hasOwn(CATALOGUE_LANGUAGES,'zh-cn'),true);
});
