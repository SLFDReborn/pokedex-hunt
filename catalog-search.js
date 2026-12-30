import {sharedCatalogueIndex,searchSharedCards} from './shared-catalogue.js?v=0.28.0';
import {setSeriesCode} from './model.js?v=0.28.0';

export const fold=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
export const searchIndex=()=>sharedCatalogueIndex();
export async function searchCardBriefs({pokemon,set,number,rarity='',kind=''},index){
 if(!index.sets.length)throw Error('No shared sets imported yet. A catalogue administrator can import them under Profile.');
 const setQuery=fold(set),matched=index.sets.filter(s=>[s.id,s.name,s.code,setSeriesCode(s)].some(value=>fold(value).includes(setQuery)));
 const term=pokemon.trim().replace(/^#/,''),species=Object.entries(index.species).find(([,name])=>fold(name)===fold(term));
 if(/^\d+$/.test(term)&&(Number(term)<1||Number(term)>1025))throw Error('Enter a Pokédex number between 1 and 1025.');
 const query={p_pokemon:species?species[0]:term,p_set_ids:setQuery?matched.map(s=>s.id):null,p_number:number.trim(),rarityTiers:rarity?[rarity]:null,cardKind:kind||null};
 const first=await searchSharedCards(query);
 return {length:first.total,query,first:first.cards};
}
export async function cardSearchPage(briefs,start=0){
 return start===0?briefs.first:(await searchSharedCards(briefs.query,start)).cards;
}
