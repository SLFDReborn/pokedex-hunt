import {catalogueRpc} from './supabase-sync.js?v=0.15.0';
import {buildLorcanaCatalogueImport} from './catalog-lorcana.js?v=0.15.0';
import {validateVariantGroups} from './catalog-variants.js?v=0.15.0';

const TIERS = ['common', 'uncommon', 'rare', 'premium', 'secret', 'promo', 'unknown'];
const MAX_FILE_BYTES = 40 * 1024 * 1024;

// Compare a prepared import with the sets already in the database.
export function comparePlan(plan, info) {
  return plan.sets.map(batch => {
    const existing = info.sets.find(set => set.game === plan.game && set.provider === plan.provider && set.language === plan.language && set.externalId === batch.set.externalId);
    return {batch, existing, state: !existing ? 'new' : existing.cardCount !== batch.cards.length ? 'changed' : 'same'};
  });
}

// Each set is one atomic RPC, so an interruption leaves earlier sets published and the rest untouched.
export async function publishBatches(plan, batches, {rpc = catalogueRpc, report = () => {}, stopped = () => false} = {}) {
  const failures = [], warnings = new Set(), counts = {added: 0, updated: 0, retired: 0};
  let published = 0;
  for (const batch of batches) {
    if (stopped()) break;
    try {
      report(`${published + failures.length + 1}/${batches.length}: publishing ${batch.set.name} (${batch.cards.length} cards)…`);
      const result = await rpc('catalog_import_set', {p_game: plan.game, p_provider: plan.provider, p_language: plan.language,
        p_set: batch.set, p_cards: batch.cards, p_expected_ids: batch.expectedIds});
      published++;
      for (const key of Object.keys(counts)) counts[key] += Number(result[key]) || 0;
      for (const warning of result.warnings || []) warnings.add(warning);
    } catch (error) { failures.push({name: batch.set.name, message: error.message}); }
  }
  return {published, failures, counts, warnings: [...warnings], stopped: stopped()};
}

// The checked groups (images compared, human decisions applied; scripts/build-variant-links.mjs) replace the groups LorcanaJSON's links suggest.
export function applyVariantFile(plan, file) {
  const known = new Set(plan.sets.flatMap(batch => batch.expectedIds));
  plan.variantGroups = validateVariantGroups(file, known);
  plan.variantSource = 'checked';
  return plan;
}

// Art groups restricted to printings whose set is already in the database (the server rejects unknown cards).
export function linksForDatabase(plan, info) {
  const published = new Set(info.sets.filter(set => set.game === plan.game && set.provider === plan.provider && set.language === plan.language).map(set => set.externalId));
  const available = new Set(plan.sets.filter(batch => published.has(batch.set.externalId)).flatMap(batch => batch.expectedIds));
  return plan.variantGroups.map(ids => ids.filter(id => available.has(id))).filter(ids => ids.length > 1);
}

export async function publishVariantLinks(plan, info, {rpc = catalogueRpc} = {}) {
  const groups = linksForDatabase(plan, info);
  const result = await rpc('catalog_link_families', {p_game: plan.game, p_provider: plan.provider, p_language: plan.language, p_groups: groups});
  return {...result, skipped: plan.variantGroups.length - groups.length};
}

