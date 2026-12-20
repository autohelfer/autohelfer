const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
function section(start,end){
  const a=html.indexOf(start),b=html.indexOf(end,a);
  assert.ok(a>0&&b>a,start);
  return html.slice(a,b);
}
const {build,productivity}=vm.runInNewContext([
  "const ahSyncNow=()=>Date.parse('2026-12-31T23:00:00Z');",
  section('function getSchweizFeiertage(','// ============================================================'),
  section('function maAnstellungen(','function maZeitenPruefen('),
  section('function wpPositiveHours(','function wpCapacity('),
  section('// DNA-CAPACITY-START','// DNA-CAPACITY-END'),
  'dnaCapacity'
].join('\n'));
const monday='2026-12-14',tuesday='2026-12-15',wednesday='2026-12-16';
const profile={id:1,vorname:'Alex',nachname:'Test'};
const plan={tage:{1:8,2:8,3:8,4:8,5:8,6:0},produktivitaet:75};
const job={datum:monday,kundeId:1,status:'fakturiert',geplantH:'3,5'};
const stamp=(start,stop,extra={})=>({mechanikerId:'1',mechanikerName:'Alex Test',garageId:'g',
  start:monday+'T'+start+':00.000342+00:00',stop:stop&&monday+'T'+stop+':00.000342+00:00',...extra});
function fixture(jobs,opts={}){
  return {admin:true,garage:'g',db:{auftraege:jobs},capacityReady:true,plans:{'Alex Test':plan},staff:[profile],
    from:monday,to:monday,today:'2026-12-31',...opts};
}

test('Planstunden pro Annahmetag, Kalenderkapazität nach Teilabsenz, Ferien und Wiedereintritt',()=>{
  const staff=[{...profile,abwesenheiten:[{von:monday,bis:monday,stunden:2},{von:tuesday,bis:tuesday}]}];
  const input=fixture([{...job,abholDatum:tuesday},{...job,datum:tuesday,geplantH:1,auftragstyp:'intern'},
    {...job,datum:'2026-12-13',abholDatum:monday},{...job,datum:wednesday}],{staff,to:tuesday});
  const before=structuredClone(input),a=build(input);
  assert.equal(a.booked,4.5);
  assert.equal(a.capacity,4.5);
  assert.equal(a.shift,6);
  assert.equal(a.utilization,100);
  assert.deepEqual(input,before);
  const back={...profile,anstellungen:[{austritt:monday},{eintritt:wednesday}]};
  const b=build({...input,staff:[back],to:wednesday});
  assert.equal(b.capacity,12);
  assert.equal(b.shift,16);
  assert.equal(b.booked,8);
  assert.equal(b.utilization,66.7);
  const holiday=build(fixture([],{from:'2026-12-25',to:'2026-12-27'}));
  assert.equal(holiday.capacity,0);
  assert.equal(holiday.utilization,null);
});

test('Keine Standardkapazität, fehlende Zeiten sichtbar und Überbuchungen bleiben über 100 %',()=>{
  for(const change of [{capacityReady:false},{staff:[]},{staff:[profile,{...profile,id:2}]},{plans:{}},
    {plans:{'Alex Test':{tage:{1:8}}}},{staff:[{...profile,abwesenheiten:[{von:monday}]}]}]){
    const d=build(fixture([job],change));
    assert.equal(d.capacity,null);
    assert.equal(d.utilization,null);
    assert.equal(d.booked,3.5);
    assert.match(d.note,/Arbeitspläne|Mitarbeitende/);
  }
  const d=build(fixture([{...job,geplantH:null},{...job,geplantH:9}]));
  assert.equal(d.missing,1);
  assert.equal(d.utilization,150);
  assert.match(d.note,/ohne Planzeit/);
  assert.equal(d.customer,null);
  assert.equal(d.stamped,null);
  assert.equal(d.productivity,null);
});

