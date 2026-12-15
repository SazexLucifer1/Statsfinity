-- Bracket-Update von Wizards of the Coast vom 14.12.2026 (Commander Brackets Beta Update)
-- https://magic.wizards.com/en/news/announcements/commander-brackets-beta-update-december-14-2026
--
-- Von Hand im Supabase-SQL-Editor ausführen. Drei Teile:
--
-- 1. public.game_changers: die offizielle Game-Changer-Liste (59 Karten) samt der fünf Kategorien
--    des Updates. Scryfall führt nur ein Ja/Nein (scryfall_cards.game_changer) und keine Kategorie,
--    und das Ja/Nein hängt nach einem Update Tage hinterher. Die App nimmt diese Tabelle als Quelle,
--    sobald es sie gibt; Scryfalls Kennzeichen ist nur noch der Rückfall. Bei jedem künftigen
--    Bracket-Update wird diese Liste von Hand nachgezogen.
-- 2. decks.is_cedh: B5-Decks kann der Besitzer selbst als cEDH markieren.
-- 3. Alle selbst gesetzten Brackets zurück auf Automatik (Entscheidung des Users, 15.12.2026): Die
--    Stufen bedeuten seit dem Update etwas anderes, jeder soll neu wählen.
-- 4. Die Automatik-Stufe aller Commander-Decks gleich hier nach den neuen Regeln ausrechnen, damit
--    niemand jedes Deck einmal öffnen muss. Dieselben Regeln wie analyzeBracket() in
--    src/app/bracket.ts - wer dort etwas ändert, muss diesen Teil nicht nachziehen (er läuft nur
--    einmal), die App schreibt die Stufe beim nächsten Öffnen durch den Besitzer ohnehin neu.

-- --- 1. Game Changer mit Kategorie ---------------------------------------------------------------

create table if not exists public.game_changers (
  -- Wie scryfall_cards.front_name_normalized: Vorderseite, klein, typografische Apostrophe gerade.
  name_normalized text primary key,
  name text not null,
  category text not null
    check (category in ('disruption', 'tutor', 'resource', 'fast_mana', 'combo'))
);

alter table public.game_changers enable row level security;

drop policy if exists "game_changers lesen" on public.game_changers;
create policy "game_changers lesen" on public.game_changers
  for select to anon, authenticated using (true);

-- Komplett neu schreiben: Die Liste ersetzt die vorige, gestrichene Karten müssen verschwinden.
delete from public.game_changers;

insert into public.game_changers (name_normalized, name, category) values
  -- Disruption (17)
  ('aura shards', 'Aura Shards', 'disruption'),
  ('braids, cabal minion', 'Braids, Cabal Minion', 'disruption'),
  ('cyclonic rift', 'Cyclonic Rift', 'disruption'),
  ('drannith magistrate', 'Drannith Magistrate', 'disruption'),
  ('farewell', 'Farewell', 'disruption'),
  ('fierce guardianship', 'Fierce Guardianship', 'disruption'),
  ('force of will', 'Force of Will', 'disruption'),
  ('glacial chasm', 'Glacial Chasm', 'disruption'),
  ('grand arbiter augustin iv', 'Grand Arbiter Augustin IV', 'disruption'),
  ('humility', 'Humility', 'disruption'),
  ('narset, parter of veils', 'Narset, Parter of Veils', 'disruption'),
  ('notion thief', 'Notion Thief', 'disruption'),
  ('opposition agent', 'Opposition Agent', 'disruption'),
  ('orcish bowmasters', 'Orcish Bowmasters', 'disruption'),
  ('teferi''s protection', 'Teferi''s Protection', 'disruption'),
  ('tergrid, god of fright', 'Tergrid, God of Fright', 'disruption'),
  ('the tabernacle at pendrell vale', 'The Tabernacle at Pendrell Vale', 'disruption'),
  -- Tutors (15)
  ('crop rotation', 'Crop Rotation', 'tutor'),
  ('demonic consultation', 'Demonic Consultation', 'tutor'),
  ('demonic tutor', 'Demonic Tutor', 'tutor'),
  ('enlightened tutor', 'Enlightened Tutor', 'tutor'),
  ('entomb', 'Entomb', 'tutor'),
  ('gamble', 'Gamble', 'tutor'),
  ('gifts ungiven', 'Gifts Ungiven', 'tutor'),
  ('imperial seal', 'Imperial Seal', 'tutor'),
  ('intuition', 'Intuition', 'tutor'),
  ('mystical tutor', 'Mystical Tutor', 'tutor'),
  ('natural order', 'Natural Order', 'tutor'),
  ('survival of the fittest', 'Survival of the Fittest', 'tutor'),
  ('tainted pact', 'Tainted Pact', 'tutor'),
  ('vampiric tutor', 'Vampiric Tutor', 'tutor'),
  ('worldly tutor', 'Worldly Tutor', 'tutor'),
  -- Resource Advantage (11)
  ('bolas''s citadel', 'Bolas''s Citadel', 'resource'),
  ('field of the dead', 'Field of the Dead', 'resource'),
  ('griselbrand', 'Griselbrand', 'resource'),
  ('jeska''s will', 'Jeska''s Will', 'resource'),
  ('mana drain', 'Mana Drain', 'resource'),
  ('necropotence', 'Necropotence', 'resource'),
  ('rhystic study', 'Rhystic Study', 'resource'),
  ('seedborn muse', 'Seedborn Muse', 'resource'),
  ('smothering tithe', 'Smothering Tithe', 'resource'),
  ('sylvan primordial', 'Sylvan Primordial', 'resource'),
  ('the one ring', 'The One Ring', 'resource'),
  -- Permanent Fast Mana (12) - in Bracket 3 gar nicht, in Bracket 4 höchstens drei
  ('ancient tomb', 'Ancient Tomb', 'fast_mana'),
  ('chrome mox', 'Chrome Mox', 'fast_mana'),
  ('gaea''s cradle', 'Gaea''s Cradle', 'fast_mana'),
  ('gemstone caverns', 'Gemstone Caverns', 'fast_mana'),
  ('grim monolith', 'Grim Monolith', 'fast_mana'),
  ('lion''s eye diamond', 'Lion''s Eye Diamond', 'fast_mana'),
  ('mana vault', 'Mana Vault', 'fast_mana'),
  ('mishra''s workshop', 'Mishra''s Workshop', 'fast_mana'),
  ('mox amber', 'Mox Amber', 'fast_mana'),
  ('mox diamond', 'Mox Diamond', 'fast_mana'),
  ('mox opal', 'Mox Opal', 'fast_mana'),
  ('serra''s sanctum', 'Serra''s Sanctum', 'fast_mana'),
  -- Combo Pieces (4)
  ('ad nauseam', 'Ad Nauseam', 'combo'),
  ('displacer kitten', 'Displacer Kitten', 'combo'),
  ('thassa''s oracle', 'Thassa''s Oracle', 'combo'),
  ('underworld breach', 'Underworld Breach', 'combo');

