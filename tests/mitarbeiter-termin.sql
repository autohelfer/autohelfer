-- Synthetische Fälle für die gemeinsame Verfügbarkeitsprüfung von Terminvorschlag und Buchung.
with dates as (
 select ((now() at time zone 'Europe/Zurich')::date + 8 - extract(isodow from now() at time zone 'Europe/Zurich')::int) as d
), testplan as (
 select d, jsonb_build_object('vorname','Test','nachname','Person') person, 
   jsonb_build_object('eintritt',d-100,'austritt',d-1) past,
   jsonb_build_object('eintritt',d+1,'austritt','') future,
   jsonb_build_object('eintritt',d,'austritt',d) active
 from dates
), cases as (
 select d, person||data profile, descr, expected from testplan 
 cross join lateral (values
   ('legacy_no_dates','{}'::jsonb,true),
   ('legacy_future',future,false),
   ('legacy_past',past,false),
   ('first_and_last_day',active,true),
   ('later_return', jsonb_build_object('anstellungen',jsonb_build_array(past,future)),false),
   ('first_day_back', jsonb_build_object('anstellungen',jsonb_build_array(past,active)),true),
   ('earlier_period',future||jsonb_build_object('anstellungen',jsonb_build_array(active,future)),true),
   ('inactive',jsonb_build_object('aktiv',false),false),
   ('holiday',jsonb_build_object('abwesenheiten',jsonb_build_array(jsonb_build_object('von',d,'bis',d))),false),
   ('no_history_yet',past||jsonb_build_object('anstellungen','[]'::jsonb),false)
 ) t(descr,data,expected)
), results as (
 select descr,expected,ah_approvals.available(jsonb_build_object('mitarbeiter',jsonb_build_array(profile),'auftraege','[]'::jsonb),'{"id":1}'::jsonb,'Test Person',2,jsonb_build_object('at',d::text||' 09:00','capacity',6)) as actual from cases
)
select count(*) as checked,count(*) filter(where actual is not distinct from expected) as passed, array_agg(descr) filter(where actual is distinct from expected) as failures from results;
