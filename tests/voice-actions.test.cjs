const {test}=require('node:test');
const assert=require('node:assert/strict');
const core=require('../lib/voice-draft.js');
const parse=text=>core.parse(text,{today:'2026-12-31'});
test('Fünf Alltagsfragen bleiben lokale Vorschläge mit expliziter Zeitwahl',()=>{
 const move=parse('Verschiebe den Golf auf morgen Nachmittag.');
 assert.equal(move.kind,'move_job');assert.equal(move.date,'2027-01-01');assert.equal(move.time,null);
 const worker=parse('Welche Arbeiten hat Pascal heute noch offen?');
 assert.equal(worker.kind,'worker_day');assert.equal(worker.person,'pascal');assert.equal(worker.day,'2026-12-31');
 assert.deepEqual(parse('Was fehlt uns für morgen?'),{kind:'tomorrow',day:'2027-01-01',query:'Was fehlt uns für morgen?'});
 assert.equal(parse('Zeig mir die Kunden, die seit einem Jahr nicht mehr hier waren.').kind,'inactive_year');
 assert.equal(parse('Erstelle eine Offerte für diesen Reifenbefund.').kind,'tire_offer');
});
test('Zürcher Datumsvorgabe bleibt über Sommerzeitwechsel am nächsten Kalendertag',()=>{
 for(const [today,next] of [['2027-03-27','2027-03-28'],['2027-10-30','2027-10-31']]){
  assert.equal(core.parse('Was fehlt uns für morgen?',{today}).day,next);
  assert.equal(core.parse('Verschiebe den Golf auf morgen Nachmittag.',{today}).date,next);
 }
});
test('Negierte oder widersprüchliche neue Befehle führen zu keiner Aktion',()=>{
 for(const text of ['Verschiebe den Golf nicht auf morgen Nachmittag.','Verschiebe den Golf auf morgen oder übermorgen Nachmittag.',
  'Vielleicht verschiebe den Golf auf morgen Nachmittag.','Erstelle keine Offerte für diesen Reifenbefund.',
  'Was fehlt uns nicht für morgen?','Zeig mir nicht die Kunden, die seit einem Jahr nicht mehr hier waren.',
  'Welche Arbeiten hat Pascal oder Ruben heute noch offen?']){
  assert.equal(parse(text).kind,'unknown',text);
 }
 for(const text of ['Verschiebe den Golf auf morgen Nachmittag.','Welche Arbeiten hat Pascal heute noch offen?','Was fehlt uns für morgen?']){
  assert.equal(core.parse(text).kind,'unknown');
  assert.equal(core.parse(text,{today:'2026-02-31'}).kind,'unknown');
 }
});
