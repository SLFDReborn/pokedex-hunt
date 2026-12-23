import {authenticatedRpc as rpc,signInWithTestAccount} from './supabase-sync.js?v=0.13.19';

export function setupTestAccounts({configured,getUser,refresh,notify}) {
 const $=id=>document.getElementById(id);
 let account=null,epoch=0,status=null,loading=false,resetting=false,loginBusy=false,lastLoad=0;
 function render(){
  $('openTestSignIn').hidden=!configured||!!account;
  $('testAccountPanel').hidden=!status?.enabled;
  $('testAccountLabel').textContent=status?.isTestIdentity?'You are using the restricted test account.':'You are an authorized tester.';
  const lists=status?.lists||[];
  $('sampleListsSummary').textContent=lists.length?lists.map(list=>`${list.name}: ${list.cardName||'sample card'} · set ${list.setId||'—'}`).join('\n'):'Create two sample wishlists to test both owner and viewer roles.';
  $('resetTestSamples').textContent=resetting?'Preparing samples…':lists.length?'Reset sample wishlists':'Create sample wishlists';
  $('resetTestSamples').disabled=loading||resetting||!navigator.onLine;
 }
 async function load(force=false){
  if(!account||!navigator.onLine||loading||resetting||(!force&&Date.now()-lastLoad<30000))return;
  const current=epoch;loading=true;
  try{const next=await rpc('test_account_status');if(current!==epoch)return;status=next;lastLoad=Date.now();$('testAccountStatus').textContent=''}
  catch(error){if(current===epoch){lastLoad=Date.now();$('testAccountStatus').textContent='Could not load sample access: '+error.message}}
  finally{if(current===epoch){loading=false;render()}}
 }
 $('openTestSignIn').onclick=()=>{$('testSignInStatus').textContent='';$('testSignInDialog').showModal();$('testEmail').focus()};
 $('testSignInDialog').addEventListener('close',()=>{$('testPassword').value='';$('testEmail').value=''});
 $('testSignInDialog').addEventListener('cancel',event=>{if(loginBusy)event.preventDefault()});
 $('testSignInForm').onsubmit=async event=>{
  event.preventDefault();if(loginBusy)return;
  const email=$('testEmail').value,password=$('testPassword').value;$('testPassword').value='';
  loginBusy=true;$('testSignInSubmit').disabled=true;$('closeTestSignIn').disabled=true;$('googleSignIn').disabled=true;
  $('testSignInStatus').textContent='Signing in…';
  try{await signInWithTestAccount(email,password);$('testSignInDialog').close();await refresh();notify('Signed in to the restricted test account.')}
  catch(error){$('testSignInStatus').textContent=error.message}
  finally{loginBusy=false;$('testSignInSubmit').disabled=false;$('closeTestSignIn').disabled=false;$('googleSignIn').disabled=false}
 };
 $('resetTestSamples').onclick=async()=>{
  if(!status?.enabled||loading||resetting||!navigator.onLine)return;
  if(status.lists?.length&&!window.confirm('Replace both [TEST] wishlists and their find notifications? Finish or discard sample edits and close other test tabs first. Your real lists are unchanged.'))return;
  const current=epoch,runId=status.runId;resetting=true;render();
  try{
   const next=await rpc('reset_test_samples',{p_expected_run:runId});if(current!==epoch)return;
   status=next;await refresh();if(current===epoch)notify('Sample wishlists are ready. Select their set in Hunt to try Found.');
  }catch(error){if(current===epoch){resetting=false;await load(true);if(current===epoch)$('testAccountStatus').textContent=error.message}}
  finally{if(current===epoch){resetting=false;render()}}
 };
 window.addEventListener('online',()=>{render();load(true)});
 window.addEventListener('offline',render);
 render();
 return {setUser(user){
  const next=user?.id||null;
  if(next!==account){account=next;epoch++;status=null;loading=false;resetting=false;lastLoad=0;$('testAccountStatus').textContent='';render();if(account&&$('testSignInDialog').open)$('testSignInDialog').close()}
  if(getUser()?.id===account)load();
 }};
}
