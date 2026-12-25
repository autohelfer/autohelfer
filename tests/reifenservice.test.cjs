const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');

const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
function section(from,to){
  const start=html.indexOf('function '+from+'('),end=html.indexOf('function '+to+'(',start);
  assert.ok(start>=0&&end>start,from);
  return html.slice(start,end);
}
const day='2026-12-18';
const env={isoDate:()=>day};
vm.runInNewContext([
  section('rlProfilwert','stRlTip'),
  section('calIsoDate','calGetKW'),
  section('getSchweizFeiertage','loadMechKap'),
  section('wpWeekday','wpPersonHours'),
  section('timeToMin','calAuftragsStand'),
  section('rlTodayMatches','renderReifenlager')
].join('\n'),env);

const row={id:1,kundeId:10,fahrzeugId:20,status:'eingelagert',saison:'winter',umfang:'komplett',
  regal:'A-11',einlagerungsNr:'1001',ptVL:5,ptVR:5,ptHL:5,ptHR:5,datumEin:'2026-10-20',pruefDatum:'2026-10-20',zustand:'ok'};
const order={id:101,kundeId:10,fahrzeugId:20,datum:day,status:'geplant',beschreibung:'Radwechsel',ankunft:'08:15'};
const cars=[20,21,22,23].map(id=>({id,kundeId:10}));
const customers=[{id:10},{id:11}];
const plan=(rows=[row],orders=[order],date=day,vehicles=cars)=>env.rlWorkPlan(rows,orders,vehicles,customers,date);
function mark(r=row,a=order){
  const key=plan([r],[a],a.datum).items[0].key;
  assert.ok(typeof key==='string'&&key.length>0);
  return {...r,bereitstellung:key};
}
function counts({counts},all,ready,action){
  assert.equal(counts.all,all);
  assert.equal(counts.ready,ready);
  assert.equal(counts.open,all-ready);
  assert.equal(counts.action,action);
}

test('Nächster Arbeitstag folgt dem CRM-Kalender über Wochenende, Feiertage und Jahreswechsel',()=>{
  for(const [from,to] of [
    ['2026-12-17','2026-12-18'],['2026-12-18','2026-12-21'],['2026-12-19','2026-12-21'],
    ['2026-12-24','2026-12-28'],['2026-12-31','2027-01-04'],['2027-03-25','2027-03-30']
  ])assert.equal(env.rlNextWorkday(from),to,from);
});

test('Ein Auftrag mit mehreren möglichen Sätzen erscheint genau einmal und verlangt eine Prüfung',()=>{
  const summer={...row,id:2,saison:'sommer',regal:'B-12',einlagerungsNr:'1002'};
  const result=plan([mark(),summer]);
  counts(result,1,0,1);
  assert.equal(result.items.length,1);
  assert.equal(result.items[0].sets.length,2);
  assert.ok(result.items[0].reason);
  const certain=plan([row,summer],[{...order,beschreibung:'Winterräder montieren'}]);
  counts(certain,1,0,0);
  assert.equal(certain.items[0].sets.length,1);
  assert.equal(certain.items[0].sets[0].id,row.id);
});

test('Ein physischer Satz für zwei Termine ergibt zwei Prüffälle und keine bestätigte Bereitstellung',()=>{
  const result=plan([mark()],[order,{...order,id:102,ankunft:'15:00'}]);
  counts(result,2,0,2);
  assert.ok(result.items.every(item=>item.reason&&!item.ready));
});

test('Gasttermine und fehlende Einlagerungen bleiben sichtbar, ohne einen Satz vorzuschlagen',()=>{
  const guest={...order,id:102,kundeId:null,fahrzeugId:null,schnellinfo:'Radwechsel BL 1234'};
  const result=plan([{...row,status:'ausgegeben'}],[order,guest]);
  counts(result,2,0,2);
  assert.ok(result.items.every(item=>item.reason&&item.sets.length===0));
});

test('Arbeitsliste sortiert nach Ankunft, Termine ohne Uhrzeit zuletzt. Die Ausgangsdaten bleiben unverändert',()=>{
  const rows=[row,...[2,3,4].map(id=>({...row,id,fahrzeugId:19+id,regal:'B-'+id,einlagerungsNr:String(1000+id)}))];
  const orders=['15:00','','07:30','10:15'].map((ankunft,i)=>({...order,id:101+i,fahrzeugId:20+i,ankunft}));
  const before=JSON.stringify([rows,orders]);
  const result=plan(rows,orders);
  counts(result,4,0,0);
  assert.deepEqual(Array.from(result.items,item=>item.order.id),[103,104,101,102]);
  assert.equal(JSON.stringify([rows,orders]),before);
});

test('Nur aktive Radwechsel am gewählten Tag erscheinen, auch wenn die Räder bereits vorbereitet sind',()=>{
  const next=env.rlNextWorkday(day);
  const future={...order,id:102,datum:next};
  const excluded=[{status:'offerte'},{status:'storniert'},{status:'fertig'},{status:'erledigt'},{status:'fakturiert'},
    {geloescht:true},{auftragstyp:'intern'},{beschreibung:'Service'},{beschreibung:'Räder nur einlagern',reifenhotel:true}];
  const orders=[order,future,...excluded.map((change,i)=>({...order,id:110+i,...change}))];
  const rows=[mark(row,future)];
  // Derselbe physische Satz ist für den nächsten Arbeitstag bereits reserviert.
  const collision=plan(rows,orders);
  counts(collision,1,0,1);
  assert.match(collision.items[0].reason,/anderen Termin/);
  assert.equal(collision.items[0].key,'');
  counts(plan(rows,orders,next),1,1,0);
  counts(plan(rows,orders,'2026-12-22'),0,0,0);
});

