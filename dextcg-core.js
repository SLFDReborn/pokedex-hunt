import {exactKey as key,mergeQuantity} from './collection.js?v=0.13.19';
const fold=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/&/g,'and').replace(/[^a-z0-9]/g,'');
const setName=value=>fold(value).replace(/^ex(?=[a-z])/,'').replace(/blackstar(?=promos)/,'');
const setId=value=>String(value||'').toLowerCase().replace(/pt/g,'.').replace(/\d+/g,n=>String(Number(n)));
const number=value=>fold(String(value||'').split('/')[0]).replace(/^0+(?=\d)/,'');

// Parse quoted delimiters/newlines and escaped quotes; never evaluate CSV cells.
// Wishlist imports stay small (the server merges one batch); collection imports may be a whole collection, so they are read in full
// and saved in chunks later.
export const DEX_LIMITS={wishlist:{rows:10000,bytes:5*1024*1024},owned:{rows:200000,bytes:40*1024*1024}};
export function parseDexCsv(source,maxRows=DEX_LIMITS.wishlist.rows){
 const text=source.replace(/^\uFEFF/,'');
 const first=text.split(/\r?\n/,1)[0];
 const delimiter=[';',',','\t'].sort((a,b)=>first.split(b).length-first.split(a).length)[0];
 const records=[];let cells=[],cell='',quoted=false,closed=false,line=1,start=1;
 const push=()=>{cells.push(cell);if(cells.some(value=>value.trim()))records.push({line:start,cells});cells=[];cell='';closed=false;start=line+1;if(records.length>maxRows+1)throw Error(`Use files with at most ${maxRows.toLocaleString('en')} rows.`)};
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++}else{quoted=false;closed=true}}else{cell+=c;if(c==='\n')line++}continue}
  if(c===delimiter){cells.push(cell);cell='';closed=false}
  else if(c==='\r'||c==='\n'){push();if(c==='\r'&&text[i+1]==='\n')i++;line++;start=line}
  else if(c==='"'&&!cell&&!closed)quoted=true;
  else if(c==='"'||(closed&&!/\s/.test(c)))throw Error(`Invalid CSV quoting near line ${line}.`);
  else if(!closed)cell+=c;
 }
 if(quoted)throw Error('The CSV ends inside a quoted field.');
 if(cell||cells.length)push();
 if(!records.length)throw Error('The CSV is empty.');
 const headers=records.shift().cells.map(fold);
 for(const name of ['locale','set','id','number','name','quantity','folderquantity'])if(!headers.includes(name))throw Error(`Missing DexTCG column: ${name}.`);
 if(new Set(headers).size!==headers.length)throw Error('The CSV contains duplicate column names.');
 return records.map(record=>({line:record.line,error:record.cells.length!==headers.length?'Column count does not match the header.':null,values:Object.fromEntries(headers.map((name,i)=>[name,(record.cells[i]||'').trim()]))}));
}

// DexTCG's Locale column → catalogue language. Wishlist imports are English-only; collection imports accept every language the catalogue has.
export const LOCALE_LANGUAGE={international:'en',english:'en',en:'en',enus:'en',engb:'en',japanese:'ja',simplifiedchinese:'zh-cn',traditionalchinese:'zh-tw',korean:'ko',french:'fr',german:'de',spanish:'es',italian:'it',portuguese:'pt',dutch:'nl'};

