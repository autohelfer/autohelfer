const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');

const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
function section(from,to){
  const start=html.indexOf(from),stop=html.indexOf(to,start);
  assert.ok(start>=0&&stop>start,from);
  return html.slice(start,stop);
}
const today='2026-12-18',day='2026-12-21';
const env={isoDate:()=>today,db:{kunden:[{id:2,nachname:'Test'}],fahrzeuge:[{id:3,kundeId:2,kennzeichen:'BL123'}]}};
const source=[
  'calIsoDate','getSchweizFeiertage','wpWeekday','rlNextWorkday','rlArrival','kz','formatDateDE',
  'mechIstArbeitsauftrag','mechHatLaufendeSession','mechIstPausiert','ahKundenauftrag','ahQuestions',
  'ahQuestionPending','ahPendingQuestions','wpPositiveHours','wpJob','wpFleetReady','wpCar',
  'ahSyncStable','ahSyncEqual'
].map(name=>{
  const start=html.indexOf('function '+name+'(');
  assert.ok(start>=0,name);
  const line=html.slice(start,html.indexOf('\n',start)).trimEnd();
  return line.endsWith('}')?line:html.slice(start,html.indexOf('\n}',start)+2);
}).concat(section('const BSTATUS_OPTS','const BSTATUS_NEXT'),section('function bmPart(','const bmBoard=')).join('\n');
vm.runInNewContext(source,env);

const job={id:10,status:'geplant',datum:day,kundeId:2,fahrzeugId:3,beschreibung:'Service',
  ankunft:'08:00',abholung:'12:00',geplantH:2,mechanikerName:'Alex'};
const part={beschreibung:'Ölfilter',menge:1,lieferant:'Test AG'};
const fleet={fahrzeuge:[{id:4,kennzeichen:'BL456'}],ausgaben:[]};
const check=(a=job,tires=[],approvals=[],cars=fleet)=>env.bmCheck([a],day,today,cars,tires,approvals)[0].issues;

test('Nächster Arbeitstag überspringt Wochenende, Feiertage und Jahreswechsel',()=>{
  assert.equal(env.rlNextWorkday(today),day);
  assert.equal(env.rlNextWorkday('2026-12-24'),'2026-12-28');
  assert.equal(env.rlNextWorkday('2026-12-31'),'2027-01-04');
  assert.equal(env.rlNextWorkday('2027-03-25'),'2027-03-30');
});

test('Nur aktive Annahmen zählen, spätere Abholungen nie doppelt',()=>{
  const a={...job,material:[part]};
  const active=['offen','geplant','in_arbeit'].map((status,id)=>({...a,status,id:id+1}));
  const closed=['offerte','storniert','fertig','freigegeben','erledigt','fakturiert'].map((status,id)=>({...a,status,id:id+20}));
  closed.push({...a,geloescht:true});
  for(const row of closed)assert.equal(env.bmLines(row,today).length,0,row.status);
  const rows=env.bmCheck([...active,...closed,{...a,id:40,datum:today,abholDatum:day}],day,today,fleet,[],[]);
  assert.deepEqual(Array.from(rows,r=>r.job.id).sort(),[1,2,3]);
  assert.ok(rows.every(r=>r.issues.some(i=>i.kind==='parts')));
});

test('Drei Materialquellen behalten ihre Originalposition, auch nach Leerzeilen und bei gleichem Namen',()=>{
  const a={...job,material:[{beschreibung:'  '},part],mechMaterial:[{bezeichnung:'Ölfilter'}],
    positionen:[{typ:'arbeit',beschreibung:'Service'},{...part,typ:'material',bestellStatus:'eingetroffen'}]};
  const before=structuredClone(a),lines=env.bmLines(a,today);
  assert.equal(lines.length,3);
  assert.equal(new Set(lines.map(l=>l.key)).size,3);
  assert.deepEqual(Array.from(lines,l=>l.index).sort(),[0,1,1]);
  assert.ok(lines.every(l=>l.name===part.beschreibung));
  assert.ok(lines.some(l=>l.supplier===part.lieferant&&l.status==='eingetroffen'&&!l.risk));
  assert.deepEqual(a,before);
});