export function setupCatalogDatabaseAdmin({fetchBundled = async () => { const response = await fetch('./data/lorcana-en.json?v=0.15.0'); return response.ok ? response.json() : {cards: []}; },
  fetchVariants = async () => { const response = await fetch('./data/lorcana-variant-groups.json?v=0.15.0', {cache: 'no-cache'}); return response.ok ? response.json() : null; }} = {}) {
  const $ = id => document.getElementById(id);
  let userId = null, epoch = 0, plan = null, info = null, running = false, stop = false;
  const status = message => { $('catalogAdminStatus').textContent = message; };
  const buttons = () => {
    const ready = Boolean(plan) && !running;
    $('catalogAdminPublishChanged').disabled = !ready; $('catalogAdminPublishAll').disabled = !ready; $('catalogAdminPublishLinks').disabled = !ready;
    $('catalogAdminStop').hidden = !running;
  };
  const refreshInfo = async () => { info = await catalogueRpc('catalog_info', {p_game: 'lorcana'}); return info; };

  function renderRarities() {
    const rows = (info?.unreviewedRarities || []).map(rarity => {
      const row = document.createElement('div'), label = document.createElement('span'), select = document.createElement('select'), save = document.createElement('button');
      row.className = 'rarity-row'; label.textContent = `${rarity.game} · ${rarity.label}`;
      select.setAttribute('aria-label', `Tier for ${rarity.label}`);
      for (const tier of TIERS) { const option = document.createElement('option'); option.value = tier; option.textContent = tier; select.append(option); }
      save.type = 'button'; save.className = 'secondary'; save.textContent = 'Save tier';
      save.onclick = async () => {
        save.disabled = true;
        try { await catalogueRpc('catalog_update_rarity', {p_rarity_id: rarity.id, p_tier: select.value}); await refreshInfo(); renderRarities(); status(`${rarity.label} saved as ${select.value}.`); }
        catch (error) { status(error.message); save.disabled = false; }
      };
      row.append(label, select, save); return row;
    });
    const heading = document.createElement('p'); heading.className = 'muted';
    heading.textContent = 'New rarity names need a tier (used for filters such as bulk / standard). Choose one for each:';
    $('catalogAdminRarities').replaceChildren(...(rows.length ? [heading, ...rows] : []));
  }

  function renderPlan() {
    if (!plan || !info) { $('catalogAdminSets').replaceChildren(); return; }
    $('catalogAdminSets').replaceChildren(...comparePlan(plan, info).map(({batch, existing, state}) => {
      const item = document.createElement('li');
      item.textContent = `${batch.set.code} · ${batch.set.name} — ${batch.cards.length} cards · ${state === 'new' ? 'not in the database' : state === 'changed' ? `database has ${existing.cardCount}` : 'in the database'}`;
      return item;
    }));
  }

  async function loadFile(file) {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) throw Error('Choose a LorcanaJSON file smaller than 40 MB.');
    status('Reading the file…');
    const raw = JSON.parse(await file.text());
    let previous = {cards: []};
    try { previous = await fetchBundled(); } catch { /* retired printings are optional context */ }
    plan = buildLorcanaCatalogueImport(raw, previous);
    let variantNote = ' Variant groups come from the LorcanaJSON links only (run scripts/build-variant-links.mjs to check them against the images).';
    try {
      const response = await fetchVariants();
      if (response) { applyVariantFile(plan, response); variantNote = ` ${plan.variantGroups.length} variant groups from the checked file (images compared).`; }
    } catch (error) { variantNote = ' The checked variant file could not be used (' + error.message + '); using the LorcanaJSON links.'; }
    await refreshInfo(); renderPlan(); renderRarities(); buttons();
    const open = comparePlan(plan, info).filter(entry => entry.state !== 'same').length;
    status(`${plan.totals.cards.toLocaleString()} printings in ${plan.totals.sets} sets (generated ${plan.generatedOn || 'unknown'}). ${open} new or changed sets.`
      + `${plan.totals.retired ? ` ${plan.totals.retired} retired printings carried over.` : ''}${plan.warnings.length ? ' Notes: ' + plan.warnings.join(' ') : ''}${variantNote}`);
  }

  async function run(select) {
    if (running || !plan) return;
    const batches = select(comparePlan(plan, info)).map(entry => entry.batch);
    if (!batches.length) { status('Everything in this file is already in the database. Use Publish all sets to refresh it.'); return; }
    running = true; stop = false; buttons();
    try {
      const result = await publishBatches(plan, batches, {report: status, stopped: () => stop});
      let note = '';
      try {
        await refreshInfo(); renderPlan(); renderRarities();
        if (!result.stopped && !result.failures.length) { const linked = await publishVariantLinks(plan, info); note = ` ${linked.groups} art groups linked.`; }
      } catch (error) { note = ' Could not refresh the set list or link variants: ' + error.message; }
      status(`${result.stopped ? 'Stopped. ' : ''}${result.published} sets published (${result.counts.added} added, ${result.counts.updated} updated, ${result.counts.retired} retired). `
        + `${result.failures.length} failed.${result.failures.length ? ' ' + result.failures.map(failure => `${failure.name}: ${failure.message}`).join(' | ') : ''}${result.warnings.length ? ' ' + result.warnings.join(' ') : ''}${note}`);
    } catch (error) { status('Publishing could not finish: ' + error.message); }
    finally { running = false; buttons(); }
  }

  $('catalogAdminFile').onchange = event => { loadFile(event.target.files[0]).catch(error => status('Could not read the file: ' + error.message)).finally(() => { event.target.value = ''; }); };
  $('catalogAdminPublishChanged').onclick = () => run(entries => entries.filter(entry => entry.state !== 'same'));
  $('catalogAdminPublishAll').onclick = () => run(entries => entries);
  $('catalogAdminPublishLinks').onclick = async () => {
    if (running || !plan) return;
    running = true; buttons();
    try {
      await refreshInfo();
      const result = await publishVariantLinks(plan, info);
      status(`${result.groups} art groups linked (${result.cards} printings, ${result.changed} changed, ${result.cleared} unlinked).${result.skipped ? ` ${result.skipped} groups wait for sets that are not published yet.` : ''}`);
    } catch (error) { status('Linking variants failed: ' + error.message); }
    finally { running = false; buttons(); }
  };
  $('catalogAdminStop').onclick = () => { stop = true; status('Stopping after the current set. Published sets are saved.'); };
  buttons();

  return async user => {
    const id = user?.id || null;
    if (id === userId) return;
    userId = id; const token = ++epoch; stop = true; plan = null; info = null;
    $('catalogAdminPanel').hidden = true; $('catalogAdminSets').replaceChildren(); $('catalogAdminRarities').replaceChildren(); status(''); buttons();
    if (!id) return;
    try {
      const next = await refreshInfo();
      if (token !== epoch) return;
      $('catalogAdminPanel').hidden = !next.admin;
      if (next.admin) { renderRarities(); status(`${next.cardCount.toLocaleString()} Lorcana printings in the database. Choose a LorcanaJSON file to compare and publish.`); }
    } catch { /* migration 012 is not installed yet: keep the panel hidden */ }
  };
}