function prepareRow(record,file,owned=false){
 const v=record.values,row={file,line:record.line,sourceId:v.id,locale:v.locale,set:v.set,number:v.number,name:v.name,variant:v.variant||'standard',language:'en',quantity:0,status:'skipped',reason:record.error||''};
 if(row.reason)return row;
 if(owned&&v.type&&!['collection','standard'].includes(fold(v.type)))return {...row,reason:`Rows of type “${v.type}” are not counted; the collection rows hold the copies you own.`};
 const language=LOCALE_LANGUAGE[fold(v.locale)];
 if(!language||(!owned&&language!=='en'))return {...row,reason:`Unsupported locale: ${v.locale||'unspecified'}.${owned?'':' English cards only.'}`};
 row.language=language;
 if(language==='en'&&/^(?:jpn|jap|jp|ja|cn|chn|zh|chs|cht|kor|kr|ko)[_-]/i.test(v.id))return {...row,reason:`Non-English source card ID: ${v.id}.`};
 const placeholder=Boolean(v.placeholder)&&!['false','0','no'].includes(v.placeholder.toLowerCase());
 if(owned){
  // A DexTCG export mixes row types: "collection" rows hold the copies you own, "standard" rows are folder entries that repeat them
  // (the larger count wins later); deck and smart-folder rows only point at cards that are already counted.
  if(placeholder)return {...row,reason:'Placeholder row: a card in the folder that you do not own.'};
  if(v.type&&!['collection','standard'].includes(fold(v.type)))return {...row,reason:`Rows of type “${v.type}” are not counted; the collection rows hold the copies you own.`};
 }else if((v.type&&fold(v.type)!=='standard')||placeholder)return {...row,reason:'Placeholder or unsupported row type.'};
 if(owned){
  // Owned copies are the Quantity column; Folder Quantity only says how many a folder wants.
  if(!/^\d+$/.test(v.quantity)||Number(v.quantity)>9999)return {...row,reason:'Quantity must be a whole number from 0 to 9999.'};
  row.quantity=Number(v.quantity);
  if(!row.quantity)return {...row,reason:'Quantity is 0: no copies owned.'};
 }else{
  if(!/^\d+$/.test(v.folderquantity)||!/^\d+$/.test(v.quantity)||Number(v.folderquantity)>999||Number(v.quantity)>999)return {...row,reason:'Quantity and Folder Quantity must be whole numbers from 0 to 999.'};
  row.quantity=Math.max(0,Number(v.folderquantity)-Number(v.quantity));
  if(!row.quantity)return {...row,reason:'No missing copies (Folder Quantity minus Quantity).'};
 }
 if(!v.set||!number(v.number)||!v.name)return {...row,reason:'Missing set, card number or card name.'};
 const variant=row.variant.toLowerCase().replace(/\s+/g,' ').trim();
 return {...row,variant,status:'pending',reason:''};
}

