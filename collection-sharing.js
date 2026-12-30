// Collection picker, creation, renaming and sharing dialogs shared by the Lorcana and Pokémon collection screens. Elements are found by
// `${prefix}…` ids (lorcanaPicker, pokemonShareDialog, …), so each screen owns its markup while the behaviour stays identical.
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

export function renderCollectionPicker(prefix, {collections, selectedId, signedIn, busy, online}) {
  const $ = id => document.getElementById(prefix + id);
  const selected = collections.find(c => c.id === selectedId) || null;
  $('Picker').hidden = !signedIn;
  $('Collection').innerHTML = collections.map(c => `<option value="${esc(c.id)}"${c.id === selectedId ? ' selected' : ''}>${esc(c.name)}${c.permission === 'owner' ? '' : ' (view only)'}</option>`).join('') || '<option value="">No collections yet</option>';
  $('Collection').disabled = !collections.length || busy;
  $('NewCollection').disabled = !signedIn || !online || busy;
  $('Share').disabled = !selected || selected.permission !== 'owner' || !online || busy;
  $('Access').textContent = !signedIn ? '' : !selected ? 'Create a collection to start tracking cards. You can share it with family later.'
    : selected.permission === 'owner' ? 'You own this collection. Owners can edit it and manage who can see it.' : 'View only: the owners of this collection edit it.';
}

// host: {userId(), selectedId(), selected(), create(created), renamed(name), accessChanged(), select(id)}
export function setupCollectionSharing(prefix, {rpc, host}) {
  const $ = id => document.getElementById(prefix + id);
  let sharingToken = 0;
  const shareStatus = message => { $('ShareStatus').textContent = message; };
  $('NewCollection').onclick = () => { $('CreateName').value = ''; $('CreateStatus').textContent = ''; $('CreateDialog').showModal(); };
  $('CreateCancel').onclick = () => $('CreateDialog').close();
  $('CreateForm').onsubmit = async event => {
    event.preventDefault();
    const name = $('CreateName').value.trim(), userId = host.userId();
    if (!name || !userId) return;
    $('CreateStatus').textContent = 'Creating…';
    try {
      const created = await rpc('collection_create', host.createArgs ? host.createArgs(name) : {p_name: name});
      if (host.userId() !== userId) return;
      $('CreateDialog').close();
      await host.created(created);
    } catch (error) { $('CreateStatus').textContent = error.message; }
  };
  $('Collection').onchange = () => { const id = $('Collection').value; if (id && id !== host.selectedId()) host.select(id); };

  function renderMembers(rows) {
    const self = host.userId();
    $('Members').replaceChildren(...rows.map(row => {
      const item = document.createElement('li'), label = document.createElement('span'); item.className = 'lorcana-member';
      const me = row.type === 'member' && row.id === self;
      label.textContent = row.type === 'member' ? `${row.displayName}${row.email && row.displayName !== row.email ? ' · ' + row.email : ''}${me ? ' (you)' : ''}` : `${row.email} · invited, waiting for sign-in`;
      item.append(label);
      const select = document.createElement('select'); select.setAttribute('aria-label', `Access for ${row.displayName || row.email}`);
      for (const [value, text] of [['owner', 'Owner'], ['viewer', 'Viewer']]) { const option = document.createElement('option'); option.value = value; option.textContent = text; select.append(option); }
      select.value = row.permission;
      const id = host.selectedId();
      select.onchange = () => manage(row.type === 'member' ? 'collection_set_member_permission' : 'collection_invite',
        row.type === 'member' ? {p_collection_id: id, p_user_id: row.id, p_permission: select.value} : {p_collection_id: id, p_email: row.email, p_permission: select.value}, 'Access updated.');
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'secondary'; remove.textContent = row.type === 'member' ? 'Remove' : 'Cancel invite';
      remove.onclick = () => manage(row.type === 'member' ? 'collection_remove_member' : 'collection_cancel_invite',
        row.type === 'member' ? {p_collection_id: id, p_user_id: row.id} : {p_collection_id: id, p_invite_id: row.id}, row.type === 'member' ? 'Member removed.' : 'Invitation cancelled.');
      remove.hidden = me;
      item.append(select, remove); return item;
    }));
  }
  async function loadSharing() {
    const id = host.selectedId(), token = ++sharingToken;
    try { const rows = await rpc('collection_get_sharing', {p_collection_id: id}); if (token !== sharingToken || id !== host.selectedId()) return; renderMembers(rows); }
    catch (error) { if (token === sharingToken) shareStatus(error.message); }
  }
  async function manage(name, args, done) {
    const id = host.selectedId(); shareStatus('Saving…');
    try { await rpc(name, args); if (id !== host.selectedId()) return; shareStatus(done); } catch (error) { shareStatus(error.message); }
    await loadSharing();
    // Someone who demoted themselves loses edit rights; the screen refreshes the collection list.
    try { await host.accessChanged(); } catch { /* the dialog already shows the outcome */ }
  }
  $('Share').onclick = () => {
    const c = host.selected(); if (!c || c.permission !== 'owner') return;
    $('ShareName').value = c.name; shareStatus(''); $('Members').replaceChildren(); $('ShareDialog').showModal(); loadSharing();
  };
  $('ShareClose').onclick = () => { sharingToken++; $('ShareDialog').close(); };
  $('RenameForm').onsubmit = async event => {
    event.preventDefault();
    const c = host.selected(), name = $('ShareName').value.trim(); if (!c || !name) return;
    shareStatus('Saving…');
    try { await rpc('collection_rename', {p_collection_id: c.id, p_name: name}); host.renamed(name); shareStatus('Name saved.'); }
    catch (error) { shareStatus(error.message); }
  };
  $('InviteForm').onsubmit = async event => {
    event.preventDefault();
    const email = $('InviteEmail').value.trim(), id = host.selectedId(); if (!email || !id) return;
    shareStatus('Saving…');
    try {
      const result = await rpc('collection_invite', {p_collection_id: id, p_email: email, p_permission: $('InvitePermission').value});
      $('InviteEmail').value = '';
      shareStatus(result.status === 'member' ? `${result.email} now has access.` : `${result.email} will get access when they sign in with that email.`);
    } catch (error) { shareStatus(error.message); }
    await loadSharing();
  };
}
