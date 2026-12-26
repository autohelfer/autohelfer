const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
function section(start,end){
  const i=html.indexOf(start),j=html.indexOf(end,i+start.length);
  assert.ok(i>=0&&j>i,start);return html.slice(i,j);
}
const now=Date.parse('2026-12-28T12:00:00Z');
function fixture(){
  const a={id:1,status:'freigegeben',kundeId:2,fahrzeugId:3,kmAusgang:42000,
    zeiterfassung:[{start:'2026-12-28T07:00:00Z',stop:'2026-12-28T09:00:00Z'}],
    positionen:[{typ:'arbeit',beschreibung:'Diagnose',menge:2,preis:175,rabatt:0}]};
  const app={GARAGE:{stundenansatz:175},db:{auftraege:[a],rechnungen:[]},ahSyncNow:()=>now,
    ahCanInvoice:()=>true,ahInvoiceKey:()=> 'source',ahInvoiceSource:'source',
    mechHatLaufendeSession:()=>false,mechCalcGesamtzeit:()=>7200000,tageSeit:()=>0,
    firmaCheckIban:()=>({valid:true,isQr:true}),loadErsatzwagen:()=>({ausgaben:[]}),
    ahBillExcluded:()=>[],ahApproval:{audit(){}},qiActive:null,chf:n=>Number(n).toFixed(2)};
  vm.runInNewContext(section('function posZwischensumme(','function roundRp(')+
    section('// AH-INVOICE-REVIEW-START','// AH-INVOICE-REVIEW-END')+
    section('function ahAuditInvoice(','function ahValidateBill('),app);
  let job={rows:a.positionen.map(p=>({...p,key:'positionen',cents:35000})),states:[],excluded:[],workshop:[],cents:35000};
  app.ahJobLines=()=>job;
  const snapshot={firma:{name:'Testgarage',strasse:'Musterweg',plz:'4000',ort:'Basel'},
    kunde:{nachname:'Beispiel',strasse:'Musterweg',plz:'4000',ort:'Basel'},fahrzeug:{id:3}};
  const check=(lines=a.positionen)=>app.ahAuditInvoice(a,lines,snapshot);
  return {a,app,job,snapshot,check};
}

test('Pauschalen und unbekannte Einheiten werden nicht als Stunden ausgewiesen',()=>{
  const {a,check}=fixture();
  for(const change of [{beschreibung:'Service pauschal',menge:1},{einheit:'Stück',menge:1},{preis:250,menge:1}]){
    const result=check([{...a.positionen[0],...change}]);
    assert.doesNotMatch(result.review.join(),/Arbeitspositionen .* h/);
    assert.match(result.info.join(),/Zeitabgleich offen/);
    assert.match(result.info.join(),/2\.00 h erfasst/);
  }
});

test('Explizite Stunden/Minuten und bestehender Stundenansatz liefern denselben 15-Minuten-Vergleich',()=>{
  const {a,check}=fixture();
  for(const [unit,qty] of [['h',1.5],['Min.',90],['',1.5]]){
    const result=check([{...a.positionen[0],einheit:unit,menge:qty}]);
    assert.match(result.review.join(),/Erfasst 2\.00 h, Arbeitspositionen 1\.50 h/);
  }
  const shorter=check([{...a.positionen[0],menge:1.8}]);
  assert.doesNotMatch(shorter.review.join(),/Erfasst /);
  assert.match(shorter.info.join(),/Kurze Zeitdifferenz/);
  const more=check([{...a.positionen[0],menge:2.25}]);
  assert.doesNotMatch(more.review.join(),/Erfasst /);assert.match(more.info.join(),/Mindestzeiten/);
});

test('Keine oder unplausible Zeit bleibt offen und erzeugt keinen erfundenen Stundenvergleich',()=>{
  const {a,check}=fixture();
  for(const sessions of [[],[{start:'falsch',stop:'falsch'}],[{start:'2026-12-28T09:00:00Z',stop:'2026-12-28T07:00:00Z'}],
    [{start:'2026-12-28T07:00:00Z',stop:'2026-12-29T09:00:00Z'}],
    [{start:'2026-02-30T07:00:00Z',stop:'2026-02-30T09:00:00Z'}]]){
    a.zeiterfassung=sessions;const result=check();
    assert.doesNotMatch(result.review.join(),/Erfasst /);
    assert.match([...result.review,...result.info].join(),/Zeit.*(?:offen|prüfen|unplausibel)/);
  }
});

test('Importierte Zeiteinheit bleibt im bearbeitbaren Entwurf sichtbar; Typwechsel entfernt die alte Einheit',()=>{
  const env={_positionen:[],posId:()=>1,renderPositionen(){},el:id=>({value:id.startsWith('ptyp-')?'material':id.startsWith('pdesc-')?'Material':'1'})};
  vm.runInNewContext(section('function addPosition(','function removePosition(')+section('function syncPos(','function renderPositionen('),env);
  env.addPosition({typ:'arbeit',beschreibung:'Diagnose',menge:90,preis:2.5,einheit:'Min.'});
  assert.equal(env._positionen[0].einheit,'Min.');assert.equal(env._positionen[0].menge,90);assert.equal(env._positionen[0].preis,2.5);
  env.syncPos(1);assert.equal(env._positionen[0].typ,'material');assert.equal(env._positionen[0].einheit,undefined);
  const source=section('  const positionen=_positionen.map(p=>({','  const subtotal  =');
  env._positionen=[{typ:'arbeit',beschreibung:'Diagnose',menge:90,preis:2.5,einheit:'Min.'}];env.posZwischensumme=(q,p)=>q*p;
  vm.runInNewContext(source+'globalThis.saved=positionen;',env);
  assert.equal(env.saved[0].einheit,'Min.');assert.equal(env.saved[0].zwischensumme,225);
});

