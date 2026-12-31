import {validDeckState} from './lorcana-deck-state.js?v=0.28.0';
export const MAX_OWNED = 9999;
export const inventoryKey = (id, variant) => `${id}|${variant}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Backups keep the stable provider IDs (lorcana:lorcanajson:en:N); collections hold card UUIDs.
export const validCardId = id => typeof id === 'string' && (/^lorcana:lorcanajson:en:[1-9]\d{0,8}$/.test(id) || UUID.test(id));
export const validOwned = n => Number.isInteger(n) && n >= 0 && n <= MAX_OWNED;
export function validateEntries(entries) {
  if (!Array.isArray(entries) || entries.length > 10000) throw Error('Inventory must contain at most 10,000 finishes.');
  const seen = new Set();
  return entries.map(row => {
    if (!validCardId(row?.cardId) || !['normal', 'foil'].includes(row.variant) || !validOwned(row.quantity)) throw Error('Invalid Lorcana inventory entry.');
    const key = inventoryKey(row.cardId, row.variant);
    if (seen.has(key)) throw Error('Duplicate card finish in inventory.');
    seen.add(key);
    return {cardId: row.cardId, variant: row.variant, quantity: row.quantity};
  });
}
export function mergeInventory(existing, incoming) {
  const rows = new Map(validateEntries(existing).map(row => [inventoryKey(row.cardId, row.variant), row]));
  for (const row of validateEntries(incoming)) rows.set(inventoryKey(row.cardId, row.variant), row);
  return [...rows.values()].filter(row => row.quantity > 0).sort((a,b) => inventoryKey(a.cardId,a.variant).localeCompare(inventoryKey(b.cardId,b.variant)));
}
// Version 2 also carries the deck state (owned published decks and the person's own decks); version 1 is the inventory alone.
export function encodeInventory(entries, deckState = null) {
  const backup = {format:'pokedex-hunt-lorcana', version:deckState ? 2 : 1, language:'en', entries:validateEntries(entries)};
  if (deckState) backup.decks = validDeckState(deckState);
  return backup;
}
export function decodeInventory(value) {
  if (value?.format !== 'pokedex-hunt-lorcana' || ![1, 2].includes(value.version) || value.language !== 'en') throw Error('Not an English Lorcana inventory backup.');
  return validateEntries(value.entries);
}
export const decodeBackupDecks = value => value?.version === 2 && value.decks ? validDeckState(value.decks) : null;

export function normalizeLorcanaCatalogue(data, previous = {cards:[]}) {
  if (data?.metadata?.language !== 'en' || !Array.isArray(data.cards) || !data.sets) throw Error('Expected the English LorcanaJSON catalogue.');
  const seen = new Set();
  const cards = data.cards.map(raw => {
    const id = `lorcana:lorcanajson:en:${raw.id}`;
    if (!validCardId(id) || seen.has(id) || !raw.fullName || !data.sets[raw.setCode] || !Array.isArray(raw.foilTypes)) throw Error('Invalid or duplicate catalogue card.');
    seen.add(id);
    const regular = !raw.promoGrouping && /^[1-9]\d*$/.test(raw.setCode) && Number.isInteger(raw.number) && raw.number > 0
      && new RegExp(`^${raw.number}/\\d+ • EN • ${raw.setCode}$`).test(raw.fullIdentifier);
    const safeImage = value => { try { const url = new URL(value); return url.protocol === 'https:' ? url.href : null; } catch { return null; } };
    return {id, source:'lorcanajson', language:'en', externalId:String(raw.id), name:raw.fullName,
      setCode:raw.setCode, setName:data.sets[raw.setCode].name, number:String(raw.number ?? ''), identifier:raw.fullIdentifier,
      image:safeImage(raw.images?.thumbnail || raw.images?.full), rarity:raw.rarity, color:raw.color || '',
      variants:[...(raw.foilTypes.includes('None') ? ['normal'] : []), ...(raw.foilTypes.some(type => type !== 'None') ? ['foil'] : [])],
      dreamborn:regular ? {setNumber:raw.setCode, cardNumber:String(raw.number)} : null, sourceListed:true};
  });
  // Retain retired printings so saved inventory never loses its identity.
  for (const old of previous.cards || []) if (!seen.has(old.id)) cards.push({...old, sourceListed:false});
  return {version:1, source:'https://lorcanajson.org/files/current/en/allCards.json', generatedOn:data.metadata.generatedOn, language:'en', cards};
}

// Strict CSV parsing: quoted commas/newlines, escaped quotes, BOM and CRLF.
export function parseDreambornCsv(source) {
  if (typeof source !== 'string' || source.length > 3000000) throw Error('Choose a CSV smaller than 3 MB.');
  const text = source.replace(/^\uFEFF/, '');
  const records = []; let cells = [], cell = '', quoted = false, closed = false, line = 1, start = 1;
  const push = () => { cells.push(cell); if (cells.some(v => v.trim())) records.push({line:start, cells}); cells=[]; cell=''; closed=false; if (records.length > 10001) throw Error('Import at most 10,000 rows.'); };
  for (let i=0; i<text.length; i++) {
    const c=text[i];
    if (quoted) { if (c==='"') { if (text[i+1]==='"') { cell+='"'; i++; } else { quoted=false; closed=true; } } else { cell+=c; if(c==='\n')line++; } continue; }
    if(c===',') { cells.push(cell);cell='';closed=false; }
    else if(c==='\r'||c==='\n') { push();if(c==='\r'&&text[i+1]==='\n')i++;line++;start=line; }
    else if(c==='"'&&!cell&&!closed)quoted=true;
    else if(c==='"'||(closed&&!/\s/.test(c)))throw Error(`Invalid CSV quoting at line ${line}.`);
    else if(!closed)cell+=c;
  }
  if(quoted)throw Error('The CSV ends inside a quoted field.');
  if(cell||cells.length)push();
  if(!records.length)throw Error('The CSV is empty.');
  const headers=records.shift().cells.map(v=>v.trim().toLowerCase());
  if(new Set(headers).size!==headers.length)throw Error('Duplicate CSV columns.');
  for(const name of ['set number','card number','variant','count'])if(!headers.includes(name))throw Error(`Missing Dreamborn column: ${name}.`);
  return records.map(r=>({line:r.line, error:r.cells.length!==headers.length?'Column count does not match the header.':null,
    values:Object.fromEntries(headers.map((h,i)=>[h,(r.cells[i]||'').trim()]))}));
}
const coordinate = (set, number) => `${set}|${number}`;
export function previewDreamborn(source, catalogue, existing=[]) {
  const index=new Map(), current=new Map(validateEntries(existing).map(r=>[inventoryKey(r.cardId,r.variant),r.quantity]));
  for(const card of catalogue.cards)if(card.dreamborn){const key=coordinate(card.dreamborn.setNumber,card.dreamborn.cardNumber);index.set(key,[...(index.get(key)||[]),card]);}
  const rows=parseDreambornCsv(source).map(record=>{
    const v=record.values, row={line:record.line,set:v['set number'],number:v['card number'],variant:v.variant.toLowerCase(),quantity:Number(v.count),reason:record.error};
    if(row.reason)return row;
    if(v.language&&!['en','english'].includes(v.language.toLowerCase()))return {...row,reason:'Only English cards are supported.'};
    if(!/^\d{1,5}$/.test(v.count)||!validOwned(row.quantity))return {...row,reason:`Count must be a whole number from 0 to ${MAX_OWNED}.`};
    if(!['normal','foil'].includes(row.variant))return {...row,reason:'Unsupported finish; expected normal or foil.'};
    if(!/^\d+$/.test(row.set)||Number(row.set)<1||!/^\d+$/.test(row.number))return {...row,reason:'Promo or special-printing mapping is not verified. Nothing imported.'};
    row.set=String(Number(row.set));
    row.number=String(Number(row.number));
    const matches=index.get(coordinate(row.set,row.number))||[];
    if(matches.length!==1)return {...row,reason:matches.length?'Ambiguous printing.':'Card not found in the English catalogue.'};
    const card=matches[0];
    if(!card.variants.includes(row.variant))return {...row,reason:'This finish is not listed for this printing.'};
    return {...row,cardId:card.id,name:card.name,before:current.get(inventoryKey(card.id,row.variant))||0};
  });
  const groups=new Map();
  for(const row of rows)if(!row.reason){const key=inventoryKey(row.cardId,row.variant);groups.set(key,[...(groups.get(key)||[]),row]);}
  for(const group of groups.values())if(group.length>1)for(const row of group)row.reason='Duplicate card/finish rows; combine them explicitly and preview again.';
  return {rows,entries:rows.filter(r=>!r.reason).map(r=>({cardId:r.cardId,variant:r.variant,quantity:r.quantity}))};
}
// "set" makes the owned count equal to the file's count (re-importing changes nothing); "add" adds the file's count to what is owned.
export const importedQuantity = (mode, before, count) => mode === 'add' ? Math.min(MAX_OWNED, (before || 0) + count) : count;
export function summarizeImport(existing, incoming, catalogue, hunt = null) {
  const before = new Map(existing.map(row => [inventoryKey(row.cardId, row.variant), row.quantity]));
  const owned = new Set(existing.filter(row => row.quantity > 0).map(row => row.cardId));
  const after = mergeInventory(existing, incoming);
  const newlyOwned = new Set(after.filter(row => !owned.has(row.cardId)).map(row => row.cardId));
  const cards = new Map(catalogue.cards.map(card => [card.id, card]));
  const sets = new Map();
  for (const row of incoming) {
    const card = cards.get(row.cardId);
    if (!card) throw Error('Import summary card is missing from the catalogue.');
    const added = Math.max(0, row.quantity - (before.get(inventoryKey(row.cardId, row.variant)) || 0));
    if (!added) continue;
    if (!sets.has(card.setCode)) sets.set(card.setCode, {code:card.setCode, name:card.setName, copies:0, unique:new Set()});
    const set = sets.get(card.setCode);
    set.copies += added;
    if (newlyOwned.has(row.cardId)) set.unique.add(row.cardId);
  }
  const acquiredFinishes = new Set(after.filter(row => newlyOwned.has(row.cardId)).map(row => inventoryKey(row.cardId, row.variant)));
  const wanted = hunt ? new Set(hunt.matches.filter(match => match.remaining > 0 && newlyOwned.has(match.cardId) &&
    (!match.finish || acquiredFinishes.has(inventoryKey(match.cardId, match.finish)))).map(match => match.cardId)).size : null;
  return {sets:[...sets.values()].sort((a,b) => a.code.localeCompare(b.code, undefined, {numeric:true}))
    .map(set => ({...set, unique:set.unique.size})), wanted};
}
const csvCell = value => {
  const text=String(value??'');
  return '"'+(/^[=+\-@\t\r]/.test(text)?"'":'')+text.replace(/"/g,'""')+'"';
};
export function exportDreamborn(entries,catalogue) {
  const index=new Map(catalogue.cards.map(c=>[c.id,c])), skipped=[], rows=[];
  for(const row of validateEntries(entries)){
    if(!row.quantity)continue;
    const card=index.get(row.cardId);
    if(!card?.dreamborn||!card.variants.includes(row.variant)){skipped.push({...row,name:card?.name||row.cardId,reason:'No verified Dreamborn mapping for this printing/finish.'});continue;}
    rows.push([card.dreamborn.setNumber,card.dreamborn.cardNumber,row.variant,row.quantity]);
  }
  rows.sort((a,b)=>Number(a[0])-Number(b[0])||Number(a[1])-Number(b[1])||a[2].localeCompare(b[2]));
  return {csv:'Set Number,Card Number,Variant,Count\r\n'+rows.map(r=>r.join(',')).join('\r\n')+'\r\n',skipped};
}
export const importNeedResult = need => need.newlyCovered ? 'Ready to complete' : need.afterCovered >= need.quantity ?
  'Already fully covered' : need.afterCovered < need.beforeCovered ? 'Coverage reduced' : 'Partially covered';
export function exportImportReport(rows, details = null) {
  const header=['Line','Set Number','Card Number','Variant','Count','Result'];
  const records=rows.map(r=>[r.line,r.set,r.number,r.variant,r.quantity,r.reason||'Matched']);
  if(details){
    header.push('Section','Collection','Mode','Owned now','After import','New copies','New unique cards','Wishlist','Need','Required','Before covered','After covered');
    records.forEach((record,i)=>record.push('Rows',details.name,details.mode,rows[i].reason?'':rows[i].before,
      rows[i].reason?'':importedQuantity(details.mode,rows[i].before,rows[i].quantity)));
    for(const set of details.summary.sets)records.push(['',set.code,'','','',set.name,'Sets',details.name,details.mode,'','',set.copies,set.unique]);
    if(!details.summary.sets.length)records.push(['','','','','','No new copies will be added','Sets',details.name,details.mode,'','',0,0]);
    records.push(['','','','','',details.wishlistStatus||'Newly owned cards still wanted on linked wishlists','Wishlist summary',details.name,details.mode,'','','',details.summary.wanted]);
    if(details.needs){
      for(const need of details.needs)records.push(['','','',need.finish,'',
        importNeedResult(need),
        'Wishlist needs',details.name,details.mode,'','','','',need.listName,need.label,need.quantity,need.beforeCovered,need.afterCovered]);
      if(!details.needs.length)records.push(['','','','','','No Needs change coverage','Wishlist needs',details.name,details.mode]);
    }else records.push(['','','','','',details.coverageStatus,'Wishlist needs',details.name,details.mode]);
  }
  return header.join(',')+'\r\n'+records.map(record=>Array.from({length:header.length},(_,i)=>csvCell(record[i])).join(',')).join('\r\n');
}
