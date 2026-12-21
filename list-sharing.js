// Membership management needs verified online access, even when saved wants
// remain usable offline. A change of access invalidates pending UI responses.
export function createSharingLoader({getContext, fetchRows, onChange, onError}) {
 let key='', request=null, rows=[];
 const contextKey=()=>{
  const context=getContext();
  return context?.canManage&&context.userId&&context.listId?JSON.stringify([context.userId,context.listId]):'';
 };
 function clear(){
  const changed=key||request||rows.length;
  key='';request=null;rows=[];
  if(changed)onChange({rows,loading:false});
 }
 async function refresh(force=false){
  const next=contextKey();
  if(!next){clear();return}
  if(key===next&&(request||!force))return;
  if(key!==next)rows=[];
  key=next;const token={};request=token;
  const current=()=>request===token&&key===next&&contextKey()===next;
  onChange({rows,loading:true});
  try{
   const result=await fetchRows();
   if(current())rows=result;
  }catch(error){
   if(current()){rows=[];onError(error)}
  }finally{
   if(request===token){
    if(contextKey()!==next)clear();
    else{request=null;onChange({rows,loading:false})}
   }
  }
 }
 return {refresh,clear};
}
