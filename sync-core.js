export const SYNC_STATE_KEY='dex-hunt-sync-v1';
export const SYNC_BACKUP_KEY='dex-hunt-pre-sync-backups-v1';

const validPriority=value=>value===null||value==='red'||value==='orange';
const validDex=value=>Number.isInteger(value)&&value>=1&&value<=1025;
const copyWants=wants=>Object.fromEntries(Object.entries(wants||{}).filter(([dex,priority])=>validDex(Number(dex))&&validPriority(priority)&&priority!==null));

export function diffWants(before,after){
 const a=copyWants(before),b=copyWants(after),ids=new Set([...Object.keys(a),...Object.keys(b)]);
 return [...ids].map(Number).sort((x,y)=>x-y).filter(dex=>a[dex]!==b[dex]).map(dex=>({dexNumber:dex,priority:b[dex]||null}));
}

export function mergeWantStates(local,shared){
 const merged={...copyWants(shared)};
 for(const [dex,priority] of Object.entries(copyWants(local)))if(priority==='red'||!merged[dex])merged[dex]=priority;
 return merged;
}

export function mergePreview(local,shared){
 const a=copyWants(local),b=copyWants(shared),merged=mergeWantStates(a,b);
 let added=0,collisions=0,localRedWins=0,sharedRedWins=0;
 for(const [dex,priority] of Object.entries(a)){
  if(!b[dex])added++;
  else if(b[dex]!==priority){collisions++;if(priority==='red')localRedWins++;else sharedRedWins++}
 }
 return {localCount:Object.keys(a).length,sharedCount:Object.keys(b).length,mergedCount:Object.keys(merged).length,added,collisions,localRedWins,sharedRedWins,merged};
}

export function rowsToRemote(rows){
 const wants={},versions={};
 for(const row of rows||[]){
  const dex=Number(row.dex_number),version=Number(row.version);
  if(!validDex(dex)||!Number.isInteger(version)||version<1||!validPriority(row.priority))continue;
  versions[dex]=version;if(row.priority)wants[dex]=row.priority;
 }
 return {wants,versions};
}

export function applyPending(remote,pending,userId,listId){
 const wants=copyWants(remote);
 for(const operation of pending||[])if(operation.userId===userId&&operation.listId===listId&&validDex(operation.dexNumber)&&validPriority(operation.priority)){
  if(operation.priority)wants[operation.dexNumber]=operation.priority;else delete wants[operation.dexNumber];
 }
 return wants;
}

export function loadSyncState(storage){
 try{
  const value=JSON.parse(storage.getItem(SYNC_STATE_KEY)||'null');
  if(!value||value.version!==1)throw Error('Invalid sync state');
  return {
   version:1,
   pending:Array.isArray(value.pending)?value.pending.filter(op=>op&&typeof op.operationId==='string'&&typeof op.userId==='string'&&typeof op.listId==='string'&&validDex(op.dexNumber)&&validPriority(op.priority)):[],
   linked:value.linked&&typeof value.linked==='object'?value.linked:{},
   selected:value.selected&&typeof value.selected==='object'?value.selected:{}
  };
 }catch{return {version:1,pending:[],linked:{},selected:{}}}
}

export function saveSyncState(storage,state){storage.setItem(SYNC_STATE_KEY,JSON.stringify(state))}

export function saveRecoveryBackup(storage,wants,reason,userId=null,listId=null,now=new Date()){
 let backups=[];try{const parsed=JSON.parse(storage.getItem(SYNC_BACKUP_KEY)||'[]');if(Array.isArray(parsed))backups=parsed}catch{}
 const clean=copyWants(wants),backup={createdAt:now.toISOString(),reason,userId,listId,wants:{format:'pokedex-hunt-wants',version:1,red:[],orange:[]}};
 for(const [dex,priority] of Object.entries(clean))backup.wants[priority].push(Number(dex));
 backup.wants.red.sort((a,b)=>a-b);backup.wants.orange.sort((a,b)=>a-b);
 backups.unshift(backup);storage.setItem(SYNC_BACKUP_KEY,JSON.stringify(backups.slice(0,5)));return backup;
}

