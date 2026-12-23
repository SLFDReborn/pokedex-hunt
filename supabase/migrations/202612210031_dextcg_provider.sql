-- A third Pokémon provider (stage 4b of docs/DATA_MODEL.md). Apply after 030. Additive.
-- 'dextcg' holds sets built from a person's own DexTCG export for products no catalogue source carries (Half Decks, Energies, Battle Academy,
-- special starter sets…). They contain only the cards seen in that export and have no images. Sets another provider already holds are never
-- replaced: the admin panel skips them.
begin;

insert into catalog.provider(id, game_id, name, attribution) values
 ('dextcg', 'pokemon', 'DexTCG export', 'Sets built from a DexTCG collection export by a catalogue administrator, for products that no catalogue source lists. Card names and numbers as exported by DexTCG.');

notify pgrst, 'reload schema';
commit;
