alter table ah_billing.callbacks
  drop constraint callbacks_topic_check,
  drop constraint callbacks_phone_check,
  add constraint callbacks_topic_check check (topic in ('Notiz','Termin','Offerte','Auftrag','Rechnung','Panne','Rückruf')),
  add constraint callbacks_phone_check check ((phone = '' and topic <> 'Rückruf') or phone ~ '^[+][1-9][0-9]{6,14}$');
