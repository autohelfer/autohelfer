'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {classify,day,stats,message}=require('../lib/quote-followup-core.js');

const item=Object.freeze({
  job:7,customer:42,vehicle:13,state:'open',sentAt:'2027-01-04T08:00:00.123456+00:00',
  channel:'mail',amount:78000,contacts:0,lastAt:null,decision:'',stale:false
});
const job=Object.freeze({id:7,kundeId:42,fahrzeugId:13,status:'offerte'});
const contacted={contacts:1,lastAt:'2027-01-07T09:15:00+01:00'};
const decisionAt='2027-01-08T12:45:00Z';
function result(changes={},today='2027-01-07',a=job) {
  return classify({...item,...changes},a,today);
}

test('Zürcher Kalendertag ist unabhängig von Browserzone, Sommerzeit und Monatsgrenze',()=>{
  assert.equal(day('2026-03-31T22:30:00Z'),'2026-04-01');
  assert.equal(day('2026-10-25T22:30:00Z'),'2026-10-25');
  assert.equal(day('2027-01-01T00:30:00.123456+02:00'),'2026-12-31');
  assert.equal(day('2028-02-29'),'2028-02-29');
  for(const invalid of [null,'','2027-02-29','2026-01-01T12:00:00','2027-01-01T25:00:00Z'])
    assert.equal(day(invalid),'');
});

test('Erste Nachfrage nach drei offenen Arbeitstagen, heute und überfällig',()=>{
  const early=result({},'2027-01-06');
  assert.equal(early.group,'later');
  assert.equal(early.contactable,false);
  for (const today of ['2027-01-07','2027-01-11']) {
    const row=result({},today);
    assert.equal(row.group,'now');
    assert.equal(row.due,'2027-01-07');
    assert.equal(row.stage,'first');
    assert.equal(row.contactable,true);
  }
  const closed=d=>['2027-01-08','2027-01-11'].includes(d);
  const after=classify({...item,sentAt:'2027-01-05T09:00:00Z'},job,'2027-01-06',{},closed);
  assert.equal(after.due,'2027-01-12');
  assert.equal(classify(item,job,'2027-01-06',{first:1}).due,'2027-01-05');
  assert.equal(classify(item,job,'2027-01-06',{},()=>true).group,'review');
});

test('Die zweite Frist beginnt erst nach bestätigtem Kontakt und zählt Kalendertage',()=>{
  assert.equal(result({},'2027-01-21').stage,'first');
  const later=result(contacted,'2027-01-13');
  assert.equal(later.stage,'second');
  assert.equal(later.due,'2027-01-14');
  assert.equal(later.group,'later');
  assert.equal(result(contacted,'2027-01-14').contactable,true);
  const shifted=classify({...item,...contacted},job,'2027-01-14',{second:2},d=>d==='2027-01-11');
  assert.equal(shifted.due,'2027-01-12');
});

test('Keine dritte Nachfrage und kein automatischer Abschluss, auch bei verspätetem Erstkontakt',()=>{
  for (const data of [{},{...contacted,contacts:2},{...contacted,lastAt:'2027-02-02T08:14:00Z'}]) {
    const row=result(data,'2027-02-03');
    assert.equal(row.stage,'final');
    assert.equal(row.due,'2027-02-03');
    assert.equal(row.group,'now');
    assert.equal(row.contactable,false);
  }
  assert.equal(result({...contacted,contacts:2},'2027-01-19').group,'later');
  const shifted=classify(item,job,'2027-01-30',{close:26});
  assert.equal(shifted.due,'2027-02-01');
  assert.equal(shifted.group,'later');
  assert.equal(shifted.stage,'final');
});

test('Rückruf hat Vorrang vor Abschluss, einschliesslich Uhrzeit und Betriebsschliessung',()=>{
  const callback={...item,...contacted,contacts:2,due:'2027-02-06',time:'14:15'};
  const row=classify(callback,job,'2027-02-08',{},d=>d==='2027-02-08');
  assert.equal(row.stage,'callback');
  assert.equal(row.due,'2027-02-09');
  assert.equal(row.time,'14:15');
  assert.equal(row.group,'later');
  assert.equal(row.contactable,false);
  assert.equal(result(callback,'2027-02-09').contactable,true);
  assert.equal(result({...callback,decision:'declined'},'2027-02-09').group,'lost');
});

test('Unsichere Daten, Teilfreigaben und widersprüchliche Entscheide sperren die Nachfrage',()=>{
  for (const data of [
    {stale:true},{decision:'changed'},{decision:'partial',approvalState:'approved',acceptedAmount:34000},
    {decision:'unbekannt'},{decision:'declined',state:'won'},{approvalState:'approved'},{state:'lost',decision:'approved'},
    {amount:0},{amount:-1},{amount:2.3},{decision:'approved',acceptedAmount:item.amount+1},
    {sentAt:'2027-01-08T10:00:00Z'},{sentAt:'ohne Datum'},{contacts:1},{lastAt:contacted.lastAt},
    {contacts:1,lastAt:'2027-01-04T07:55:00Z'},{contacts:1,lastAt:'2027-02-01T09:15:00Z'},
    {due:'2027-02-30'},{due:'2027-01-05',time:'31:05'},{time:'15:50'},{customer:41},{vehicle:11},{job:6}
  ]) {
    const row=result(data);
    assert.equal(row.group,'review',JSON.stringify(data));
    assert.equal(row.contactable,false);
    assert.ok(row.reason);
  }
  assert.equal(classify(item,job,'2027-01-07',{first:7,close:5}).group,'review');
  assert.equal(result({},'2027-01-07',{...job,status:'unbekannt'}).group,'review');
  assert.equal(result({decision:'declined'},'2027-01-07',{...job,status:'offen'}).group,'review');
});

