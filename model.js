export const MAX_DEX=1025;
export const pad=n=>String(n).padStart(4,'0');
export const sprite=n=>`https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${n}.png`;
export function parseNumbers(s){const tokens=String(s).trim().split(/[\s,;]+/).filter(Boolean);const ids=[],invalid=[];for(const t of tokens){const n=Number(t.replace(/^#/,''));if(!/^#?\d+$/.test(t)||!Number.isInteger(n)||n<1||n>MAX_DEX)invalid.push(t);else ids.push(n)}return {ids:[...new Set(ids)].sort((a,b)=>a-b),invalid}}
export function applyWants(old,red,orange){const r={...old};for(const n of orange)r[n]='orange';for(const n of red)r[n]='red';return r}
export function decodeBackup(obj){if(!obj||obj.format!=='pokedex-hunt-wants'||obj.version!==1||!Array.isArray(obj.red)||!Array.isArray(obj.orange))throw Error('Not a Pokédex Hunt v1 backup.');for(const n of [...obj.red,...obj.orange])if(!Number.isInteger(n)||n<1||n>MAX_DEX)throw Error('Backup contains an invalid Pokédex number.');return applyWants({},obj.red,obj.orange)}
export function encodeBackup(w){return {format:'pokedex-hunt-wants',version:1,red:Object.keys(w).filter(n=>w[n]==='red').map(Number).sort((a,b)=>a-b),orange:Object.keys(w).filter(n=>w[n]==='orange').map(Number).sort((a,b)=>a-b)}}
export function mergeWants(a,b){const both={...a,...b};for(const n of Object.keys(a))if(a[n]==='red')both[n]='red';return both}
export function matches(c,w,chosen,rarity='all',priority='all',query=''){if(!chosen.has(c.setId))return null;const ids=c.dexIds.filter(n=>w[n]&&(priority==='all'||w[n]===priority));if(!ids.length)return null;const rar=String(c.rarity||'').toLowerCase();if(rarity==='bulk'&&!['common','uncommon'].includes(rar))return null;if(rarity==='standard'&&!['common','uncommon','rare','rare holo','holo rare'].includes(rar))return null;const q=query.trim().toLowerCase();if(q&&![c.name,c.localId,c.id,...ids.map(n=>String(n)),...ids.map(n=>'#'+pad(n))].some(v=>String(v).toLowerCase().includes(q)))return null;return {...c,matched:ids,priority:ids.some(n=>w[n]==='red')?'red':'orange'}}
export function sortResults(a,b){return (a.priority==='red'?0:1)-(b.priority==='red'?0:1)||Math.min(...a.matched)-Math.min(...b.matched)||a.setId.localeCompare(b.setId)||String(a.localId).localeCompare(String(b.localId),undefined,{numeric:true})}
export const codes={'sv01':'SVI','sv02':'PAL','sv03':'OBF','sv03.5':'MEW','sv04':'PAR','sv04.5':'PAF','sv05':'TEF','sv06':'TWM','sv06.5':'SFA','sv07':'SCR','sv08':'SSP','sv08.5':'PRE','sv09':'JTG','sv10':'DRI','sv10.5b':'BLK','sv10.5w':'WHT','me01':'MEG','me02':'PFL','me02.5':'ASC','sv1':'SVI','sv2':'PAL','sv3':'OBF','sv3pt5':'MEW','sv4':'PAR','sv4pt5':'PAF','sv5':'TEF','sv6':'TWM','sv6pt5':'SFA','sv7':'SCR','sv8':'SSP','sv8pt5':'PRE','sv9':'JTG','sv10pt5':'BLK','base1':'BS','swsh1':'SSH','swsh2':'RCL','swsh3':'DAA','swsh4':'VIV','swsh4.5':'SHF','swsh5':'BST','swsh6':'CRE','swsh7':'EVS','swsh8':'FST','swsh9':'BRS','swsh10':'ASR','swsh10.5':'PGO','swsh11':'LOR','swsh12':'SIT','swsh12.5':'CRZ'};
export function setCode(s){return codes[s.id]||s.tcgOnline||s.code||s.id.toUpperCase()}
export function normalizeCard(c,extra={}){const setId=c.set?.id||extra.setId||c.setId;const dexIds=[...new Set((c.dexId||extra.dexIds||c.dexIds||[]).map(Number).filter(n=>n>=1&&n<=MAX_DEX))];return {id:c.id,name:c.name,localId:String(c.localId),setId,dexIds,rarity:c.rarity||'Unknown',image:normalizeImage(c.image),source:c.source==='supabase'?'tcgdex':c.source||extra.source||'tcgdex',language:c.language||extra.language||'en',category:c.category||'Unknown',variants:c.variants||{},illustrator:c.illustrator||null,imageRevision:c.imageRevision||null,sourceListed:c.sourceListed!==false,...(c.rarityTier?{rarityTier:c.rarityTier}:{}),...(Array.isArray(c.types)&&c.types.length?{types:c.types.map(String)}:{})}}

export function normalizeImage(url){
  if(typeof url!=='string'||!url.trim())return null;
  try{
    const u=new URL(url);
    if(u.protocol!=='https:')return null;
    if(u.hostname==='assets.tcgdex.net'){
      u.pathname=u.pathname.replace(/\/+$/,'').replace(/(?:\/(?:low|high)(?:\.(?:png|webp|jpe?g))?)+$/i,'')+'/low.webp';
    }
    return u.href;
  }catch{return null}
}
export function imageCandidates(url){
  const main=normalizeImage(url);
  if(!main)return [];
  const u=new URL(main);
  if(u.hostname!=='assets.tcgdex.net')return [main];
  return [main,...['low.png','high.webp','high.png','low.jpg','high.jpg'].map(format=>main.replace(/low\.webp(?=\?|$)/,format))];
}
export function isPocketSet(s){
  const id=String(s?.id||s||'');
  return String(s?.serie?.id||s?.series?.id||'').toLowerCase()==='tcgp'
    || /^(?:[a-z]\d+[a-z]?|p-[a-z]|[a-z]-p)$/i.test(id)
    || /\/tcgp\//i.test(String(s?.symbol||s?.logo||''));
}
export function physicalCatalogue(data){
  const sets=data.sets.filter(s=>!isPocketSet(s));
  const allowed=new Set(sets.map(s=>s.id));
  return {...data,sets,cards:data.cards.filter(c=>allowed.has(c.setId)&&!/(?:diamond|shiny crown|crown rare)/i.test(c.rarity||'')&&!/\/tcgp\//i.test(c.image||'')).map(c=>({...c,image:normalizeImage(c.image)}))};
}

export function countSetMatches(cards,wants,chosen){
 const counts={total:0,red:0,orange:0};
 const seen=new Set();
 for(const c of cards){
   if(seen.has(c.id))continue;
   const match=matches(c,wants,chosen);
   if(match){seen.add(c.id);counts.total++;counts[match.priority]++}
 }
 return counts;
}
export const seriesOrder=[
 ['me','Mega Evolution'],['sv','Scarlet & Violet'],['swsh','Sword & Shield'],['sm','Sun & Moon'],['xy','XY'],['bw','Black & White'],['hgss','HeartGold & SoulSilver'],['pl','Platinum'],['dp','Diamond & Pearl'],['ex','EX / Ruby & Sapphire'],['ecard','e-Card'],['neo','Neo'],['gym','Gym'],['base','Base / Original Series'],['pop','POP Series'],['other','Other & special sets']
];
const seriesNames=new Map(seriesOrder);
export function setSeries(set){
 const id=String(set.id||'').toLowerCase();
 const explicit=String(set.serieId||set.serie?.id||'').toLowerCase();
 const alias={col:'hgss',lc:'base',si:'base',tk:'other',mc:'other',misc:'other',miscellaneous:'other'};
 const direct=alias[explicit]||explicit;
 // Group special products with the era in which the cards were issued.
 const rules=[
 ['me',/^(?:me\d|mep$|mee$|30th)/],['sv',/^(?:sv(?:\d|p$|e$)|mfb$|\d{4}sv$)/],
 ['swsh',/^(?:swsh|cel25|fut2020|\d{4}swsh$)/],['sm',/^(?:sm\d|sma$|smp$|pr-sm$|tk-sm-|det1$|rc$|\d{4}sm$)/],
 ['xy',/^(?:xy|tk-xy-|dc1$|\d{4}xy$)/],['bw',/^(?:bw|tk-bw-|dv1$|\d{4}bw$)/],
 ['hgss',/^(?:hgss|tk-hs-|col1$)/],['pl',/^(?:pl\d|ru1$)/],['dp',/^(?:dp|tk-dp-)/],
 ['ex',/^(?:ex|tk-ex-|np$|bog$)/],['ecard',/^ecard/],['neo',/^neo/],['gym',/^gym/],['base',/^(?:base|lc$|si1$|wp$)/],['pop',/^pop/]
 ];
 const inferred=rules.find(([,pattern])=>pattern.test(id))?.[0];
 if(inferred)return {id:inferred,name:seriesNames.get(inferred)};
 if(seriesNames.has(direct)&&direct!=='other')return {id:direct,name:seriesNames.get(direct)};
 const asset=String(set.symbol||set.logo||'').match(/assets\.tcgdex\.net\/(?:en|univ)\/([^/]+)\//i)?.[1]?.toLowerCase();
 if(seriesNames.has(asset)&&asset!=='other')return {id:asset,name:seriesNames.get(asset)};
 if(direct&&direct!=='other'&&set.serieName)return {id:direct,name:set.serieName};
 return {id:'other',name:seriesNames.get('other')};
}
export function setSeriesCode(set){
 return String(set.id||'').toUpperCase().replace(/^([A-Z]+)0+(?=\d)/,'$1').replace(/^(SV\d+)PT(\d+)/,'$1.$2');
}
export function groupSets(sets,query=''){
 const q=String(query).trim().toLowerCase();
 const groups=new Map();
 for(const set of sets){
  const series=setSeries(set),short=setSeriesCode(set);
  if(q&&![set.name,set.code,set.id,short,series.id,series.name].some(v=>String(v||'').toLowerCase().includes(q)))continue;
  if(!groups.has(series.id))groups.set(series.id,{...series,sets:[]});
  groups.get(series.id).sets.push(set);
 }
 const rank=id=>{const i=seriesOrder.findIndex(([key])=>key===id);return i<0?seriesOrder.length:i};
 return [...groups.values()].sort((a,b)=>rank(a.id)-rank(b.id)||a.name.localeCompare(b.name));
}