test('Bestellung ohne Lieferdatum, verspätet oder erst am Termin bleibt riskant',()=>{
  for(const [status,eta,risk] of [['offen','',true],['bestellt','',true],['bestellt','2026-12-17',true],
    ['bestellt',day,true],['bestellt','2026-12-22',true],['bestellt','2026-12-19',false],['eingetroffen',day,false]]){
    const a={...job,material:[{...part,bestellStatus:status,lieferDatum:eta}]};
    const [line]=env.bmLines(a,today);
    assert.equal(line.status,status);
    assert.equal(!!line.risk,risk,status+' '+eta);
    if(status==='bestellt'){
      const effective=env.bmPart(a,line.src,line.index);
      assert.equal(effective.bestellStatus,status);
      assert.equal(effective.lieferDatum||'',eta);
      assert.equal(line.eta,eta);
    }
    if(status==='eingetroffen')assert.ok(!check(a).some(i=>i.kind==='parts'));
  }
});

test('Kundenfreigaben betreffen nur den zugehörigen Auftrag, Rückfragen bleiben separat sichtbar',()=>{
  for(const state of ['open','declined','expired','changed'])
    assert.ok(check(job,[],[{job:job.id,state}]).some(i=>i.kind==='approval'),state);
  assert.equal(check(job,[],[{job:job.id,state:'approved'},{job:11,state:'open'}]).length,0);
  assert.ok(check({...job,werkstattFragen:[{id:'q1',status:'offen'}]}).length>0);
  assert.ok(check({...job,ankunft:'',geplantH:0}).some(i=>i.kind==='job'));
});

test('Mehrdeutige Radsätze und fremde Ersatzwagen gelten nicht als bereit',()=>{
  const a={...job,ersatzwagen:true};
  const booking={id:5,auftragId:a.id,kundeId:a.kundeId,fahrzeugId:4,von:day,bis:day};
  const tire={order:a,ready:true,action:false,grade:{state:'ok'}};
  assert.equal(check(a,[tire],[],{...fleet,ausgaben:[booking]}).length,0);
  const issues=check(a,[{...tire,reason:'Mehrere Radsätze',ready:false,action:true}],[],{...fleet,ausgaben:[{...booking,auftragId:11}]});
  assert.match(issues.find(i=>i.kind==='tires').text,/Zuordnung prüfen/);
  assert.ok(issues.some(i=>i.kind==='car'));
  assert.ok(check(job,[{...tire,action:true,grade:{state:'check'}}]).some(i=>i.kind==='tires'));
});

test('Beim Löschen identischer Zeilen bleibt der Wareneingang genau beim zugehörigen Teil',()=>{
  for(const src of ['material','mechMaterial','positionen']){
    const row={...part,typ:'material'};
    const a={...job,[src]:[{...row},{...row},{...row}]};
    env.bmSet(a,src,0,'bestellt','Erste',today);
    env.bmSet(a,src,1,'eingetroffen','Zweite',day);
    env.bmSet(a,src,2,'bestellt','Dritte',day);
    env.bmRemoveLine(a,1,src);
    assert.deepEqual(Array.from(env.bmLines(a,today),l=>[l.key,l.supplier,l.received]),
      [[src+':0','Erste',false],[src+':1','Dritte',false]]);
    assert.equal(env.bmPart(a,src,2),null);
    assert.equal(Object.keys(a.teileLogistik).length,2);
  }
});

test('Auftragsformular übernimmt beim Entfernen eines Duplikats nur die erhaltenen Originalindizes',()=>{
  const base={...job,material:[{...part},{...part}],positionen:[{typ:'arbeit',beschreibung:'Service'},{typ:'material',beschreibung:'Ring'}]};
  env.bmSet(base,'material',0,'eingetroffen','Erste',today);
  env.bmSet(base,'material',1,'bestellt','Zweite',day);
  env.bmSet(base,'positionen',1,'bestellt','Dritte',day);
  const before=structuredClone(base);
  const form={_amat:[{beschreibung:''},{...part,_bmIndex:1}],_apos:[{...base.positionen[1],_bmIndex:1}],
    ahSyncUsesCloud:()=>true,ahApproval:{pendingView:()=>[{job:job.id,state:'approved'}]}};
  vm.runInNewContext(source,form);
  const save=()=>{
    const fields={material:[{...part}],positionen:[{...base.positionen[1]}]};
    form.bmDraft(base,fields);
    return {...base,...fields};
  };
  const first=save();
  assert.deepEqual(Array.from(env.bmLines(first,today),l=>[l.key,l.supplier,l.status]),
    [['material:0','Zweite','bestellt'],['positionen:0','Dritte','bestellt']]);
  Object.assign(form._amat[1],{_bmChanged:true,_bmStatus:'eingetroffen'});
  const saved=save(),p=env.bmPart(saved,'material',0);
  assert.equal(p.bestellStatus,'eingetroffen');
  assert.equal(p.lieferant,'Zweite');
  assert.equal(p.lieferDatum,day);
  assert.ok(p.wareneingang);
  assert.deepEqual(saved.material,[part]);
  assert.deepEqual(structuredClone(base),before);
});