-- --- 2. cEDH-Markierung ---------------------------------------------------------------------------

alter table public.decks add column if not exists is_cedh boolean not null default false;

-- --- 3. Alle Brackets zurück auf Automatik --------------------------------------------------------

update public.decks
set bracket = null, bracket_auto = null, bracket_auto_at = null, is_cedh = false
where bracket is not null or bracket_auto is not null or is_cedh;

-- --- 4. Automatik-Stufe nach den neuen Regeln ---------------------------------------------------
-- Gezählt wie in der App: ohne Maybeboard und Marken, Name = Vorderseite, klein, Apostrophe gerade.
-- Markierungen (MLD, Extrazüge) und Zwei-Karten-Combos aus dem Spellbook-Nachtlauf.
-- Grabsteine haben keine deck_cards mehr und bleiben deshalb von selbst ohne Stufe.

with karten as (
  select
    c.deck_id,
    lower(translate(btrim(split_part(c.card_name, ' // ', 1)), '’‘´`', '''''''''')) as k,
    sum(c.quantity) as q,
    bool_or(coalesce(c.is_commander, false)) as ist_commander
  from public.deck_cards c
  join public.decks d on d.id = c.deck_id
  where d.format = 'Commander'
    and not coalesce(c.is_maybeboard, false)
    and not coalesce(c.is_token, false)
  group by 1, 2
),
zahlen as (
  select
    k.deck_id,
    coalesce(sum(k.q) filter (where g.name_normalized is not null), 0) as game_changer,
    coalesce(sum(k.q) filter (where g.category = 'fast_mana'), 0) as fast_mana,
    coalesce(sum(k.q) filter (where f.extra_turn), 0) as extrazuege,
    coalesce(bool_or(f.mass_land_denial), false) as mld
  from karten k
  left join public.game_changers g on g.name_normalized = k.k
  left join public.spellbook_card_flags f on f.name_normalized = k.k
  group by k.deck_id
),
mit_combo as (
  select distinct a.deck_id
  from public.spellbook_two_card_combos sc
  join karten a on a.k = sc.card_a_normalized
  join karten b on b.deck_id = a.deck_id and b.k = sc.card_b_normalized
  where (not sc.a_must_be_commander or a.ist_commander)
    and (not sc.b_must_be_commander or b.ist_commander)
),
stufen as (
  select
    z.deck_id,
    greatest(
      2,
      case when z.mld then 5 else 2 end,
      case when z.game_changer > 6 then 5 when z.game_changer > 3 then 4
           when z.game_changer >= 1 then 3 else 2 end,
      case when z.fast_mana > 3 then 5 when z.fast_mana >= 1 then 4 else 2 end,
      case when z.extrazuege >= 2 then 4 else 2 end,
      case when m.deck_id is not null then 4 else 2 end
    ) as stufe
  from zahlen z
  left join mit_combo m on m.deck_id = z.deck_id
)
update public.decks d
set bracket_auto = s.stufe, bracket_auto_at = now()
from stufen s
where s.deck_id = d.id;

-- Prüfen: Verteilung der neuen Automatik-Stufen.
-- select bracket_auto, count(*) from public.decks where format = 'Commander' group by 1 order by 1;

-- Prüfen: muss 59 ergeben, davon 12 fast_mana.
-- select category, count(*) from public.game_changers group by category order by category;