test('Digitale, manuelle und umgewandelte Offerten verlassen die Kontaktliste',()=>{
  const digital=result({decision:'approved',decisionAt,acceptedAmount:76000},'2027-01-09');
  assert.equal(digital.group,'won');
  assert.equal(digital.wonAt,decisionAt);
  assert.equal(digital.acceptedAmount,76000);
  assert.equal(result({state:'won',closedAt:decisionAt},'2027-01-09').group,'won');
  assert.equal(result({decision:'declined'}).group,'lost');
  assert.equal(result({state:'lost'}).group,'lost');
  for (const status of ['offen','geplant','erledigt','fakturiert']) {
    const row=result({decision:'approved'},'2027-01-09',{...job,status,updatedAt:decisionAt});
    assert.equal(row.group,'won');
    assert.equal(row.wonAt,null);
    assert.equal(row.contactable,false);
  }
  for (const a of [null,{...job,typ:'intern'},{...job,geloescht:true},{...job,status:'storniert'}])
    assert.equal(result({},'2027-01-09',a).group,'closed');
});

test('Versandmonat begrenzt Volumen und Quote, nur belegte Reihenfolge zählt nach Nachfrage',()=>{
  function row(id,changes={},jobFields={}) {
    const q={...item,job:id,...changes},a={...job,id,...jobFields};
    return {item:q,a,...classify(q,a,'2027-03-01')};
  }
  const rows=[
    row(1,{...contacted,decision:'approved',decisionAt,acceptedAmount:76000}),
    row(2,{...contacted,state:'won',closedAt:'2027-02-01T08:00:00Z'}),
    row(3,{...contacted},{status:'offen',updatedAt:decisionAt}),
    row(4,{decision:'approved',decisionAt}),
    row(5,{...contacted,decision:'approved',decisionAt:contacted.lastAt}),
    row(6,{state:'lost',reason:'price'}),row(7,{decision:'declined'}),
    row(8,{decision:'partial',acceptedAmount:15000}),row(9,{stale:true}),
    row(10,{sentAt:'2026-12-31T23:15:00Z'}),
    row(11,{sentAt:'2027-01-31T23:15:00Z'}),
    row(12,{},{typ:'intern'}),row(13,{vehicle:99}),row(14),row(14)
  ];
  assert.deepEqual(stats(rows,'2027-01'),{
    count:10,volume:780000,won:5,rate:50,open:78000,recovered:154000,lost:2,
    reasons:{price:1,unknown:1},review:2,closed:1,excluded:4
  });
  assert.equal(stats(rows,'2027-02').count,1);
  assert.equal(stats([],'2027-01').rate,0);
});

const draft=Object.freeze({
  customer:{anrede:'Herr',vorname:'Jan',nachname:'Beispiel',notiz:'KUNDENINTERN'},
  vehicle:{marke:'Test',modell:'Combi',kennzeichen:'KENNZEICHEN'},
  job:{reifenOfferte:true,beschreibung:'ARBEITSINTERN',material:[{preis:9987}]},
  garage:{name:'Beispielgarage'},slot:{day:'2027-01-11',start:'09:15',need:45,minutes:90,staff:'INTERNER NAME'}
});
test('Persönliche Entwürfe beschränken sich auf öffentliche Angaben und einen unverbindlichen Termin',()=>{
  const formal=message(draft);
  assert.match(formal,/^Guten Tag Herr Beispiel/);
  assert.match(formal,/Haben Sie noch Fragen/);
  assert.match(formal,/Reifenofferte.*Test Combi/);
  assert.match(formal,/Montag.*11\. Januar.*09\.15 Uhr.*Würde Ihnen das passen\?/);
  assert.match(formal,/Freundliche Grüsse\nBeispielgarage$/);
  assert.doesNotMatch(formal,/INTERN|KENNZEICHEN|9987|reserviert|gebucht|bestätigt/);
  const du=message({...draft,profile:{tone:'du'},slot:null});
  assert.match(du,/^Hallo Jan\n\nHast Du/);
  assert.doesNotMatch(du,/Werkstatttermin|Herr |09\.15/);
  assert.doesNotMatch(message({...draft,slot:{...draft.slot,minutes:30}}),/Werkstatttermin/);
  assert.match(message({...draft,customer:{...draft.customer,firma:'Test AG'},profile:{tone:'du'}}),/^Guten Tag\n\nHaben Sie/);
});
test('Italienisch und Französisch folgen der Anrede, zweite Nachfrage hat einen eigenen Wortlaut',()=>{
  const text=(messageLang,tone,stage)=>message({...draft,profile:{messageLang,tone},stage});
  assert.match(text('fr','du'),/^Salut Jan\n\nAs-tu.*devis.*pneus/);
  assert.match(text('fr','sie','second'),/Souhaitez-vous donner suite/);
  assert.match(text('it','du','second'),/^Ciao Jan\n\nTi interessa ancora il nostro preventivo/);
  assert.match(text('it','sie'),/Ha ancora domande.*pneumatici/);
  for(const lang of ['de','it','fr']) for(const tone of ['du','sie'])
    assert.notEqual(text(lang,tone,'first'),text(lang,tone,'second'));
});