// owned=true reads the Quantity column as copies owned (collection import); otherwise rows describe missing copies for wishlists.
// catalogue is the English index ({sets}); catalogues maps other language codes to their index. loadSet(setId, language) returns a set's cards.
// English rows match a set by name (the source ID as a hint) and a card by number plus name. Other languages cannot: DexTCG names are English
// while the catalogue's are not, so a set is matched by its code (DexTCG "jpn_sv1a" is TCGdex "SV1a") and a card by its number alone.
export async function resolveDexRows(files,{catalogue,catalogues={},loadSet,current=()=>true,progress=()=>{},owned=false}){
 const rows=[],limit=DEX_LIMITS[owned?'owned':'wishlist'];
 for(const file of files){
  try{
   if(file.size>limit.bytes)throw Error(`Maximum CSV file size is ${limit.bytes/1024/1024} MB.`);
   const bytes=new Uint8Array(await file.arrayBuffer());
   const encoding=bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':'utf-8';
   const parsed=parseDexCsv(new TextDecoder(encoding,{fatal:true}).decode(bytes),limit.rows);
   for(const record of parsed)rows.push(prepareRow(record,file.name,owned));
   if(rows.length>limit.rows)throw Error(`Choose at most ${limit.rows.toLocaleString('en')} CSV rows per import.`);
  }catch(error){if(rows.length>limit.rows)throw error;rows.push({file:file.name,line:0,status:'skipped',reason:error.message})}
 }
 const setJobs=new Map(),setChoice=new Map(),ambiguous=[];
 const foreignSetCode=sourceId=>fold(sourceId.slice(0,sourceId.lastIndexOf('-')).replace(/^[a-z]{2,4}_/i,''));
 for(const row of rows.filter(row=>row.status==='pending')){
  const lang=row.language,index=lang==='en'?catalogue:catalogues[lang];
  if(!index?.sets?.length){row.status='skipped';row.reason=`No ${row.locale} catalogue yet. A catalogue administrator can import that language under Profile → Shared catalogue administration.`;continue}
  const externalSet=row.sourceId.slice(0,row.sourceId.lastIndexOf('-')),choiceKey=lang+'\u0000'+setName(row.set)+'\u0000'+setId(externalSet);
  if(!setChoice.has(choiceKey)){
   if(lang==='en'){
    const named=index.sets.filter(set=>setName(set.name)===setName(row.set));
    const identified=index.sets.filter(set=>setId(set.id)===setId(externalSet)),intersection=named.filter(set=>identified.some(candidate=>candidate.id===set.id));
    setChoice.set(choiceKey,named.length>1&&intersection.length?intersection:named.length?named:identified);
   }else{
    const code=foreignSetCode(row.sourceId);
    // A set matches by its provider ID or code, or by an alias the pack builder recorded for DexTCG's different spelling (xy5t for XY5-Bt).
    setChoice.set(choiceKey,index.sets.filter(set=>fold(set.id)===code||(set.code&&fold(set.code)===code)||(set.aliases||[]).some(alias=>fold(alias)===code)));
   }
  }
  const candidates=setChoice.get(choiceKey);
  // Two catalogue sets can share a DexTCG code (Emerald Break is XY6 and XY6-B); the cards then decide which one it is.
  if(candidates.length>1&&lang!=='en'){row.candidates=candidates.map(set=>({id:set.id,supplement:Boolean(set.supplement)}));ambiguous.push(row);continue}
  if(candidates.length!==1){row.status='skipped';row.reason=candidates.length?`Set matches more than one ${row.locale==='International'?'English':row.locale} set; not guessed.`:`${lang==='en'?'English':row.locale} set not found in the available catalogue.`;continue}
  row.setId=candidates[0].id;
  const jobKey=lang+'\u0000'+row.setId;
  if(!setJobs.has(jobKey))setJobs.set(jobKey,{language:lang,setId:row.setId,rows:[]});
  setJobs.get(jobKey).rows.push(row);
 }
 // Other languages: the number, narrowed by the printed total ("26/103") when the set mixes several totals (Start Deck 100's 414 and 100 card lists).
 const cleanNumber=value=>String(value||'').replace(/^0+(?=\d)/,'');
 const species=new Map(Object.entries(catalogue?.species||{}).map(([code,name])=>[fold(name),Number(code)]));
 const loaded=new Map();
 const loadIndexed=async(lang,id)=>{
  const loadKey=lang+'\u0000'+id;
  if(!loaded.has(loadKey)){
   const cards=await loadSet(id,lang),index=new Map();
   for(const card of cards){const k=lang==='en'?number(card.localId)+'\u0000'+fold(card.name):number(card.localId);index.set(k,[...(index.get(k)||[]),card]);if(lang!=='en'&&card.printedTotal){const t=number(card.localId)+'/'+cleanNumber(card.printedTotal);index.set(t,[...(index.get(t)||[]),card])}}
   loaded.set(loadKey,{cards,index});
  }
  return loaded.get(loadKey);
 };
 // Finds the cards of one set that a row can mean, and how it found them (best first): by number and printed total, by number, as a
 // basic energy of unnumbered energies, or by Pokémon species for old sets whose cards carry no printed number.
 const FORMS={'east sea':'ひがしのうみ','west sea':'にしのうみ'};
 const ENERGY={grass:'草',fire:'炎',water:'水',lightning:'雷',psychic:'超',fighting:'闘',darkness:'悪',metal:'鋼'};
 const PREFIX=/^(?:alolan|galarian|hisuian|paldean|dark|light|team|radiant|shining|mega|primal|origin|m)$|'s$/i;
 const speciesOf=name=>{
  const words=String(name||'').split(/\s+/).filter(Boolean);
  for(let start=0;start<Math.min(words.length,3);start++){
   if(start&&!words.slice(0,start).every(word=>PREFIX.test(word)))break;
   for(let length=Math.min(3,words.length-start);length>=1;length--){const found=species.get(fold(words.slice(start,start+length).join(' ')));if(found)return found}
  }
  return 0;
 };
 const matchInSet=(row,{cards,index},lang)=>{
  if(lang==='en'){
   const named=index.get(number(row.number)+'\u0000'+fold(row.name))||[];
   if(named.length)return {matches:named,kind:'name'};
   // English names differ between sources ("Bronzong 四", "Basic Grass Energy"); a number that only one card in the set has is still that card.
   const byNumber=cards.filter(card=>number(card.localId)===number(row.number));
   return byNumber.length===1?{matches:byNumber,kind:'number',approx:`Matched by number: the catalogue calls this card “${byNumber[0].name}”.`}:{matches:[],kind:'none'};
  }
  const total=cleanNumber(String(row.number).split('/')[1]);
  const exact=total&&index.get(number(row.number)+'/'+total);
  if(exact?.length)return {matches:exact,kind:'numberTotal'};
  const plain=index.get(number(row.number));
  if(plain?.length)return {matches:plain,kind:'number'};
  const energy=/^basic (\w+) energy$/i.exec(String(row.name).trim()),mark=energy&&ENERGY[energy[1].toLowerCase()];
  if(mark){
   const energies=cards.filter(card=>String(card.name).includes('基本'+mark+'エネルギー'));
   if(energies.length)return {matches:energies,kind:'energy',approx:'Matched as a basic energy: this set lists its energies without a printed number.'};
  }
  // Only sets whose cards mostly have no printed number (older Japanese sets) can be matched by Pokémon; elsewhere a missing number stays missing.
  const dex=species.size&&cards.filter(card=>!/^\d+$/.test(String(card.localId).trim())).length>cards.length/2?speciesOf(row.name):0;
  if(dex){
   let own=cards.filter(card=>(card.dexIds||[]).includes(dex));
   const form=Object.keys(FORMS).find(form=>fold(row.name).includes(fold(form)));
   if(form&&own.length>1){const narrowed=own.filter(card=>String(card.name).includes(FORMS[form]));if(narrowed.length)own=narrowed}
   if(own.length)return {matches:own,kind:'species',approx:'Matched by Pokémon: this set has no printed numbers in the catalogue.'};
  }
  return {matches:[],kind:'none'};
 };
 const RANK={numberTotal:0,number:1,name:1,energy:2,species:3,none:9};
 // Printings of a card that are listed twice under one number (one per deck) are the same card; the first stands for them.
 const settle=(row,{matches,approx},lang)=>{
  if(matches.length>1&&lang!=='en'&&matches.every(card=>fold(card.name)===fold(matches[0].name))){
   matches=[[...matches].sort((a,b)=>String(a.id).localeCompare(String(b.id)))[0]];
   approx=approx||'Several identical printings share this number in the set; counted on the first.';
  }
  if(matches.length!==1){row.status='skipped';row.reason=matches.length?(lang==='en'?'Multiple cards match this name and number; not guessed.':'Several cards share this number in the set; not guessed.'):(lang==='en'?'Card name and collector number not found together in this English set.':`Card number not found in this ${row.locale} set.`);return}
  const card=matches[0];row.catalogueCard=card;row.status='matched';if(approx)row.approx=approx;
  row.card={cardId:card.id,setId:card.setId,collectorNumber:String(card.localId),cardName:card.name,language:lang,variant:row.variant,quantity:row.quantity};
 };
 let done=0;
 for(const {language:lang,setId:id,rows:batch} of setJobs.values()){
  if(!current())return null;
  progress(`Matching ${++done}/${setJobs.size} sets: ${batch[0].set}…`);
  try{
   const set=await loadIndexed(lang,id);
   for(const row of batch)settle(row,matchInSet(row,set,lang),lang);
  }catch(error){for(const row of batch){row.status='skipped';row.reason='Could not read this set: '+error.message}}
 }
 for(const row of ambiguous){
  if(!current())return null;
  try{
   const tries=[];
   for(const {id,supplement} of row.candidates)tries.push({id,supplement,found:matchInSet(row,await loadIndexed(row.language,id),row.language)});
   // A supplement only holds what its set lacks, so a card the set itself has is never moved into the supplement.
   const hits=tries.filter(entry=>entry.found.matches.length),own=hits.filter(entry=>!entry.supplement),pool=own.length?own:hits;
   const best=Math.min(...pool.map(entry=>RANK[entry.found.kind])),chosen=pool.filter(entry=>RANK[entry.found.kind]===best);
   if(chosen.length!==1){row.status='skipped';row.reason=chosen.length?`Set matches more than one ${row.locale} set; not guessed.`:`Card number not found in this ${row.locale} set.`;continue}
   row.setId=chosen[0].id;settle(row,chosen[0].found,row.language);
  }catch(error){row.status='skipped';row.reason='Could not read this set: '+error.message}
 }
 return current()?rows:null;
}

