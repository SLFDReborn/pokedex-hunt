import {sharedCatalogueIndex,searchSharedCards} from './shared-catalogue.js?v=0.13.12';

import {resolveDexRows,planDexImport} from './dextcg-core.js?v=0.13.12';
export {parseDexCsv,resolveDexRows,planDexImport} from './dextcg-core.js?v=0.13.12';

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
