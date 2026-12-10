-- Habit Builder · meldingen per habit: je eigen melding, op je eigen moment (docs/MELDINGEN-PER-HABIT.md)
-- Uitvoeren: Supabase dashboard → SQL Editor → New query → plakken → Run. Idempotent: opnieuw draaien kan.
-- Uitrollen: eerst deze migratie, daarna de nieuwe Edge Function (send-reminders) en pas daarna de app (zie docs/WERKWIJZE.md, "Wijzigingen aan de database").
--
-- Een habit kan meldingen hebben (tijd, hoeveel dagen vóór de taak, eigen tekst). Die staan in het habit-record zelf en synchroniseren zoals de rest.
-- Voor het versturen heeft de server ze per apparaat nodig, met de dag waarop ze komen: de app rekent uit wat er de komende dagen aan de beurt is
-- (welke taak staat op welke dag, wat is al af, wat is overgeslagen) en schrijft dat in `habit_reminders`:
--   { "days": { "2026-10-13": [ { "k": "<habit-id>.0", "t": "18:00", "n": "Koken", "x": "Moet je nog vlees uit de vriezer halen?" } ] } }
--   k = vaste sleutel van de melding, t = tijdstip, n = naam van de habit (de titel), x = jouw tekst (weggelaten = standaardtekst)
-- Er is geen aparte aan/uit-kolom: meldingen aanzetten is overal meldingen aanzetten, dus een rij met een lijst is genoeg.
--
-- Alleen uitbreiden: de huidige app schrijft deze kolom niet, dus een oudere appversie blijft werken (er gebeurt dan niets extra's).

alter table public.push_subscriptions add column if not exists habit_reminders jsonb not null default '{}'::jsonb;

alter table public.push_subscriptions drop constraint if exists push_habit_reminders_object;
alter table public.push_subscriptions add  constraint push_habit_reminders_object check (jsonb_typeof(habit_reminders) = 'object');

-- de lijst voor een paar dagen met namen en teksten is groter dan de samenvatting (4000 bytes); de app kapt zelf af op 15000
alter table public.push_subscriptions drop constraint if exists push_habit_reminders_size;
alter table public.push_subscriptions add  constraint push_habit_reminders_size check (octet_length(habit_reminders::text) <= 16000);

-- Per melding en dag één claim: wie hem als eerste invoegt mag hem versturen, een tweede gelijktijdige run krijgt een conflict en stuurt niets dubbel.
-- Alleen de Edge Function (service key) gebruikt deze tabel; voor gebruikers is ze dicht. Rijen verdwijnen met het apparaat, en de functie ruimt oude claims op.
create table if not exists public.habit_reminder_claims (
  subscription_id uuid        not null references public.push_subscriptions (id) on delete cascade,
  claim           text        not null,
  created_at      timestamptz not null default now(),
  primary key (subscription_id, claim),
  constraint habit_claim_length check (char_length(claim) between 1 and 200)
);

alter table public.habit_reminder_claims enable row level security;
alter table public.habit_reminder_claims force row level security;
revoke all on public.habit_reminder_claims from anon, authenticated, public;

-- RLS, de trigger (updated_at, hoogstens 10 apparaten) en de rechten uit 0002 gelden voor alle kolommen van push_subscriptions en blijven ongewijzigd.
