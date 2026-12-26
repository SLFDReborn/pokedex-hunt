-- Removes the images an image supplement gave to ONE set, so a corrected supplement can fill them again (catalog_set_images never replaces an image).
-- Only images from the supplement hosts are removed; TCGdex artwork stays. Change the three values below, run in the SQL editor as the project owner.
-- Example: the 30th Classic Collection received the main 30th Celebration pictures in 0.14.2-0.14.4.
begin;

with target as (select s.id, s.game_id, s.language from catalog.card_set s where s.game_id = 'pokemon' and s.language = 'en' and s.external_id = '30th-c'),
cleared as (
  update catalog.card c set image_url = null, image_revision = now()::text, updated_at = now()
  from target t
  where c.set_id = t.id and (c.image_url like 'https://tcgplayer-cdn.tcgplayer.com/%' or c.image_url like 'https://images.pokemontcg.io/%')
  returning t.game_id, t.language)
update catalog.dataset_revision r set revision = r.revision + 1, updated_at = now()
where (r.game_id, r.language) in (select game_id, language from cleared);

select count(*) as cards_without_image_now from catalog.card c join catalog.card_set s on s.id = c.set_id
where s.game_id = 'pokemon' and s.language = 'en' and s.external_id = '30th-c' and c.image_url is null;

commit;
