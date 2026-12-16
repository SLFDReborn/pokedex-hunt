import {sharedCatalogueIndex,searchSharedCards} from './shared-catalogue.js?v=0.9.0';

const fold=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/&/g,'and').replace(/[^a-z0-9]/g,'');
const setName=value=>fold(value).replace(/^ex(?=[a-z])/,'').replace(/blackstar(?=promos)/,'');
const setId=value=>String(value||'').toLowerCase().replace(/pt/g,'.').replace(/\d+/g,n=>String(Number(n)));
const number=value=>fold(String(value||'').split('/')[0]).replace(/^0+(?=\d)/,'');
const key=card=>`${card.cardId}\u001f${card.language}\u001f${card.variant}`;

// Parse quoted delimiters/newlines and escaped quotes; never evaluate CSV cells.
export function parseDexCsv(source){
 const text=source.replace(/^\uFEFF/,'');
 const first=text.split(/\r?\n/,1)[0];
 const delimiter=[';',',','\t'].sort((a,b)=>first.split(b).length-first.split(a).length)[0];
 const records=[];let cells=[],cell='',quoted=false,closed=false,line=1,start=1;
 const push=()=>{cells.push(cell);if(cells.some(value=>value.trim()))records.push({line:start,cells});cells=[];cell='';closed=false;start=line+1;if(records.length>10001)throw Error('Use files with at most 10,000 rows.')};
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

function prepareRow(record,file){
 const v=record.values,row={file,line:record.line,sourceId:v.id,locale:v.locale,set:v.set,number:v.number,name:v.name,variant:v.variant||'standard',quantity:0,status:'skipped',reason:record.error||''};
 if(row.reason)return row;
 if(!['international','english','en','enus','engb'].includes(fold(v.locale)))return {...row,reason:`Unsupported locale: ${v.locale||'unspecified'}. English cards only.`};
 if(/^(?:jpn|jap|jp|ja|cn|chn|zh|chs|cht|kor|kr|ko)[_-]/i.test(v.id))return {...row,reason:`Non-English source card ID: ${v.id}.`};
 if((v.type&&fold(v.type)!=='standard')||(v.placeholder&&!['false','0','no'].includes(v.placeholder.toLowerCase())))return {...row,reason:'Placeholder or unsupported row type.'};
 if(!/^\d+$/.test(v.folderquantity)||!/^\d+$/.test(v.quantity)||Number(v.folderquantity)>999||Number(v.quantity)>999)return {...row,reason:'Quantity and Folder Quantity must be whole numbers from 0 to 999.'};
 row.quantity=Math.max(0,Number(v.folderquantity)-Number(v.quantity));
 if(!row.quantity)return {...row,reason:'No missing copies (Folder Quantity minus Quantity).'};
 if(!v.set||!number(v.number)||!v.name)return {...row,reason:'Missing set, card number or card name.'};
 const variant=row.variant.toLowerCase().replace(/\s+/g,' ').trim();
 return {...row,variant,status:'pending',reason:''};
}

export async function resolveDexRows(files,{catalogue,loadSet,current=()=>true,progress=()=>{}}){
 const rows=[];
 for(const file of files){
  try{
   if(file.size>5*1024*1024)throw Error('Maximum CSV file size is 5 MB.');
   const bytes=new Uint8Array(await file.arrayBuffer());
   const encoding=bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':'utf-8';
   const parsed=parseDexCsv(new TextDecoder(encoding,{fatal:true}).decode(bytes));
   rows.push(...parsed.map(record=>prepareRow(record,file.name)));
   if(rows.length>10000)throw Error('Choose at most 10,000 CSV rows per import.');
  }catch(error){if(rows.length>10000)throw error;rows.push({file:file.name,line:0,status:'skipped',reason:error.message})}
 }
 const setJobs=new Map();
 for(const row of rows.filter(row=>row.status==='pending')){
  const named=catalogue.sets.filter(set=>setName(set.name)===setName(row.set));
  const externalSet=row.sourceId.slice(0,row.sourceId.lastIndexOf('-'));
  const identified=catalogue.sets.filter(set=>setId(set.id)===setId(externalSet)),intersection=named.filter(set=>identified.some(candidate=>candidate.id===set.id));
  const candidates=named.length>1&&intersection.length?intersection:named.length?named:identified;
  if(candidates.length!==1){row.status='skipped';row.reason=candidates.length?'Set matches more than one English set; not guessed.':'English set not found in the available catalogue.';continue}
  row.setId=candidates[0].id;
  if(!setJobs.has(row.setId))setJobs.set(row.setId,[]);
  setJobs.get(row.setId).push(row);
 }
 let done=0;
 for(const [id,batch] of setJobs){
  if(!current())return null;
  progress(`Matching ${++done}/${setJobs.size} sets: ${batch[0].set}…`);
  try{
   const cards=await loadSet(id);
   for(const row of batch){
    const matches=cards.filter(card=>number(card.localId)===number(row.number)&&fold(card.name)===fold(row.name));
    if(matches.length!==1){row.status='skipped';row.reason=matches.length?'Multiple cards match this name and number; not guessed.':'Card name and collector number not found together in this English set.';continue}
    const card=matches[0];row.catalogueCard=card;row.status='matched';
    row.card={cardId:card.id,setId:card.setId,collectorNumber:String(card.localId),cardName:card.name,language:'en',variant:row.variant,quantity:row.quantity};
   }
  }catch(error){for(const row of batch){row.status='skipped';row.reason='Could not read this set: '+error.message}}
 }
 return current()?rows:null;
}

export function planDexImport(rows,existing,priority,{ignoreVariants=false}={}){
 const cards=new Map(),overview=rows.map(row=>({...row,importVariant:row.card?(ignoreVariants?'standard':row.card.variant):null,card:row.card?{...row.card,variant:ignoreVariants?'standard':row.card.variant}:undefined}));
 for(const row of overview){
  if(row.status!=='matched'||!row.card)continue;
  if(!ignoreVariants&&(row.card.variant.length>40||/[\u0000-\u001f\u007f]/.test(row.card.variant))){row.status='skipped';row.reason='Variant label is unsupported (maximum 40 characters).';continue}
  const identity=key(row.card),prior=cards.get(identity);
  if(prior){prior.quantity=Math.max(prior.quantity,row.card.quantity);row.status='duplicate';row.reason=ignoreVariants?'Finishes combined into Any finish; the largest missing quantity is retained.':'Duplicate card and variant; the larger missing quantity is retained.'}
  else{cards.set(identity,{...row.card,priority});row.status='ready';row.reason=''}
 }
 for(const row of overview.filter(row=>row.status==='ready')){
  const card=cards.get(key(row.card)),old=existing[key(card)];row.quantity=card.quantity;
  if(old){card.priority=old.priority;row.status=old.quantity>=card.quantity?'existing':'increase';row.reason=old.quantity>=card.quantity?'Already wanted in this quantity or more.':`Increase missing copies from ${old.quantity} to ${card.quantity}; keep existing status.`}
  else row.reason=`Add ${card.quantity} ${card.variant==='standard'?'Any finish':card.variant} cop${card.quantity===1?'y':'ies'} as ${priority==='red'?'Need':'Upgrade'}.`;
 }
 return {cards:[...cards.values()],overview,ignoreVariants};
}

export function setupDexImport({configured,getContext,getCatalogue,getExisting,cacheCatalogue,applyCards,notify}){
 const $=id=>document.getElementById(id);let context=null,rows=[],catalogue=null,work=0,busy=false,applied=false,plan=null;
 const preferenceKey='dex-hunt-import-ignore-variants-v1';
 try{$('dexImportIgnoreVariants').checked=localStorage.getItem(preferenceKey)!=='false'}catch{$('dexImportIgnoreVariants').checked=true}
 function valid(){const now=getContext();return context&&now.key===context.key&&now.canEdit}
 function render(){
  if(!applied||!plan)plan=planDexImport(rows,getExisting(),$('dexImportPriority').value,{ignoreVariants:$('dexImportIgnoreVariants').checked});
  $('dexImportVariantHelp').textContent=plan.ignoreVariants?'Combine all finishes of each card into one Any finish want, keeping the largest missing quantity. Example: Normal ×1 + Reverse Holo ×1 becomes Any finish ×1.':'Keep each finish as a separate want, with its own quantity and status.';
  const counts=Object.fromEntries(['ready','increase','existing','duplicate','skipped','imported'].map(status=>[status,plan.overview.filter(row=>row.status===status).length]));
  $('dexImportSummary').textContent=rows.length?`${applied?counts.imported+' matched wants processed':counts.ready+' new · '+counts.increase+' quantity increases'} · ${counts.existing} already wanted · ${counts.duplicate} rows combined · ${counts.skipped} skipped`:'';
  const visible=$('dexImportFilter').value==='skipped'?plan.overview.filter(row=>row.status==='skipped'):plan.overview;
  const fragment=document.createDocumentFragment();
  for(const row of visible){const tr=document.createElement('tr');for(const value of [row.file+(row.line?' · row '+row.line:''),row.locale||'—',`${row.name||'—'}${row.number?' #'+row.number:''}`,row.set||'—',row.variant||'—',row.importVariant==='standard'?'Any finish':row.importVariant||'—',row.quantity||'—',row.status,row.reason]){const td=document.createElement('td');td.textContent=String(value);tr.append(td)}fragment.append(tr)}
  $('dexImportRows').replaceChildren(fragment);
  $('applyDexImport').disabled=busy||applied||!valid()||!(counts.ready+counts.increase)||plan.cards.length>5000;
  $('previewDexImport').disabled=busy||!valid();$('dexImportFiles').disabled=busy;
  $('closeDexImport').disabled=busy;
  $('dexImportPriority').disabled=busy||applied;
  $('dexImportIgnoreVariants').disabled=busy||applied;
  $('downloadDexImportReport').disabled=busy||!rows.length;
  $('openDexImport').disabled=!getContext().canEdit;
 }
 function invalidate(){
  if(context&&!valid()){
   ++work;context=null;rows=[];catalogue=null;busy=false;applied=false;plan=null;
   if($('dexImportDialog').open)$('dexImportDialog').close();$('dexImportFiles').value='';$('dexImportStatus').textContent='';render();
  }
  $('openDexImport').disabled=!getContext().canEdit;
 }
 $('openDexImport').onclick=()=>{
  if(!getContext().canEdit){notify('Select a list you own before importing cards.',true);return}
  context=getContext();rows=[];catalogue=null;applied=false;work++;$('dexImportFiles').value='';$('dexImportStatus').textContent='Choose DexTCG CSV exports, then preview the import.';
  $('dexImportList').textContent='Import into: '+context.name;render();$('dexImportDialog').showModal();
 };
 $('previewDexImport').onclick=async()=>{
  if(busy||!valid())return;const files=[...$('dexImportFiles').files];if(!files.length){$('dexImportStatus').textContent='Choose at least one CSV file.';return}
  if(files.length>30){$('dexImportStatus').textContent='Choose at most 30 CSV files at a time.';return}
  const token=++work;busy=true;applied=false;rows=[];render();
  const current=()=>token===work&&valid();
  try{
   $('dexImportStatus').textContent='Reading files and the English catalogue…';
   if(configured&&!navigator.onLine)throw Error('Connect to match cards against the shared catalogue.');
   catalogue=configured?await sharedCatalogueIndex(true):getCatalogue();
   const matched=await resolveDexRows(files,{catalogue,current,progress:message=>{if(current())$('dexImportStatus').textContent=message},loadSet:async id=>{
    if(!configured)return getCatalogue().cards.filter(card=>card.setId===id);
    const cards=[];for(let offset=0;;offset+=500){if(!current())return [];const page=await searchSharedCards({p_pokemon:'',p_set_ids:[id],p_number:''},offset,500);cards.push(...page.cards);if(offset+page.cards.length>=page.total)return cards;if(!page.cards.length)throw Error('The catalogue changed during matching; preview again.')}
   }});
   if(!current()||!matched)return;rows=matched;render();$('dexImportStatus').textContent=plan.cards.length>5000?'Choose fewer files: at most 5,000 distinct card variants per import.':'Preview ready. Review skipped rows before importing. Nothing has been added yet.';
  }catch(error){if(current())$('dexImportStatus').textContent=error.message}
  finally{if(token===work){busy=false;render()}}
 };
 $('dexImportFiles').onchange=()=>{++work;rows=[];applied=false;render();$('dexImportStatus').textContent='Files changed. Preview them before importing.'};
 $('dexImportPriority').onchange=render;$('dexImportFilter').onchange=render;
 $('dexImportIgnoreVariants').onchange=()=>{try{localStorage.setItem(preferenceKey,String($('dexImportIgnoreVariants').checked))}catch{}render();if(rows.length)$('dexImportStatus').textContent=plan.cards.length>5000?'Choose fewer files: at most 5,000 distinct card wants per import.':'Preview updated for the selected variant setting. Nothing has been added yet.'};
 $('applyDexImport').onclick=async()=>{
  if(busy||applied||!valid())return;render();if(!plan.cards.length)return;
  const token=work,selected=context,importPlan=plan;busy=true;render();$('dexImportStatus').textContent='Saving card wants…';
  try{
   await cacheCatalogue(catalogue,rows.filter(row=>row.catalogueCard).map(row=>row.catalogueCard));
   if(token!==work||!valid())throw Error('Selected list changed. Preview the import again.');
   const result=await applyCards(importPlan.cards,selected.key);
   if(token!==work||!valid())return;applied=true;plan=importPlan;
   for(const row of plan.overview)if(['ready','increase'].includes(row.status)){row.status='imported';row.reason='Merged into the selected list; existing status and larger quantity retained.'}
   $('dexImportStatus').textContent=`Import saved to ${selected.name}. ${result.added} new card wants, ${result.increased} quantity increases, ${result.unchanged} already wanted. Skipped rows were not added.`;
  }catch(error){if(token===work)$('dexImportStatus').textContent='Import could not finish: '+error.message+' You can safely retry; quantities use the larger value.'}
  finally{if(token===work){busy=false;render()}}
 };
 $('downloadDexImportReport').onclick=()=>{
  const escape=value=>{let text=String(value??'');if(/^\s*[=+@-]/.test(text))text="'"+text;return '"'+text.replace(/"/g,'""')+'"'};
  const header=['File','Row','Locale','Source ID','Name','Set','Number','CSV variant','Import as','Missing quantity','Status','Details'];
  const csv=[header,...plan.overview.map(row=>[row.file,row.line,row.locale,row.sourceId,row.name,row.set,row.number,row.variant,row.importVariant==='standard'?'Any finish':row.importVariant,row.quantity,row.status,row.reason])].map(row=>row.map(escape).join(';')).join('\r\n');
  const url=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='dextcg-import-overview.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 };
 $('dexImportDialog').addEventListener('cancel',event=>{if(busy)event.preventDefault()});
 $('dexImportDialog').addEventListener('close',()=>{++work;context=null;rows=[];plan=null;busy=false;applied=false});
 render();return {contextChanged:invalidate};
}