export function planDexImport(rows,existing,priority,{ignoreVariants=false}={}){
 const cards=new Map(),overview=rows.map(row=>({...row,importVariant:row.card?(ignoreVariants?'standard':row.card.variant):null,card:row.card?{...row.card,variant:ignoreVariants?'standard':row.card.variant}:undefined}));
 for(const row of overview){
  if(row.status!=='matched'||!row.card)continue;
  if(!ignoreVariants&&(row.card.variant.length>40||/[\u0000-\u001f\u007f]/.test(row.card.variant))){row.status='skipped';row.reason='Variant label is unsupported (maximum 40 characters).';continue}
  const identity=key(row.card),prior=cards.get(identity);
  if(prior){prior.quantity=mergeQuantity(prior.quantity,row.card.quantity);row.status='duplicate';row.reason=ignoreVariants?'Finishes combined into Any finish; the largest missing quantity is retained.':'Duplicate card and variant; the larger missing quantity is retained.'}
  else{cards.set(identity,{...row.card,priority});row.status='ready';row.reason=''}
 }
 for(const row of overview.filter(row=>row.status==='ready')){
  const card=cards.get(key(row.card)),old=existing[key(card)];row.quantity=card.quantity;
  if(old){card.priority=old.priority;row.status=old.quantity>=card.quantity?'existing':'increase';row.reason=old.quantity>=card.quantity?'Already wanted in this quantity or more.':`Increase missing copies from ${old.quantity} to ${card.quantity}; keep existing status.`}
  else row.reason=`Add ${card.quantity} ${card.variant==='standard'?'Any finish':card.variant} cop${card.quantity===1?'y':'ies'} as ${priority==='red'?'Need':'Upgrade'}.`;
 }
 return {cards:[...cards.values()],overview,ignoreVariants};
}

