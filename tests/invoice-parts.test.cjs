const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const html=require('node:fs').readFileSync(require.resolve('../index.html'),'utf8');
function part(beschreibung,preis=20){return {typ:'material',beschreibung,menge:1,preis,rabatt:0};}
function scenario(){
  const a={id:23,kundeId:1,fahrzeugId:1,km:30100,status:'freigegeben',
    positionen:[{...part('Ölwechsel',175),typ:'arbeit'},part('Ölfilter'),part('Luftfilter')],
    material:[{beschreibung:'Motoröl',menge:4,preis:17.5,rabatt:10},part('Wischer')],
    diverses:[{...part('Entsorgung',10),typ:'diverses'}],
    mechMaterial:[{bezeichnung:'Dichtung',preis:0,menge:1},{bezeichnung:'Schraube',preis:4,menge:1}]};
  const source=['ahHistoryNet','posZwischensumme','ahDraftLines','ahJobLines','ahBillExcluded','ahInvoiceKey','ahCanInvoice',
    'ahInvoiceTimeReview','ahInvoiceLineReview','ahAuditInvoice','ahInvoiceReview','ahSyncStable','qiImport'].map(name=>{
    const i=html.indexOf('function '+name+'(');assert.ok(i>0,name);return html.slice(i,html.indexOf('\n}',i)+2);
  }).join('\n');
  const app={db:{auftraege:[a],rechnungen:[],kunden:[],fahrzeuge:[]},ahApproval:{audit:()=>{}},
    mechHatLaufendeSession:()=>false,mechCalcGesamtzeit:()=>0,loadErsatzwagen:()=>({ausgaben:[]}),
    firmaCheckIban:()=>({valid:true,isQr:true}),chf:n=>n.toFixed(2),
    auftragNr:()=>'',rechnungNr:()=>'',qiActive:null};
  vm.runInNewContext(source,app);
  const bill=()=>app.ahDraftLines(a).map(p=>({...p,rabatt:p.rabatt||0}));
  const check=lines=>app.ahAuditInvoice(a,lines,{firma:{name:'Test',strasse:'Weg',plz:'4100',ort:'Ort'},
    kunde:{nachname:'Test',strasse:'Weg',plz:'4100',ort:'Ort'},fahrzeug:{}});
  const fit={},declined=new Set();
  const decisions=()=>{
    app.ahFitState=(a,key,i)=>fit[key+':'+i]||'';
    app.ahPartDeclined=(a,key,i)=>declined.has(key+':'+i);
  };
  return {app,a,fit,declined,decisions,check,bill};
}

test('Alte und abgeschlossene Aufträge ohne Einbaumeldung behalten die bisherigen Beträge',()=>{
  const {app,a,bill,decisions}=scenario();
  for(const status of ['erledigt','freigegeben']){
    a.status=status;
    const old=app.ahJobLines(a);
    assert.equal(app.ahJobLines(a,true).cents,old.cents);
    assert.equal(app.ahCanInvoice(a),true);
    assert.deepEqual(Array.from(bill(),p=>p.beschreibung),['Ölwechsel','Ölfilter','Luftfilter','Motoröl','Wischer','Entsorgung']);
    decisions();
    assert.equal(app.ahJobLines(a,true).cents,old.cents);
  }
});

