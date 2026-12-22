-- Eigene Kartensuche (Wunsch des Users, 22.12.2026): Die Kartensuche im Suche-Tab, im Deck-Editor
-- und im Cube fragte bisher bei jedem Tippen live Scryfall (2-4 s je neuem Teilwort). Alles, was
-- sie dafür braucht, steht nach diesem Skript und dem nächsten Nachtlauf in der eigenen Datenbank.
--
-- Im Supabase-Dashboard unter "SQL Editor" ausführen, danach den Workflow "Daily Scryfall card
-- sync" einmal von Hand starten (Teil 7 füllt die Tabelle). Bis dahin fragt die App wie bisher
-- Scryfall. Idempotent.
--
-- 1. card_search_index: eine schmale Zeile je Karte (~250 Byte, zusammen rund 12 MB). Bewusst NICHT
--    neue Spalten an scryfall_cards: Die Tabelle trägt Regeltexte und Bilder, eine Teilwort-Suche
--    las sie jedes Mal ganz - nach einer Pause über 3 s, bis zum Timeout. Die schmale Tabelle ist
--    klein genug, um ohne weiteren Index in Millisekunden durchsucht zu werden.
-- 2. card_search(): Suche mit allen Filtern, seitenweise, fertig verknüpft mit scryfall_cards.
-- 3. card_name_search(): Vorschläge beim Tippen, englisch und deutsch.
--
-- Nur öffentliche Kartendaten, keine Nutzerdaten: lesen darf jeder, schreiben nur der Nachtlauf.

create table if not exists public.card_search_index (
  oracle_id uuid primary key,
  name text not null,
  front_name_normalized text not null,
  -- Gefaltet mit foldCardText() (src/app/card-search-text.ts); search_de = alle deutschen Namen,
  -- beide samt Alternativnamen ("Godzilla ..."), getrennt durch " | ".
  search_en text not null,
  search_de text not null default '',
  printed_de text,
  -- Neuester deutscher Druck mit echtem Bild (Scryfall-ID), sonst null.
  de_print uuid,
  type_line text not null default '',
  cmc numeric,
  -- Ein Wert je Kartenseite; "*" zählt wie bei Scryfall als 0.
  power numeric[] not null default '{}',
  toughness numeric[] not null default '{}',
  keywords text[] not null default '{}',
  color_mask integer not null default 0,
  rarity_mask integer not null default 0,
  -- Bits wie scryfall_prints.legal_mask (LEGALITY_FORMATS im Nachtlauf).
  legal_mask integer not null default 0,
  -- Gibt es einen Papierdruck? (sonst nur digital, z. B. Alchemy)
  paper boolean not null default true,
  synced_at timestamptz not null default now()
);

comment on table public.card_search_index is
  'Suchindex der eigenen Kartensuche, eine schmale Zeile je Karte. Gefüllt vom nächtlichen Scryfall-Abgleich, Teil 7; gelesen über card_search() und card_name_search().';

alter table public.card_search_index enable row level security;

drop policy if exists "Card search index is readable by anyone" on public.card_search_index;
create policy "Card search index is readable by anyone"
on public.card_search_index
for select
to public
using (true);

grant select on public.card_search_index to anon, authenticated;

-- p: words, types, keyword, power, toughness (7 = 7 oder mehr), cmc (7 = 7 oder mehr), colors +
-- colorsExact, within (erlaubte Farbidentität), rarities, legal (jeweils Bitmaske), effects +
-- effectsAll, paper (nur Papierkarten), order ('name' | 'cmc'), page, size. Fehlende Schlüssel = kein Filter.
create or replace function public.card_search(p jsonb)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  v_words text[] := array(select '%' || w || '%' from jsonb_array_elements_text(coalesce(p->'words', '[]')) w);
  v_types text[] := array(select '%' || lower(w) || '%' from jsonb_array_elements_text(coalesce(p->'types', '[]')) w);
  v_power int[] := array(select w::int from jsonb_array_elements_text(coalesce(p->'power', '[]')) w);
  v_toughness int[] := array(select w::int from jsonb_array_elements_text(coalesce(p->'toughness', '[]')) w);
  v_effects text[] := array(select w from jsonb_array_elements_text(coalesce(p->'effects', '[]')) w);
  v_effects_all boolean := coalesce((p->>'effectsAll')::boolean, true);
  v_keyword text := lower(p->>'keyword');
  v_cmc numeric := (p->>'cmc')::numeric;
  v_colors int := (p->>'colors')::int;
  v_exact boolean := coalesce((p->>'colorsExact')::boolean, true);
  v_within int := (p->>'within')::int;
  v_rarities int := (p->>'rarities')::int;
  v_legal int := (p->>'legal')::int;
  v_paper boolean := coalesce((p->>'paper')::boolean, false);
  v_by_cmc boolean := (p->>'order') = 'cmc';
  v_size int := greatest(1, least(coalesce((p->>'size')::int, 175), 200));
  v_page int := greatest(1, coalesce((p->>'page')::int, 1));
  v_result jsonb;
