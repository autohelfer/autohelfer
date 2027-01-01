const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync(__dirname+'/../index.html','utf8');
const ctx={AH_SYNC:{garage:'hier'},db:{auftraege:[]}};
function read(name){
  const start=html.indexOf('function '+name+'('),end=html.indexOf('\n}',start);
  assert.ok(start>=0&&end>start,name);
  return html.slice(start,end+2);
}
const names='liftNumber liftTimes liftConflict equipmentWarning wpEinsaetze wpArbeit wpEinsatzFehler wpPositiveHours maDatumGueltig rlArrival timeToMin formatDateDE mechIstArbeitsauftrag tmConflict tmWindow tmMounting';
const delay=html.slice(html.indexOf('// L6-DELAY-START'),html.indexOf('// L6-DELAY-END'));
vm.runInNewContext(delay+'\n'+names.split(' ').map(read).join('\n'),ctx);
const day='2027-01-11',next='2027-01-12',last='2027-01-13';
const a=Object.freeze({id:1,datum:day,status:'geplant',ankunft:'08:00',abholung:'17:00',geplantH:1,
  hebebuehne:1,mechanikerName:'Alex',beschreibung:'Bremsen prüfen'});
const b=Object.freeze({...a,id:2,mechanikerName:'Sam',ankunft:'08:30'});
const conflict=(edit={},existing={})=>ctx.liftConflict({...b,...edit},[{...a,...existing}]);
test('Beide Richtungen, halboffene Zeitgrenzen, keine Belegung bis Abholung',()=>{
  for(const [ankunft,geplantH,hit] of [['07:00',1,false],['07:30',.75,true],['08:00',.25,true],['08:59',1,true],['09:00',1,false],['10:00',2,false]]){
    const change={ankunft,geplantH};
    assert.equal(!!conflict(change),hit);
    assert.equal(!!ctx.liftConflict(a,[{...b,...change}]),hit);
  }
  assert.equal(conflict({hebebuehne:'01'}),'Bühne 1 belegt · 11.01.2027 · 08:00–09:00 Uhr');
  assert.equal(conflict({status:'in_arbeit',typ:'intern'}),conflict());
  assert.equal(conflict({},{zeitPause:{start:'2027-01-11T08:02Z'}}),conflict());
});
test('Eindeutige Nummer, Auftrag und Garage, keine automatische Zuteilung aus Freitext',()=>{
  for(const edit of [{id:'1'},{hebebuehne:2},{hebebuehne:null},{hebebuehne:'',beschreibung:'Bühne 1'},{datum:next}]){
    assert.equal(conflict(edit),'');
  }
  assert.equal(conflict({},{garageId:'andere'}),'');
  for(const value of ['0','1.5','+3','2e3','9999','<b>']){
    assert.match(conflict({hebebuehne:value}),/Nummer/);
  }
  for(const edit of [{geloescht:true},{abgeholtAm:day},...['offerte','storniert','fertig','freigegeben','erledigt','fakturiert'].map(status=>({status}))]){
    assert.equal(conflict(edit),'');
    assert.equal(conflict({},edit),'');
  }
});
test('Offene Dauer und Beginn müssen geklärt werden, Mittag verlängert die Belegung',()=>{
  for(const bad of [{ankunft:''},{geplantH:0},{ankunft:'08:61'},{geplantH:null}]){
    assert.match(conflict(bad),/Beginn und Dauer/);
    assert.match(conflict({},bad),/unklar/);
  }
  const lunch={ankunft:'11:30',geplantH:1};
  assert.match(conflict({ankunft:'13:00'},lunch),/11:30–13:30/);
  assert.equal(conflict({ankunft:'13:30'},lunch),'');
  assert.equal(conflict({ankunft:'13:00'},{...lunch,geplantH:.5}),'');
});
test('Einsätze an beiden Seiten prüfen, ohne Stunden über Nacht oder einen freien Tag zu verteilen',()=>{
  const plan={abholDatum:last,geplantH:2,einsatzplan:[{tag:day,beginn:'10:00',minuten:60},{tag:last,beginn:'14:00',minuten:60}]};
  assert.equal(conflict({},plan),'');
  assert.equal(conflict({datum:next,ankunft:'10:00'},plan),'');
  assert.match(conflict({datum:last,ankunft:'14:30'},plan),/13.01.2027 · 14:00–15:00/);
  assert.match(conflict(plan,{datum:last,ankunft:'14:30'}),/14:30–15:30/);
  assert.equal(conflict({datum:last,ankunft:'15:00'},plan),'');
  assert.equal(conflict({datum:next},{...plan,einsatzplan:null}),'');
  assert.equal(ctx.liftConflict(ctx.wpArbeit({...a,...plan},last),[b]),'');
});
test('Reifenmontiermaschine und Hebebühne werden unabhängig geprüft',()=>{
  const tyre={beschreibung:'Reifenwechsel'};
  const both=ctx.equipmentWarning({...b,...tyre},[{...a,...tyre}]);
  assert.match(both,/Bühne 1 belegt/);
  assert.match(both,/Reifenmontiermaschine/);
  assert.doesNotMatch(both,/Alex|Sam/);
  assert.doesNotMatch(ctx.equipmentWarning({...b,...tyre,hebebuehne:2},[{...a,...tyre}]),/Bühne/);
});
