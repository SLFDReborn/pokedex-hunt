// Validate the real password identity on an ephemeral client before publishing
// its session to the app. A failed/unregistered login never activates sync.
export async function signInRestrictedTest({client, probe, email, password}) {
 let promoted=false;
 try {
  const {data:current,error:currentError}=await client.auth.getSession();
  if(currentError)throw currentError;
  if(current.session)throw Error('Sign out before switching accounts.');
  const {data,error}=await probe.auth.signInWithPassword({email:email.trim(),password});
  if(error)throw error;
  if(!data?.session)throw Error('Test sign-in returned no session.');
  const {data:status,error:statusError}=await probe.rpc('test_account_status');
  if(statusError)throw statusError;
  if(!status?.enabled||!status.isTestIdentity)throw Error('This account is not an authorized test identity.');
  const {data:latest,error:latestError}=await client.auth.getSession();
  if(latestError)throw latestError;
  if(latest.session)throw Error('Another account signed in. Sign out before switching accounts.');
  const {error:sessionError}=await client.auth.setSession({access_token:data.session.access_token,refresh_token:data.session.refresh_token});
  if(sessionError)throw sessionError;
  promoted=true;
 } finally {
  // Revoking a promoted session here would also revoke the app's refresh token.
  if(!promoted)await probe.auth.signOut({scope:'local'}).catch(()=>{});
  probe.auth.stopAutoRefresh();
 }
}
