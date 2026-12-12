import config from './config.js';
import {SyncEngine} from './sync-core.js';

export const isSupabaseConfigured=()=>{
 try{const url=new URL(config.supabaseUrl);return url.protocol==='https:'&&url.hostname.endsWith('.supabase.co')&&/^sb_publishable_|^eyJ/.test(config.supabasePublishableKey||'')&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(config.sharedListId||'')}catch{return false}
};

function normalizeError(error){
 const next=error instanceof Error?error:new Error(error?.message||'Unknown Supabase error');
 Object.assign(next,error||{});next.conflict=next.code==='40001'||/version conflict/i.test(next.message);next.unauthorized=next.status===401||next.code==='PGRST301'||/jwt|not authenticated|permission denied/i.test(next.message);return next;
}

async function createAdapter(){
 const moduleUrl=config.clientModuleUrl||'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.90.1/+esm';
 const {createClient}=await import(moduleUrl);
 const client=createClient(config.supabaseUrl,config.supabasePublishableKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
 const data=async promise=>{const {data,error}=await promise;if(error)throw normalizeError(error);return data};
 const sharedSession={user:{id:'shared',email:null}};
 return {
  async getSession(){return sharedSession},
  onAuthStateChange(){},
  async listMemberships(){return [{listId:config.sharedListId,name:config.sharedListName||'Shared list',permission:'editor'}]},
  async fetchWants(listId){return data(client.from('species_wants').select('dex_number,priority,version,updated_at').eq('list_id',listId))},
  async applyOperation(operation){
   const result=await data(client.rpc('apply_species_want',{p_list_id:operation.listId,p_dex_number:operation.dexNumber,p_priority:operation.priority,p_expected_version:operation.baseVersion,p_operation_id:operation.operationId}));
   const row=Array.isArray(result)?result[0]:result;if(!row)throw Error('Supabase returned no want record.');return row;
  }
 };
}

export async function createSyncEngine(options){
 if(!isSupabaseConfigured())return null;
 const adapter=await createAdapter();return new SyncEngine({...options,adapter});
}