test('Menge, Einzelpreis und Rabatt bleiben auch bei unverändertem Nettobetrag einzeln prüfbar',()=>{
  const {a,check}=fixture();
  const result=check([{...a.positionen[0],menge:1,preis:350}]);
  assert.match(result.review.join(),/Menge weicht/);
  assert.match(result.review.join(),/Einzelpreis weicht.*350\.00.*175\.00/);
  const rebate=check([{...a.positionen[0],preis:350,rabatt:50}]);
  assert.match(rebate.review.join(),/Einzelpreis weicht/);
  assert.match(rebate.review.join(),/Rabatt weicht/);
});

test('Arbeit gleichen Namens deckt kein Material; unklare Preisgrundlage wird nicht erfunden',()=>{
  const {a,job,check}=fixture();job.rows=[{typ:'material',beschreibung:'Diagnose',menge:1,preis:175,cents:17500}];
  assert.match(check().review.join(),/Fehlt oder wurde umbenannt.*Diagnose/);
  Object.assign(job.rows[0],{preis:'',preisUnbekannt:true,cents:0});job.missing=true;job.cents=0;
  const result=check([{...a.positionen[0],typ:'material'}]);
  assert.match(result.review.join(),/Preisgrundlage.*ungeklärt/);
  assert.doesNotMatch(result.review.join(),/Betrag weicht|Differenz zum Auftrag|statt CHF 0/);
  delete job.rows[0].menge;
  assert.match(check([{...a.positionen[0],typ:'material'}]).review.join(),/Menge im Auftrag ungeklärt/);
});

test('Unveränderte bekannte Positionen und Zeit erzeugen keine neue Prüfpflicht und bleiben unverändert',()=>{
  const {a,job,check}=fixture(),before=JSON.stringify({a,job});
  const result=check();assert.equal(result.stop.length,0);assert.equal(result.review.length,0);assert.equal(result.info.length,0);
  assert.equal(JSON.stringify({a,job}),before);
});

test('Bestätigt verbautes Werkstattmaterial vergleicht die Menge ohne automatische Preisposition',()=>{
  const {a,job,check}=fixture();
  a.mechMaterial=[{bezeichnung:'Dichtring',menge:2}];
  job.states=[['mechMaterial',0,'verbaut',false]];job.workshop=['Dichtring'];
  const before=JSON.stringify(a),row={typ:'material',beschreibung:'Dichtring',menge:1,preis:5,rabatt:0};
  assert.match(check([row]).review.join(),/Dichtring.*2 dokumentiert.*1.*Entwurf/);
  assert.doesNotMatch(check([{...row,menge:2}]).review.join(),/Von der Werkstatt verbaut/);
  job.states[0][3]=true;job.workshop=[];
  assert.doesNotMatch(check([row]).review.join(),/Von der Werkstatt verbaut/);
  assert.equal(JSON.stringify(a),before);
});

test('Mehrere gleich bezeichnete Artikel und fehlende Mengen bleiben ausdrücklich zur Zuordnung offen',()=>{
  const {a,job,check}=fixture();
  a.mechMaterial=[{bezeichnung:'Dichtring',menge:1,artNr:'A'},{bezeichnung:'Dichtring',menge:1,artNr:'B'}];
  job.states=[['mechMaterial',0,'verbaut',false],['mechMaterial',1,'verbaut',false]];job.workshop=['Dichtring','Dichtring'];
  assert.match(check([{typ:'material',beschreibung:'Dichtring',menge:2,preis:5,rabatt:0}]).review.join(),/Dichtring.*Zuordnung/);
  a.mechMaterial=[{bezeichnung:'Dichtring'}];job.states.splice(1);job.workshop.splice(1);
  assert.match(check([{typ:'material',beschreibung:'Dichtring',menge:2,preis:5,rabatt:0}]).review.join(),/Dichtring.*Menge unbekannt/);
  a.mechMaterial[0].menge=2;a.mechMaterial[0].einheit='Stück';
  assert.match(check([{typ:'material',beschreibung:'Dichtring',menge:2,preis:5,einheit:'Liter',rabatt:0}]).review.join(),/Einheit und Zuordnung/);
});

test('Prüfbestätigung gilt genau für Zeit- und Zusagengrundlage, auch bei gleichem Hinweistext',()=>{
  const {a,app,job,snapshot}=fixture();
  let basis='revision-1';app.ahVehicleBilling={invoiceReminder:()=> 'Gratisleistung prüfen',invoiceProblem:()=>'',invoiceReviewKey:()=>basis};
  const checked={checked:false,focus(){}},root={hidden:true,scrollIntoView(){},replaceChildren(){},dataset:{},
    set innerHTML(v){this.text=v;checked.checked=false;}};
  const values={'r-auftrag':'1','r-datum':'2026-12-28','r-status':'ausstehend','r-mwst':'8.1'};
  app.el=id=>id==='ah-preflight'?root:id==='ah-checked'?checked:null;
  app.val=id=>values[id];app.ahBillSnapshot=()=>snapshot;app.ahSettings={rev:1};app.esc=String;app._positionen=a.positionen;
  assert.equal(app.ahCheckDraft(),false);checked.checked=true;assert.equal(app.ahCheckDraft(),true);
  a.zeiterfassung[0].stop='2026-12-28T09:01:00Z';
  assert.equal(app.ahCheckDraft(),false);assert.equal(checked.checked,false);
  checked.checked=true;basis='revision-2';assert.equal(app.ahCheckDraft(),false);
  checked.checked=true;assert.equal(app.ahCheckDraft(),true);assert.equal(job.rows.length,1);
});
