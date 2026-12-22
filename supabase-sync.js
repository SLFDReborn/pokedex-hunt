import config from './config.js?v=0.13.10';
import {SyncEngine} from './sync-core.js?v=0.13.10';
import {signInRestrictedTest} from './test-auth.js?v=0.13.10';

export const isSupabaseConfigured=()=>{
 try{const url=new URL(config.supabaseUrl);return url.protocol==='https:'&&url.hostname.endsWith('.supabase.co')&&/^sb_publishable_|^eyJ/.test(config.supabasePublishableKey||'')}catch{return false}
};

function normalizeError(error){
 const next=error instanceof Error?error:new Error(error?.message||'Unknown Supabase error');
 Object.assign(next,error||{});next.conflict=next.code==='40001'||/version conflict/i.test(next.message);next.unauthorized=next.status===401||next.code==='PGRST301'||/jwt|not authenticated|permission denied/i.test(next.message);return next;
}

async function createAdapter(){
 const moduleUrl=config.clientModuleUrl||'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.90.1/+esm';
 const {createClient}=await import(moduleUrl);
 const client=createClient(config.supabaseUrl,config.supabasePublishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 const data=async promise=>{const {data,error}=await promise;if(error)throw normalizeError(error);return data};
 const allRows=async query=>{const rows=[],pageSize=500;for(let offset=0;;offset+=pageSize){const page=await data(query().range(offset,offset+pageSize-1));rows.push(...(page||[]));if(!page||page.length<pageSize)return rows}};
 return {
  async catalogueRpc(name,args){return data(client.rpc(name,args))},
  async getSession(){const {data:{session},error}=await client.auth.getSession();if(error)throw normalizeError(error);return session},
  onAuthStateChange(callback){return client.auth.onAuthStateChange((event,session)=>callback(session,event)).data.subscription},
  async signIn(){
   const redirectTo=new URL(window.location.pathname,window.location.origin).href;
   const {data:oauth,error}=await client.auth.signInWithOAuth({provider:'google',options:{redirectTo,scopes:'openid email profile',skipBrowserRedirect:true}});
   if(error)throw normalizeError(error);
   if(!oauth?.url)throw Error('Supabase returned no Google authorization URL.');
   window.location.assign(oauth.url);
  },
  async signOut(){const {error}=await client.auth.signOut({scope:'local'});if(error)throw normalizeError(error)},
  async signInTest(email,password){
   const probe=createClient(config.supabaseUrl,config.supabasePublishableKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:'dex-hunt-test-login-'+crypto.randomUUID()}});
   return signInRestrictedTest({client,probe,email,password});
  },
  async claimInvites(){return data(client.rpc('claim_list_invites'))},
  async listMemberships(){
   const rows=await data(client.rpc('list_my_lists_v3'));
   return (rows||[]).map(row=>({listId:row.list_id,name:row.name,marker:row.marker,permission:row.permission,ownerId:row.owner_id,isSample:row.is_sample}));
  },
  async createList(name,marker){
   const rows=await data(client.rpc('create_family_list',{p_name:name,p_marker:marker}));
   const row=Array.isArray(rows)?rows[0]:rows;
   if(!row)throw Error('Supabase returned no new list.');
   return {listId:row.list_id,name:row.name,marker:row.marker,permission:row.permission,ownerId:row.owner_id};
  },
  async renameList(listId,name,marker){return data(client.rpc('rename_family_list',{p_list_id:listId,p_name:name,p_marker:marker}))},
  async inviteMember(listId,email,permission='owner'){
   const rows=await data(client.rpc('invite_list_member',{p_list_id:listId,p_email:email,p_permission:permission}));
   return Array.isArray(rows)?rows[0]:rows;
  },
  async listSharing(listId){return data(client.rpc('get_list_sharing',{p_list_id:listId}))},
  async setMemberPermission(listId,userId,permission){return data(client.rpc('set_list_member_permission',{p_list_id:listId,p_user_id:userId,p_permission:permission}))},
  async removeMember(listId,userId){return data(client.rpc('remove_list_member',{p_list_id:listId,p_user_id:userId}))},
  async cancelInvite(listId,inviteId){return data(client.rpc('cancel_list_invite',{p_list_id:listId,p_invite_id:inviteId}))},
  async fetchWants(listId){return allRows(()=>client.from('species_wants').select('dex_number,priority,quantity,version,quantity_version,updated_at').eq('list_id',listId).order('dex_number'))},
  async fetchExactWants(listId){return allRows(()=>client.from('exact_card_wants').select('card_id,set_id,collector_number,card_name,language,variant,priority,quantity,version,quantity_version,updated_at').eq('list_id',listId).order('card_id').order('language').order('variant'))},
  async fetchAllWants(){return allRows(()=>client.from('species_wants').select('list_id,dex_number,priority,quantity,version,quantity_version,updated_at').order('list_id').order('dex_number'))},
  async fetchAllExactWants(){return allRows(()=>client.from('exact_card_wants').select('list_id,card_id,set_id,collector_number,card_name,language,variant,priority,quantity,version,quantity_version,updated_at').order('list_id').order('card_id').order('language').order('variant'))},
  async applyOperation(operation){
   let request;
   if(operation.kind==='species-quantity')request=client.rpc('adjust_species_want_quantity',{p_list_id:operation.listId,p_dex_number:operation.dexNumber,p_quantity_delta:operation.quantityDelta,p_revive_priority:operation.revivePriority,p_operation_id:operation.operationId});
   else if(operation.kind==='exact-set')request=client.rpc('apply_exact_card_want',{p_list_id:operation.listId,p_card_id:operation.card.cardId,p_set_id:operation.card.setId,p_collector_number:operation.card.collectorNumber,p_card_name:operation.card.cardName,p_language:operation.card.language,p_variant:operation.card.variant,p_priority:operation.priority,p_expected_version:operation.baseVersion,p_operation_id:operation.operationId});
   else if(operation.kind==='exact-quantity')request=client.rpc('adjust_exact_card_quantity',{p_list_id:operation.listId,p_card_id:operation.card.cardId,p_set_id:operation.card.setId,p_collector_number:operation.card.collectorNumber,p_card_name:operation.card.cardName,p_language:operation.card.language,p_variant:operation.card.variant,p_quantity_delta:operation.quantityDelta,p_revive_priority:operation.revivePriority,p_operation_id:operation.operationId});
   else request=client.rpc('apply_species_want',{p_list_id:operation.listId,p_dex_number:operation.dexNumber,p_priority:operation.priority,p_expected_version:operation.baseVersion,p_operation_id:operation.operationId});
   const result=await data(request);
   const row=Array.isArray(result)?result[0]:result;if(!row)throw Error('Supabase returned no want record.');return row;
  }
 };
}

let adapterPromise;
async function getAdapter(){
 if(!adapterPromise)adapterPromise=createAdapter().catch(error=>{adapterPromise=null;throw error});
 return adapterPromise;
}

export async function signInWithGoogle(){
 if(!isSupabaseConfigured())throw Error('Supabase is not configured.');
 return (await getAdapter()).signIn();
}

export async function signInWithTestAccount(email,password){
 if(!isSupabaseConfigured())throw Error('Supabase is not configured.');
 return (await getAdapter()).signInTest(email,password);
}

export async function createSyncEngine(options){
 if(!isSupabaseConfigured())return null;
 const adapter=await getAdapter();return new SyncEngine({...options,adapter});
}

export async function authenticatedRpc(name,args={}){
 if(!isSupabaseConfigured())throw Error('Supabase is not configured.');
 return (await getAdapter()).catalogueRpc(name,args);
}
export const catalogueRpc=authenticatedRpc;