export function loadRecoveryBackups(storage){try{const value=JSON.parse(storage.getItem(SYNC_BACKUP_KEY)||'[]');return Array.isArray(value)?value:[]}catch{return []}}

export class SyncEngine {
 constructor({adapter,storage,getLocalWants,writeLocalWants,onState=()=>{},onFirstConnect=()=>{},onContextChange=()=>{},online=()=>true,uuid=()=>crypto.randomUUID()}){
  this.adapter=adapter;this.storage=storage;this.getLocalWants=getLocalWants;this.writeLocalWants=writeLocalWants;this.onState=onState;this.onFirstConnect=onFirstConnect;this.onContextChange=onContextChange;this.online=online;this.uuid=uuid;
  this.saved=loadSyncState(storage);this.session=null;this.memberships=[];this.membership=null;this.remote={wants:{},versions:{}};this.flushing=false;this.generation=0;this.snapshot={mode:'signed-out',pending:0,online:online()};
 }
 emit(extra={}){this.snapshot={...this.snapshot,online:this.online(),...extra};this.onState({...this.snapshot})}
 async start(){
  this.adapter.onAuthStateChange((session,event)=>setTimeout(()=>{
   if(event==='INITIAL_SESSION')return;
   if(event==='TOKEN_REFRESHED'&&session?.user?.id===this.session?.user?.id){this.session=session;this.flush();return}
   this.useSession(session);
  },0));
  const session=await this.adapter.getSession();await this.useSession(session);return this;
 }
 async useSession(session){
  const generation=++this.generation;this.session=session||null;this.membership=null;this.memberships=[];this.remote={wants:{},versions:{}};
  if(!session?.user){this.onContextChange(null);this.emit({mode:'signed-out',user:null,list:null,memberships:[],pending:0,message:'Sign in with Google to open your private family lists.'});return}
  this.onContextChange({user:session.user,list:null});
  this.emit({mode:'connecting',user:session.user,list:null,memberships:[],message:'Loading your private lists…'});
  try{
   await this.adapter.claimInvites?.();if(generation!==this.generation)return;
   const memberships=await this.adapter.listMemberships(session.user.id);if(generation!==this.generation)return;
   this.memberships=memberships;
   if(!memberships.length){this.emit({mode:'no-lists',user:session.user,list:null,memberships:[],pending:0,message:'Create a private list, or ask a list owner to invite this Google account.'});return}
   const selected=this.saved.selected[session.user.id],membership=memberships.find(item=>item.listId===selected)||memberships[0];
   await this.selectList(membership.listId,generation);
  }catch(error){if(generation===this.generation)this.emit({mode:'error',user:session.user,list:null,memberships:[],message:`Could not load private lists: ${error.message}`,error})}
 }
 async selectList(listId,generation=++this.generation){
  const membership=this.memberships.find(item=>item.listId===listId);if(!membership)throw Error('The shared list is not configured.');
  this.membership=membership;this.saved.selected[this.session.user.id]=listId;saveSyncState(this.storage,this.saved);
  this.onContextChange({user:this.session.user,list:membership});
  this.emit({mode:'connecting',user:this.session.user,list:membership,memberships:this.memberships,message:'Loading private wants…'});
  const rows=await this.adapter.fetchWants(listId);if(generation!==this.generation)return;
  this.remote=rowsToRemote(rows);const linkKey=this.linkKey();
  if(!this.saved.linked[linkKey]){
   const local=copyWants(this.getLocalWants());
   saveRecoveryBackup(this.storage,local,'before-first-sync',this.session.user.id,listId);
   if(!this.canEdit()){
    this.saved.linked[linkKey]={linkedAt:new Date().toISOString()};saveSyncState(this.storage,this.saved);this.writeVisible();this.emitReady('View-only list loaded on this device.');return;
   }
   if(!Object.keys(local).length){
    this.saved.linked[linkKey]={linkedAt:new Date().toISOString()};saveSyncState(this.storage,this.saved);this.writeVisible();
    this.emitReady('Shared list loaded on this device.');await this.flush();return;
   }
   const preview=mergePreview(local,this.remote.wants);
   this.emit({mode:'needs-import',user:this.session.user,list:membership,pending:this.pendingForCurrent().length,message:'Choose how to connect this device to the shared list.',preview});
   this.onFirstConnect(preview);return;
  }
  this.writeVisible();this.emitReady();await this.flush();if(this.pendingForCurrent().length&&!this.flushing)await this.flush();
 }
 linkKey(){return `${this.session?.user?.id||''}:${this.membership?.listId||''}`}
 pendingForCurrent(){if(!this.session?.user||!this.membership)return [];return this.saved.pending.filter(op=>op.userId===this.session.user.id&&op.listId===this.membership.listId)}
 isReady(){return this.snapshot.mode==='ready'||this.snapshot.mode==='offline'||this.snapshot.mode==='syncing'||this.snapshot.mode==='error'||this.snapshot.mode==='expired'}
 canEdit(){return !!this.membership&&['owner','editor'].includes(this.membership.permission)}
 writeVisible(){if(!this.session?.user||!this.membership)return;this.writeLocalWants(applyPending(this.remote.wants,this.saved.pending,this.session.user.id,this.membership.listId))}
 emitReady(message='Shared list is up to date.'){
  const pending=this.pendingForCurrent().length,mode=!this.online()?'offline':pending?'syncing':'ready';
  this.emit({mode,user:this.session.user,list:this.membership,memberships:this.memberships,pending,message:!this.online()?`${pending} change${pending===1?'':'s'} waiting for a connection.`:message});
 }
 async resolveFirstConnect(choice){
  if(this.snapshot.mode!=='needs-import')return;
  const local=copyWants(this.getLocalWants()),target=choice==='merge'?mergeWantStates(local,this.remote.wants):this.remote.wants;
  if(choice!=='merge'&&choice!=='shared')throw Error('Unknown first-sync choice.');
  this.saved.linked[this.linkKey()]={linkedAt:new Date().toISOString()};saveSyncState(this.storage,this.saved);
  if(choice==='merge')this.enqueueDiff(this.remote.wants,target);
  this.writeLocalWants(applyPending(this.remote.wants,this.saved.pending,this.session.user.id,this.membership.listId));this.emitReady(choice==='merge'?'Local wants queued for the shared list.':'Shared wants loaded; the original local list is preserved as a recovery backup.');await this.flush();
 }
 enqueueDiff(before,after){
  if(!this.session?.user||!this.membership||!this.canEdit())return false;
  const userId=this.session.user.id,listId=this.membership.listId;
  for(const change of diffWants(before,after)){
   const previous=[...this.saved.pending].reverse().find(op=>op.userId===userId&&op.listId===listId&&op.dexNumber===change.dexNumber);
   this.saved.pending.push({operationId:this.uuid(),userId,listId,dexNumber:change.dexNumber,priority:change.priority,baseVersion:previous?null:(this.remote.versions[change.dexNumber]||0),dependsOn:previous?.operationId||null,createdAt:new Date().toISOString()});
  }
  saveSyncState(this.storage,this.saved);this.emitReady();this.flush();return true;
 }
 localChanged(before,after){if(!this.isReady())return false;return this.enqueueDiff(before,after)}
 async refresh(){
  if(!this.session?.user||!this.membership)return;
  if(!this.online()){this.emitReady();return}
  const generation=this.generation,userId=this.session.user.id,listId=this.membership.listId;
  try{const rows=await this.adapter.fetchWants(listId);if(!this.contextMatches(generation,userId,listId))return;this.remote=rowsToRemote(rows);this.writeVisible();this.emitReady('Shared list refreshed.');await this.flush()}
  catch(error){if(!this.contextMatches(generation,userId,listId))return;this.emit({mode:'error',user:this.session.user,list:this.membership,pending:this.pendingForCurrent().length,message:`Refresh failed; local changes are safe. ${error.message}`,error})}
 }
 flush(){
  if(this.flushing)return this.flushPromise;
  if(!this.session?.user||!this.membership||!this.online()||!this.canEdit())return Promise.resolve();
  this.flushing=true;this.flushPromise=this.runFlush();return this.flushPromise;
 }
 async runFlush(){
  const generation=this.generation,userId=this.session.user.id,listId=this.membership.listId;
  const pending=()=>this.saved.pending.filter(op=>op.userId===userId&&op.listId===listId);
  try{
   while(true){
    if(!this.contextMatches(generation,userId,listId))break;
    const operation=pending().find(op=>op.baseVersion!==null&&!op.dependsOn);if(!operation)break;
    this.emit({mode:'syncing',user:this.session.user,list:this.membership,pending:pending().length,message:'Syncing local changes…'});
    try{
     const result=await this.adapter.applyOperation(operation);
     if(!this.contextMatches(generation,userId,listId))break;
     this.remote.versions[operation.dexNumber]=Number(result.version);if(result.priority)this.remote.wants[operation.dexNumber]=result.priority;else delete this.remote.wants[operation.dexNumber];
     this.saved.pending=this.saved.pending.filter(op=>op.operationId!==operation.operationId);
     for(const child of this.saved.pending)if(child.dependsOn===operation.operationId){child.dependsOn=null;child.baseVersion=Number(result.version)}
     saveSyncState(this.storage,this.saved);this.writeVisible();
    }catch(error){
     if(!this.contextMatches(generation,userId,listId))break;
     if(error.conflict||error.code==='40001'){
      const dex=operation.dexNumber;this.saved.pending=this.saved.pending.filter(op=>!(op.userId===operation.userId&&op.listId===operation.listId&&op.dexNumber===dex));saveSyncState(this.storage,this.saved);
      const rows=await this.adapter.fetchWants(listId);if(!this.contextMatches(generation,userId,listId))break;
      this.remote=rowsToRemote(rows);this.writeVisible();this.emit({mode:'error',user:this.session.user,list:this.membership,pending:pending().length,message:`A newer shared change won for #${String(dex).padStart(4,'0')}. Review it before editing again.`,error});break;
     }
     if(error.unauthorized||error.status===401){this.emit({mode:'error',user:this.session.user,list:this.membership,pending:this.pendingForCurrent().length,message:'Shared database access was rejected; pending changes remain on this device.',error});break}
     this.emit({mode:'error',user:this.session.user,list:this.membership,pending:this.pendingForCurrent().length,message:`Sync paused; pending changes remain on this device. ${error.message}`,error});break;
    }
   }
   if(this.contextMatches(generation,userId,listId)&&!pending().length&&this.snapshot.mode!=='error')this.emitReady();
  }finally{this.flushing=false;this.flushPromise=null}
 }
 contextMatches(generation,userId,listId){return this.generation===generation&&this.session?.user?.id===userId&&this.membership?.listId===listId}
 async retry(){return this.useSession(await this.adapter.getSession())}
 async signIn(){return this.adapter.signIn()}
 async signOut(){this.backup('before-sign-out');return this.adapter.signOut()}
 async createList(name){
  if(!this.session?.user)throw Error('Sign in before creating a list.');
  const membership=await this.adapter.createList(name);
  this.saved.selected[this.session.user.id]=membership.listId;saveSyncState(this.storage,this.saved);
  await this.useSession(await this.adapter.getSession());
  return membership;
 }
 async inviteMember(email,permission='editor'){
  if(this.membership?.permission!=='owner')throw Error('Only the list owner can invite people.');
  return this.adapter.inviteMember(this.membership.listId,email,permission);
 }
 async listSharing(){
  if(this.membership?.permission!=='owner')return [];
  return this.adapter.listSharing(this.membership.listId);
 }
 async removeMember(userId){
  if(this.membership?.permission!=='owner')throw Error('Only the list owner can remove people.');
  await this.adapter.removeMember(this.membership.listId,userId);
 }
 async cancelInvite(inviteId){
  if(this.membership?.permission!=='owner')throw Error('Only the list owner can cancel invitations.');
  await this.adapter.cancelInvite(this.membership.listId,inviteId);
 }
 backup(reason='manual-backup'){return saveRecoveryBackup(this.storage,this.getLocalWants(),reason,this.session?.user?.id||null,this.membership?.listId||null)}
 latestBackup(){return loadRecoveryBackups(this.storage)[0]||null}
}
