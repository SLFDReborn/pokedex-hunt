-- Fix for 042/044: Hunt failed with "cannot execute CREATE TABLE in a read-only transaction". PostgREST runs STABLE functions in a read-only transaction, and
-- since 044 the coverage engine behind Hunt keeps its working set in temporary tables. Every function that reaches it must therefore be VOLATILE.
-- Behaviour and results are unchanged. Apply after 045.
begin;

alter function collection.coverage_wants(uuid) volatile;
alter function wishlist.want_covered(uuid) volatile;
alter function wishlist.hunt_matches(uuid[], text) volatile;
alter function public.wishlist_hunt(uuid[], text, uuid, integer) volatile;
alter function public.catalogue_hunt(uuid[], text[], text, integer) volatile;

notify pgrst, 'reload schema';
commit;