test('Geänderte Zuordnung oder Menge übernimmt keinen früheren Wareneingang',()=>{
  const a={...job,material:[{...part}]};
  env.bmSet(a,'material',0,'eingetroffen','Zulieferer',today);
  for(const patch of [{kundeId:99},{fahrzeugId:99},{material:[{...part,menge:2}]},{material:[{...part,artNr:'NEU'}]}]){
    const changed={...a,...patch};
    assert.equal(env.bmPart(changed,'material',0).bmReview,true);
    const [line]=env.bmLines(changed,today);
    assert.equal(line.risk,'Zuordnung prüfen');
    assert.equal(line.received,false);
    assert.ok(check(changed).some(i=>i.kind==='parts'&&i.urgent));
  }
});

test('Nur die ausdrückliche Bestellung aus der Reifenplanung erscheint als Teil',()=>{
  const text='Neue Reifen bestellen und Liefertermin prüfen';
  for(const notizen of [text,'Reifenplanung · Mitgebracht','Reifenplanung · Zuordnung prüfen'])
    assert.equal(env.bmLines({...job,notizen},today).length,0);
  const a={...job,notizen:'Kundenwunsch\nReifenplanung · Lose Reifen · '+text+' · Zusatzzeit 15 Min.'};
  const [line]=env.bmLines(a,today);
  assert.equal(line.key,'reifenplanung:0');
  assert.match(check(a).find(i=>i.kind==='parts').text,/Neue Reifen/);
  env.bmSet(a,line.src,line.index,'eingetroffen','Depot',today);
  assert.equal(check(a).length,0);
  assert.equal(env.bmPart({...a,notizen:a.notizen.replace('Lose Reifen','Kompletträder')},line.src,0).bmReview,true);
});

test('Ersatzwagen muss bis einschliesslich Abholung verfügbar sein, alte Rückgaben zählen nur solange offen',()=>{
  const a={...job,ersatzwagen:true,abholDatum:'2026-12-23'};
  const own={id:5,fahrzeugId:4,auftragId:a.id,kundeId:a.kundeId,von:day,bis:a.abholDatum};
  const other={...own,id:6,auftragId:99,kundeId:99};
  const warning=(...ausgaben)=>check(a,[],[],{...fleet,ausgaben}).find(i=>i.kind==='car')?.text;
  assert.equal(warning(own),undefined);
  assert.match(warning(own,other),/Doppelbelegung/);
  assert.ok(warning({...own,bis:day}));
  assert.ok(warning({...own,zurueck:true}));
  assert.ok(warning(own,{...other,von:a.abholDatum}));
  assert.equal(warning(own,{...other,von:'2026-12-24',bis:'2026-12-25'}),undefined);
  const late={...other,von:'2026-12-14',bis:'2026-12-17'};
  assert.ok(warning(own,late));
  assert.equal(warning(own,{...late,zurueck:true}),undefined);
});

test('Morgencheck nennt jede Lücke einzeln und verlinkt das richtige Feld',()=>{
  const fields=a=>Array.from(check({...job,...a}),i=>i.field);
  assert.deepEqual(fields({}),[]);
  assert.deepEqual(fields({ankunft:'25:70'}),['a-ankunft']);
  assert.deepEqual(fields({geplantH:0}),['a-geplant']);
  assert.deepEqual(fields({mechanikerName:'  '}),['a-mechaniker']);
  assert.deepEqual(fields({ankunft:'',geplantH:'',mechanikerName:''}),['a-ankunft','a-geplant','a-mechaniker']);
  assert.deepEqual(fields({auftragstyp:'intern',mechanikerName:''}),['a-intern-mech']);
  assert.deepEqual(fields({auftragstyp:'intern',mechanikerName:'',internMech:'Team Eins'}),[]);
  assert.deepEqual(fields({wartekunde:true,abholung:''}),[]);
});
