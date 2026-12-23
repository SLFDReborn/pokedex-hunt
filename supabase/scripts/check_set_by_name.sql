-- Where is a set? Read-only: run in the Supabase SQL editor and paste the result.
-- Change the pattern on the first line to the set you are looking for. Shows every set of that name in any language and provider, with its card count.
with wanted(pattern) as (values ('%generations%'))
select s.language, s.provider_id, s.external_id, s.code, s.name, s.attributes->'aliases' aliases,
  (select count(*) from catalog.card c where c.set_id = s.id) cards
from catalog.card_set s, wanted w
where s.game_id = 'pokemon' and (s.name ilike w.pattern or s.external_id ilike w.pattern or s.code ilike w.pattern)
order by s.language, s.provider_id, s.external_id;