test('Kundenstunden pro Person entdoppelt, Übergabe, interne Arbeit und Ist-Anwesenheit',()=>{
  const a={...job,mechanikerName:'Andere Person',zeiterfassung:[
    stamp('07:00','09:00'),stamp('08:00','10:00',{mechanikerId:null}),
    stamp('08:00','10:00',{mechanikerId:2,mechanikerName:'Kim Test'})]};
  const b={...job,typ:'intern',kundeId:null,zeiterfassung:[stamp('10:00','11:00',{mechanikerId:1})]};
  const input=fixture([a,b],{presence:8}),before=structuredClone(input);
  const d=build(input);
  assert.equal(d.stamped,6);
  assert.equal(d.customer,5);
  assert.equal(d.share,83.3);
  assert.equal(d.productivity,62.5);
  assert.equal(productivity(d,'12,5'),40);
  assert.equal(productivity(d,'5'),null);
  for(const bad of ['',null,'0x10','1e1','10 h','-8','10,5.7'])assert.equal(productivity(d,bad),null);
  assert.equal(productivity(d,49),null);
  assert.equal(build({...input,presence:null}).productivity,null);
  assert.equal(build(fixture([b],{presence:8})).productivity,0);
  assert.deepEqual(input,before);
  assert.doesNotMatch(JSON.stringify(d),/Alex|Kim|Person/);
});

test('Laufende, lückenhafte oder uneindeutige Zeiten ergeben keine Produktivitätsquote',()=>{
  for(const s of [stamp('12:00',null),stamp('19:00','18:00'),stamp('11:00','12:00',{stop:'?'}),
    stamp('11:00','12:00',{mechanikerName:'',mechanikerId:null})]){
    const d=build(fixture([{...job,zeiterfassung:[stamp('07:00','09:00'),s]}],{presence:8}));
    assert.equal(d.stamped,2);
    assert.equal(d.productivity,null);
    assert.equal(d.share,null);
    assert.ok(d.note);
  }
  const a={...job,zeiterfassung:[stamp('07:00','09:00')]};
  const conflict=build(fixture([a,{...job,auftragstyp:'intern',zeiterfassung:[stamp('08:00','10:00')]}],{presence:8}));
  assert.equal(conflict.stamped,3);
  assert.equal(conflict.customer,null);
  assert.equal(conflict.productivity,null);
  assert.match(conflict.note,/überschneiden/);
});

test('Zürcher Tagesgrenzen bei Sommer- und Winterzeit, unabhängig von Gerät und Auftragsdatum',()=>{
  for(const [date,start,stop,hours] of [
    ['2026-03-29','2026-03-28T22:00:00Z','2026-03-30T00:00:00Z',23],
    ['2026-10-25','2026-10-24T21:00:00Z','2026-10-26T00:00:00Z',25]]){
    const d=build(fixture([{...job,zeiterfassung:[{start,stop,mechanikerId:'1'}]}],{from:date,to:date,presence:hours}));
    assert.equal(d.customer,hours);
    assert.equal(d.productivity,100);
    assert.equal(d.booked,0);
  }
});

test('Keine fremden, gelöschten oder stornierten Daten. Admin und gültige Perioden sind Pflicht',()=>{
  const input=fixture([{...job,zeiterfassung:[stamp('07:00','08:00'),stamp('08:00','09:00',{garage_id:'foreign'})]},
    ...[{status:'offerte'},{status:'storniert'},{geloescht:true},{garageId:'other'},{garage_id:'other'}]
      .map(x=>({...job,...x,zeiterfassung:[stamp('10:00','15:00')]}))],
    {staff:[profile,{vorname:'Extern',garage_id:'other'}]});
  const d=build(input);
  assert.equal(d.stamped,1);
  assert.equal(d.booked,3.5);
  assert.equal(d.capacity,6);
  for(const extra of [{admin:false},{admin:'false'},{garage:''},{from:'2026-02-29'},{from:tuesday},{today:'2026-01-01'},
    {from:'2024-01-01'},{db:{...input.db,garageId:'foreign'}}])assert.equal(build({...input,...extra}),null);
});