test('Eine Bereitstellung gilt nur für denselben Auftrag, Tag, Kunden, Wagen, Satz und Lagerplatz',()=>{
  const marked=mark();
  counts(plan([marked]),1,1,0);
  for(const change of [{id:2},{regal:'B-16'},{einlagerungsNr:'3001'},{saison:'allwetter'}]){
    const result=plan([{...marked,...change}]);
    assert.equal(result.counts.ready,0,JSON.stringify(change));
  }
  for(const change of [{id:102},{datum:'2026-12-21'},{kundeId:11},{fahrzeugId:21}]){
    const a={...order,...change};
    const r={...marked,kundeId:a.kundeId,fahrzeugId:a.fahrzeugId};
    const result=plan([r],[a],a.datum,[{id:a.fahrzeugId,kundeId:a.kundeId}]);
    assert.equal(result.counts.ready,0,JSON.stringify(change));
  }
});

test('Bereitstellung und Reifenbeurteilung bleiben getrennt. Ersatzbedarf sperrt auch eine frühere Bestätigung',()=>{
  counts(plan(),1,0,0);
  const unchecked={...row,zustand:'offen',pruefDatum:''};
  counts(plan([unchecked]),1,0,1);
  counts(plan([mark(unchecked)]),1,1,1);
  const blocked={...mark(),zustand:'nok',handlungsbedarf:'Reifen ersetzen'};
  counts(plan([blocked]),1,0,1);
});

test('Offertzuordnung verwendet denselben konkreten Satz über stabile und bekannte Legacy-Schlüssel',()=>{
  for(const key of [JSON.stringify(['radsatz',10,20,1]),JSON.stringify(['lager',10,20,1,'alte Nummer','sommer','2025-01-01']),
    JSON.stringify(['montiert',10,20,1,'1001','2026-11-01'])])assert.equal(env.rlOfferSetMatch(key,row),true,key);
  for(const key of ['[','',JSON.stringify(['auto',10,20,1]),JSON.stringify(['radsatz',10,20,2]),
    JSON.stringify(['radsatz',11,20,1]),JSON.stringify(['radsatz',10,21,1]),JSON.stringify(['lager',10,20,1]),
    JSON.stringify(['radsatz','10',20,1])])assert.equal(env.rlOfferSetMatch(key,row),false,key);
});

test('Offerte und vorhandener Befund bleiben gemeinsam sichtbar, ein Auftrag zählt einmal',()=>{
  const damaged={...row,ersatzbedarf:true,handlungsbedarf:'Ersatz für beide Achsen dokumentiert'};
  const quote={...order,id:501,status:'offerte',beschreibung:'Reifenofferte',reifenOfferte:JSON.stringify(['radsatz',10,20,1])};
  const result=plan([damaged],[order,quote]);counts(result,1,0,1);
  const item=result.items[0];assert.equal(item.quotes.length,1);assert.equal(item.quotes[0].quote.id,501);
  assert.equal(item.grade.label,damaged.handlungsbedarf);assert.equal(item.quoteHint,'Offerte prüfen');
  Object.assign(env,{db:{kunden:customers,fahrzeuge:cars},esc:String,kz:String,stRlIcon:()=>''});
  const content=env.rlTaskHTML(item,()=>'<div>Satzdetails</div>',true);
  assert.match(content,/Ersatz für beide Achsen dokumentiert/);assert.match(content,/Offerte prüfen/);
  assert.match(content,/data-rl-offer="501"/);assert.equal((content.match(/class="rl-task"/g)||[]).length,1);
});

test('Unzugeordnete, fremde, geschlossene und interne Offerten werden nicht als Satzofferte vorgeschlagen',()=>{
  const quote={...order,id:501,status:'offerte',reifenOfferte:JSON.stringify(['radsatz',10,20,1])};
  for(const change of [{reifenOfferte:null},{reifenOfferte:JSON.stringify(['radsatz',10,20,2])},
    {kundeId:11},{fahrzeugId:21},{status:'storniert'},{status:'geplant'},{geloescht:true},
    {auftragstyp:'intern'},{typ:'intern'},{schnellinfo:'Ungeklärter Gast'}])
    assert.equal(env.rlSetOffers(row,[{...quote,...change}]).length,0,JSON.stringify(change));
  const unrelated=plan([row],[order,{...quote,fahrzeugId:21}]);counts(unrelated,1,0,0);
  assert.equal(unrelated.items[0].quoteHint,'');
});

test('Mehrere offene Satzofferten verlangen eine bewusste Wahl und erzeugen keine zusätzliche Auftragszeile',()=>{
  const quotes=[501,502].map(id=>({...order,id,status:'offerte',reifenOfferte:JSON.stringify(['radsatz',10,20,1])}));
  const result=plan([row],[order,...quotes]);counts(result,1,0,1);
  const item=result.items[0];assert.equal(item.quotes.length,2);assert.match(item.quoteHint,/Mehrere Offerten.*prüfen/);
  assert.equal(item.offer,undefined,'Keine still gewählte erste Offerte');
  Object.assign(env,{db:{kunden:customers,fahrzeuge:cars},esc:String,kz:String,stRlIcon:()=>''});
  const content=env.rlTaskHTML(item,()=>'',true);
  assert.match(content,/Mehrere offene Offerten/);assert.match(content,/data-rl-offer="501"/);assert.match(content,/data-rl-offer="502"/);
});