begin
  with effect_names as (
    select e.front_name_normalized
      from scryfall_card_effects e
     where e.category = any (v_effects)
     group by e.front_name_normalized
    having not v_effects_all or count(*) = cardinality(v_effects)
  ),
  hits as (
    select i.oracle_id, i.name, i.cmc, i.printed_de, i.de_print
      from card_search_index i
     where (cardinality(v_words) = 0 or i.search_en like all (v_words) or i.search_de like all (v_words))
       and (cardinality(v_types) = 0 or i.type_line like all (v_types))
       and (v_keyword is null or v_keyword = any (i.keywords))
       and (v_cmc is null or i.cmc = v_cmc or (v_cmc >= 7 and i.cmc >= 7))
       and (v_colors is null
            or (v_exact and i.color_mask = v_colors)
            or (not v_exact and i.color_mask & v_colors = v_colors))
       and (v_within is null or i.color_mask & ~v_within = 0)
       and (v_rarities is null or i.rarity_mask & v_rarities <> 0)
       and (v_legal is null or i.legal_mask & v_legal <> 0)
       and (not v_paper or i.paper)
       and (cardinality(v_power) = 0
            or exists (select 1 from unnest(i.power) x where x = any (v_power) or (7 = any (v_power) and x >= 7)))
       and (cardinality(v_toughness) = 0
            or exists (select 1 from unnest(i.toughness) x where x = any (v_toughness) or (7 = any (v_toughness) and x >= 7)))
       and (cardinality(v_effects) = 0
            or i.front_name_normalized in (select n.front_name_normalized from effect_names n))
  ),
  seite as (
    select h.*, row_number() over (order by case when v_by_cmc then h.cmc end, h.name, h.oracle_id) as nr
      from hits h
     order by case when v_by_cmc then h.cmc end, h.name, h.oracle_id
     limit v_size offset (v_page - 1) * v_size
  )
  select jsonb_build_object(
           'total', (select count(*) from hits),
           'cards', coalesce(
             (select jsonb_agg(
                       (to_jsonb(c) - 'synced_at' - 'commander_legal')
                         || jsonb_build_object('printed_de', s.printed_de, 'de_print', s.de_print)
                       order by s.nr)
                from seite s
                join scryfall_cards c on c.oracle_id = s.oracle_id),
             '[]'))
    into v_result;
  return v_result;
end;
$$;

grant execute on function public.card_search(jsonb) to anon, authenticated;

-- Vorschläge beim Tippen. p_text ist schon gefaltet; jedes Wort muss vorkommen. Reihenfolge: Name
-- beginnt mit der Eingabe, dann Treffer am Wortanfang, dann kurze Namen. printed_de nur, wenn erst
-- der deutsche Name passt.
create or replace function public.card_name_search(
  p_text text,
  p_kind text default 'any',
  p_limit integer default 12
)
returns table (name text, printed_de text)
language sql
stable
set search_path = public
as $$
  with q as (
    select p_text as t,
           array(select '%' || w || '%' from unnest(string_to_array(p_text, ' ')) w where w <> '') as words
  ),
  hits as (
    select i.name, i.printed_de, i.search_en like all (q.words) as en,
           case when i.search_en like all (q.words) then i.search_en else i.search_de end as s,
           q.t
      from card_search_index i, q
     where length(q.t) >= 2
       and (i.search_en like all (q.words) or i.search_de like all (q.words))
       and (p_kind = 'any'
            or exists (select 1
                         from scryfall_commander_names k
                        where k.name_normalized = i.front_name_normalized
                          and (p_kind = 'commanderOrBackground' or k.kind = 'commander')))
  )
  select h.name, case when h.en then null else h.printed_de end
    from hits h
   order by h.s like h.t || '%' desc, h.en desc, ' ' || h.s like '% ' || h.t || '%' desc, length(h.name), h.name
   limit greatest(1, least(coalesce(p_limit, 12), 50));
$$;

grant execute on function public.card_name_search(text, text, integer) to anon, authenticated;

notify pgrst, 'reload schema';