test('Originalindizes, Ablehnung vor Einbau, keine Doppelbelastung und kein falscher Differenzhinweis',()=>{
  const {app,a,decisions,fit,declined,bill,check}=scenario();
  const before=structuredClone(a);
  decisions();
  Object.assign(fit,{'positionen:2':'nicht_verbaut','material:1':'verbaut','mechMaterial:0':'verbaut','mechMaterial:1':'nicht_verbaut'});
  declined.add('material:1');
  // Keine Materialentscheidung darf Arbeit oder Diverses verdrängen.
  declined.add('positionen:0');declined.add('diverses:0');
  app.ahInvoiceSource=app.ahInvoiceKey(a);
  assert.deepEqual(Array.from(bill(),p=>p.beschreibung),['Ölwechsel','Ölfilter','Motoröl','Entsorgung']);
  assert.equal(app.ahJobLines(a,true).cents,26800);
  const audit=check(bill());
  assert.equal(audit.stop.length,0);
  assert.match(audit.info.join(),/Luftfilter .*nicht verbaut/);
  assert.match(audit.info.join(),/Wischer .*abgelehnt/);
  assert.match(audit.info.join(),/Schraube .*nicht verbaut/);
  assert.match(audit.review.join(),/Dichtung/);
  assert.doesNotMatch(audit.review.join(),/Differenz|Fehlt|Betrag weicht/);
  assert.equal(app.ahJobLines(a).cents,30800);
  assert.deepEqual(a,before);
});

test('Auch beim Nachtragen keine abgelehnte Menge verrechnen. Arbeit und erlaubte Menge gleichen Namens bleiben möglich',()=>{
  const {app,a,bill,check,decisions,declined,fit}=scenario();
  decisions();
  a.positionen.push(part('Wischer'),{...part('Wischer'),typ:'arbeit'});
  declined.add('material:1');fit['mechMaterial:1']='nicht_verbaut';
  app.ahInvoiceSource=app.ahInvoiceKey(a);
  const ok=bill();
  assert.equal(check(ok).stop.length,0);
  const conflict=[...ok,part('  wISCHer '),part('Schraube')];
  assert.equal(check(conflict).stop.length,2);
  const r={id:88,kundeId:a.kundeId,auftragId:a.id,positionen:conflict,status:'bezahlt'};
  const before=structuredClone(r);
  assert.equal(app.ahInvoiceReview({auftraege:[a],rechnungen:[r]})[0].kind,'material');
  assert.deepEqual(structuredClone(r),before);
  const source=app.ahInvoiceSource;
  fit['positionen:1']='nicht_verbaut';
  assert.notEqual(app.ahInvoiceKey(a),source);
  assert.match(check(ok).stop.join(),/Auftrag geändert/);
  delete fit['positionen:1'];declined.add('mechMaterial:0');
  assert.notEqual(app.ahInvoiceKey(a),source);
});

test('Späte Kundenantwort aktualisiert nur unveränderte Entwürfe, geänderte bleiben zur Prüfung gesperrt',async()=>{
  for(const edit of [false,true]){
    const {app,a,decisions,declined,check}=scenario();
    decisions();
    Object.assign(app,{qiClear(){},el:()=>({style:{},classList:{contains:()=>true}}),val:()=>a.id,
      addPosition:p=>app._positionen.push({...p,rabatt:p.rabatt||0}),ahCheckDraft(){}});
    let finish;
    app.ahApproval.refresh=()=>new Promise(resolve=>finish=resolve);
    app.qiImport(a);
    if(edit)app._positionen[0].preis=165;
    declined.add('positionen:2');
    finish(true);await new Promise(resolve=>setImmediate(resolve));
    assert.equal(app._positionen.some(p=>p.beschreibung==='Luftfilter'),edit);
    assert.equal(app._positionen[0].preis,edit?165:175);
    assert.equal(check(app._positionen).stop.length>0,edit);
  }
});

test('R06 · Fahrzeughistorie enthält Arbeit, Material und Diverses samt Rabatt und Einbauentscheid',()=>{
 const {app,a,fit,decisions}=scenario();
 a.positionen=[{...part('Service',175),typ:'arbeit'}];a.kosten=175;
 a.diverses=[];a.material=[{...part('Öl',100),rabatt:10}];
 assert.equal(app.ahHistoryNet(a),265);
 a.positionen=[];assert.equal(app.ahHistoryNet(a),90);
 a.diverses=[{...part('Entsorgung',8),typ:'diverses'}];
 assert.equal(app.ahHistoryNet(a),98);
 decisions();fit['material:0']='nicht_verbaut';assert.equal(app.ahHistoryNet(a),8);
 assert.equal(app.ahHistoryNet({kosten:70}),70);
});
