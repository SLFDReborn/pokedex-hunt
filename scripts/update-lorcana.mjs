import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {normalizeLorcanaCatalogue} from '../lorcana-core.js';
const url='https://lorcanajson.org/files/current/en/allCards.json';
const input=process.argv[2];
let raw;
if(input)raw=JSON.parse(await readFile(input,'utf8'));
else {const response=await fetch(url);if(!response.ok)throw Error(`Catalogue download failed: ${response.status}`);raw=await response.json();}
let previous;try{previous=JSON.parse(await readFile('data/lorcana-en.json','utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
const catalogue=normalizeLorcanaCatalogue(raw,previous);
if(catalogue.cards.length<1000)throw Error('Unexpectedly small catalogue; existing file retained.');
await mkdir('data',{recursive:true});
await writeFile('data/lorcana-en.json',JSON.stringify(catalogue)+'\n');
console.log(`Saved ${catalogue.cards.length} English printings (${catalogue.generatedOn}).`);
