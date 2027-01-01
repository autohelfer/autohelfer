const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
function section(a,b){
  const start=html.indexOf(a),end=html.indexOf(b,start+a.length);
  assert.ok(start>=0&&end>start,a);
  return html.slice(start,end);
}
function code(name){
  const start=html.indexOf('function '+name+'(');
  assert.ok(start>=0,name);
  const body=html.slice(start),indent=html.slice(html.lastIndexOf('\n',start)+1,start).match(/^ */)[0];
  const first=body.split('\n')[0];
  if(first.endsWith('}')&&first.includes('{'))return first;
  const end=body.indexOf('\n'+indent+'}');
  assert.ok(end>0,name);
  return body.slice(0,end+indent.length+2);
}
function execute(src,env={}){
  vm.runInNewContext(src,env);
  return env;
}
function functions(names,env={}){
  return execute(names.split(' ').map(code).join('\n'),env);
}

test('2 · Archiv-PDF berücksichtigt Teilfreigabe',async()=>{
  const q={job:1,decision:'approved',offer:{lines:['A','B'],total:38.95},declined_lines:[1],accepted_offer:{lines:['A'],total:28.2}};
  let rows;
  const block=section('for(const [i,q] of all.approvals.entries()){',"await add('Hinweise.txt'");
  await execute('var done=(async()=>{'+block+'})()',{all:{approvals:[q]},company:'Test',page:(...p)=>rows=p.at(-1),stamp:String,items:x=>x,cash:String,join:(...a)=>a.join(' ')}).done;
  assert.match(JSON.stringify(rows),/Teilfreigabe/);
  assert.match(JSON.stringify(rows),/28.2/);
  assert.doesNotMatch(JSON.stringify(rows),/38.95|"B"/);
});

test('3 · Altbeleg und Mahnbetrag im QR-Zahlteil',async()=>{
  let amount;
  const env=execute(code('rBrutto')+section('function buildQRBillHTML(','// PDF-Druck-CSS'),{ahLiveFirma:()=>({}),firmaCheckIban:()=>({valid:true,isQr:true}),rechnungNr:String,rechnungQRR:String,qrRefFormat:String,firmaVollname:String,buildSPCPayload:d=>amount=d.betrag,drawQRToDataURL:String,esc:String});
  const r={betrag:100,mwstBetrag:8.1};
  env.buildQRBillHTML(r,null);
  assert.equal(amount,'108.10');
  env.buildQRBillHTML(r,null,{betrag:40});
  assert.equal(amount,'40.00');
});

test('4 · Debitoren verwenden in beiden Entwürfen den Restbetrag',async()=>{
  const src=section("if (isInvoice && ['ausstehend','mahnung'].includes(b.status) && b.saldo > 0)", "      h += '</div></div>';");
  const helpers='splitPhone customerPhoneAmbiguous customerPhone customerEmail riContact riContactStamp riDraftButton esc'.split(' ').map(code);
  const ctx=execute(helpers.join('\n')+'\n'+src,{
    ahSales:{contact:v=>({mail:v.email,wa:v.mobile.slice(1)})},h:'',isInvoice:true,tel:'+41790000000',wa:'41790000000',
    b:{status:'ausstehend',id:5,amount:100,saldo:60,label:'Test',ref:{id:5}},
    k:{id:1,email:'a@example.test',mobile:'079 000 00 00'},GARAGE:{name:'Test'},chf:String,
    AH_SYNC:{epoch:1,actor:'test',garage:'test'},rMahnInfo:()=>({offenMitGebuehr:60}),rechnungNr:()=>5});
  assert.match(ctx.h,/data-draft-channel="mail"/);
  assert.match(ctx.h,/data-draft-channel="wa"/);
  assert.doesNotMatch(ctx.h,/href=/);
  const txt=decodeURIComponent(ctx.h);
  assert.equal(txt.match(/CHF 60/g)?.length,2);
  assert.ok(!txt.includes('CHF 100'));
});

test('14 · Rechnungen und Mahnungen gehen an die Rechnungsadresse',async()=>{
  const c=functions('splitPhone customerPhoneAmbiguous customerPhone customerEmail riContact mahnungMailLink',{ahSales:{contact:k=>({mail:k.email})},mahnungEffStufe:()=>1,MAHNSTUFE_TITEL:{1:'Mahnung'},rechnungNr:()=>1,mahnungTextStufe:()=>''});
  const k={email:'kontakt@example.test',emailRechnung:'fibu@example.test'};
  assert.match(c.mahnungMailLink({},k),/^mailto:fibu@example.test\?/);
  assert.equal(c.riContact({...k,emailRechnung:' '}).mail,k.email);
  assert.equal(c.riContact({...k,geloescht:true}).mail,'');
});

test('19 · Eingebaute und nicht verwendete Teile fehlen in den offenen Bestelllisten',async()=>{
  const ctx=execute(section('function bmPart(','function bmCheck(')+code('ahPartDeclined')+'\n'+code('ahPartOmitted'),{
    mechIstArbeitsauftrag:()=>true,ahFitState:(a,src,i)=>['verbaut','nicht_verbaut',''][i]});
  const a={material:['Filter','Öl','Riemen'].map((beschreibung,i)=>({beschreibung,artNr:String(i),menge:1}))};
  assert.deepEqual(Array.from(ctx.bmLines(a,'2026-12-23'),l=>l.name),['Riemen']);
  assert.deepEqual(a.material.filter((p,i)=>!ctx.ahPartOmitted(a,'material',i)).map(p=>p.artNr),['2']);
});

test('20 · Bestellnummer bleibt bei Termin und Wareneingang an derselben Position',async()=>{
  const c=functions('bmPart bmRaw bmRef bmSet');
  const a={id:1,material:[{artNr:'1',beschreibung:'Filter'}]};
  c.bmSet(a,'material',0,'bestellt','Test');
  a.teileLogistik['material:0'].bestellNr='A-123';
  for(const status of ['bestellt','eingetroffen']){
    c.bmSet(a,'material',0,status,'Test','2026-12-23');
    assert.equal(a.teileLogistik['material:0'].bestellNr,'A-123');
  }
  a.material[0].artNr='2';c.bmSet(a,'material',0,'offen');
  assert.equal(a.teileLogistik['material:0'].bestellNr,undefined);
});

test('21 · Vorkalkulation enthält nur verrechenbare Teile',async()=>{
  const c=functions('calc ahJobLines posZwischensumme',{mechHatLaufendeSession:()=>false,mechCalcGesamtzeit:()=>0,ahFitState:()=> 'nicht_verbaut'});
  const job={positionen:[{typ:'arbeit',menge:1,preis:30,beschreibung:'Arbeit'}],material:[{menge:1,preis:35,beschreibung:'Filter'}]};
  const cost={hours:1,rate:40,material:0,external:0};
  assert.equal(c.calc(job,cost).margin,-1000);
  assert.equal(c.calc(job,cost,{subtotal:60}).margin,2000);
});

test('26 · Abgeschlossener Service gilt auch nach Freigabe und Fakturierung',async()=>{
  const a={id:1,kundeId:1,fahrzeugId:2,datum:'2026-09-10',beschreibung:'Service und Radwechsel',status:'fertig'};
  const c=functions('fzServiceStand',{db:{fahrzeuge:[{id:2,kundeId:1}],auftraege:[a]}});
  const data={};
  assert.equal(c.fzServiceStand(data)[2],undefined);
  for(const status of ['freigegeben','fakturiert','erledigt']){
    a.status=status;
    assert.equal(c.fzServiceStand({})[2].naechsterService,'2027-09-10');
    c.fzServiceStand(data);
  }
  assert.equal(data[2].serviceHistorie.length,1);
  assert.equal(c.fzServiceStand({2:{naechsterService:'2027-01-15'}})[2].naechsterService,'2027-01-15');
  c.db.auftraege.push({...a,id:2,datum:'2027-08-20',beschreibung:'Ölwechsel'});
  assert.equal(c.fzServiceStand(data)[2].naechsterService,'2028-08-20');
  c.db.auftraege.pop();a.kundeId=7;
  assert.equal(c.fzServiceStand({})[2],undefined);
});

test('35 · Rabatt wie bei Freigabe und Buchung exakt auf Rappen gerundet',async()=>{
  const c=functions('posZwischensumme');
  for(const [qty,price,discount,want] of [[1,10.10,5,9.60],[1,1.005,0,1.01],[1.5,67.67,10,91.36],[1,-10.10,5,-9.60],[2,20,100,0]])
    assert.equal(c.posZwischensumme(qty,price,discount),want);
});

test('38 · Mahnfrist bleibt auch beim späteren E-Mail-Versand gleich',async()=>{
  const c=functions('mahnungTextStufe addTageIso riStageNumber riStageDate',{ahLiveFirma:()=>({mahnung1_frist_tage:10}),firmaVollname:()=>'',rechnungNr:()=>1,formatDateDE:s=>s,chf:String,rSaldo:()=>10,isoDate:()=>'2026-12-23'});
  const r={datum:'2026-11-01',mahnung_log:[{stufe:1,datum:'2026-12-06'}]};
  assert.match(c.mahnungTextStufe(r,null,1),/2026-12-16/);
  assert.match(c.mahnungTextStufe({...r,mahnung_log:[]},null,1),/2027-01-02/);
});

test('19 · Arbeitsplan ohne Produktivität bietet dieselben Zeiten wie ein 80-Prozent-Plan',()=>{
  const worker={id:1,vorname:'Lara',nachname:'Neu'};
  const plan={tage:{1:8}};
  const context={db:{auftraege:[]},loadMechKap:()=>({'Lara Neu':plan}),
    maAktivAm:()=>true,getSchweizFeiertage:()=>({}),
    isoDate:i=>new Date(Date.UTC(2027,0,3+i)).toISOString().slice(0,10)};
  execute([code('wpPositiveHours'),code('wpWerkstatt'),code('wpPersonHours'),code('tmConflict'),code('tmWindow'),code('mechIstArbeitsauftrag'),code('rlArrival'),code('timeToMin'),code('tmMounting'),
    section('const ahBooking=(()=>{','// Es wird keine Bestellung ausgelöst.'),'this.api=ahBooking;'].join('\n'),context);
  const get=hours=>context.api.options({id:1,fahrzeugId:2},worker,hours,'2027-01-04');
  const legacy=get(1);
  assert.equal(legacy.length,6);
  assert.equal(legacy[0].capacity,6.4);
  assert.equal(get(6.5).length,0);
  plan.produktivitaet=80;
  assert.deepEqual(get(1),legacy);
  plan.produktivitaet=0;
  assert.equal(get(1).length,0);
});

test('20 · Freie Zeit im Assistenten stimmt bei Teilabsenz und Abholung mit dem Kalender überein',()=>{
  const d='2027-01-05',worker={vorname:'Lara',nachname:'Neu',abwesenheiten:[{von:d,bis:d,stunden:1}]};
  const db={auftraege:[{datum:'2027-01-04',abholDatum:d,geplantH:6,mechanikerName:'Lara Neu',status:'geplant'}]};
  const context={db,loadMitarbeiter:()=>[worker],closed:()=>false,maAktivAm:()=>true,getSchweizFeiertage:()=>({}),
    fullName:m=>m.vorname+' '+m.nachname,loadMechKap:()=>({'Lara Neu':{tage:{2:8},produktivitaet:100}})};
  functions('wpPositiveHours wpWeekday wpWerkstatt wpPersonHours calJobsAmTag mechIstArbeitsauftrag',context);
  execute(section('  function capacity(iso) {','  function openings(t) {'),context);
  assert.equal(context.capacity(d)[0].remaining,7);
  db.auftraege.push({status:'geplant',datum:d,geplantH:2,mechanikerName:'Lara NEU'});
  assert.equal(context.capacity(d)[0].remaining,5);
  worker.abwesenheiten[0].stunden=0;
  assert.equal(context.capacity(d).length,0);
  worker.abwesenheiten=[];
  assert.equal(context.capacity(d)[0].remaining,6);
  db.auftraege.push({status:'geplant',datum:d,geplantH:0});
  assert.equal(context.capacity(d).length,0);
});

test('22 · Service samt Zusatzarbeiten zählt, Einzelarbeiten und abgelehnte Arbeiten nicht',()=>{
  const job={id:4,kundeId:2,fahrzeugId:3,status:'erledigt',datum:'2026-09-10'};
  const c=functions('fzServiceStand',{db:{fahrzeuge:[{id:3,kundeId:2}],auftraege:[job]}});
  const next=()=>c.fzServiceStand({})[3]?.naechsterService;
  for(const text of ['Service und Reifenwechsel','Service inkl. Bremsen vorne','Service mit Reifenwechsel','Service / Reifenwechsel','MFK inkl. Service','Service ausgeführt / Reifenwechsel abgelehnt','Reifenwechsel abgelehnt / Service ausgeführt','Reparatur mit Service','Lichtkontrolle inklusive Ölwechsel','Reifenwechsel plus Ölservice','Ölservice','Oelservice']){
    job.beschreibung=text;
    assert.equal(next(),'2027-09-10',text);
  }
  for(const text of ['Klimaservice','Reifen-Service','Getriebe Ölservice','Service mit Reifenwechsel abgelehnt','Kein Service','Service/Inspektion abgelehnt','Kein Service/Ölwechsel','MFK inkl. Klimaservice','Getriebeservice mit Ölwechsel','Service nicht ausgeführt / Reifenwechsel erledigt','Service Reset']){
    job.beschreibung=text;
    assert.equal(next(),undefined,text);
  }
  job.beschreibung='Räder wechseln';
  job.positionen=[{typ:'arbeit',beschreibung:'Ölservice'}];
  assert.equal(next(),'2027-09-10');
  job.positionen[0].typ='material';
  assert.equal(next(),undefined);
});

test('23 · Service und MFK stammen nur aus der gemeinsamen Prüfung und bleiben je Fahrzeug getrennt',()=>{
 const car={id:7,kundeId:1,marke:'VW',modell:'Golf'};
 const job={id:11,kundeId:1,fahrzeugId:7,datum:'2024-10-01',status:'erledigt',beschreibung:'Service'};
 const db={fahrzeuge:[car,{id:8,kundeId:1,marke:'VW',modell:'Polo'}],kunden:[{id:1,email:'test@example.org'}],auftraege:[job]};
 const recalls=new Map(),calls=[];
 const c=functions('fzServiceStand jobs recallReason buildRows',{db,channels:['mail'],date:s=>s||'',displayDate:String,
   isoDate:n=>new Date(Date.UTC(2026,11,24+n)).toISOString().slice(0,10),number:Number,
   norm:s=>s.toLowerCase(),compact:xs=>xs.filter(Boolean).join(' '),contact:k=>({mail:k.email}),
   ahContact:{recallFor:(key,fid)=>{calls.push([key,fid]);return recalls.get(fid)||null;}}});
 const prefs={mail:{state:'ok',dest:'test@example.org'}},rows=()=>c.buildRows({'a:1':{data:prefs}});
 assert.equal(rows()[0].f.serviceDate,'2025-10-01');
 assert.ok(rows().every(r=>r.recall===null),'Kein Erinnerungsfallback aus alten lokalen Daten oder letztem Besuch');
 recalls.set(7,{kind:'Service',when:'2026-12-28',dueId:'service-7'});
 recalls.set(8,{kind:'MFK',when:'2026-12-31',dueId:'mfk-8'});
 db.auftraege.push({...job,id:12,datum:'2027-01-02',status:'geplant',beschreibung:'Bremsen vorne'});
 assert.deepEqual(Array.from(rows(),r=>r.recall.kind),['Service','MFK']);
 recalls.delete(7);
 assert.equal(rows()[0].recall,null);assert.equal(rows()[1].recall.kind,'MFK');
 assert.ok(calls.every(([key])=>key==='a:1'));
});

test('24 · Notiz konserviert keinen überholten Service, manuelle Termine und freie Historie bleiben erhalten',()=>{
 const job={id:77,kundeId:1,fahrzeugId:2,datum:'2026-09-10',beschreibung:'Service',status:'erledigt'};
 const db={fahrzeuge:[{id:2,kundeId:1}],auftraege:[job]};
 const manual={datum:'2024-01-02',beschreibung:'Fremdservice'};
 let raw=JSON.stringify({2:{serviceVorschlag:'2027-09-10',naechsterService:'2027-09-10',serviceStand:'2026-09-10',
   serviceHistorie:[manual,{auftragId:77,datum:'2026-09-10'}],kontaktLog:[{typ:'Service'}]}});
 const c=functions('fzServiceStand loadFzDetail saveFzDetail',{db,FZ_DETAIL_STORAGE:'details',
   ahStorage:{getItem:()=>raw,setItem:(k,v)=>{raw=v}}});
 const read=()=>c.loadFzDetail(2),derived=()=>c.fzServiceStand({})[2];
 job.datum='2026-08-01';
 assert.equal(read().naechsterService,'2027-08-01');
 assert.equal(read().serviceHistorie.at(-1).datum,job.datum);
 c.saveFzDetail(2,{...read(),bemerkungen:'Wischer'});
 assert.ok(!JSON.parse(raw)[2].serviceVorschlag);
 job.status='storniert';
 assert.equal(read().naechsterService,'');
 assert.deepEqual(structuredClone(read().serviceHistorie),[manual]);
 assert.equal(read().bemerkungen,'Wischer');assert.equal(read().kontaktLog.length,1);
 job.status='fakturiert';assert.equal(read().naechsterService,derived().naechsterService);
 c.saveFzDetail(2,{...read(),naechsterService:'2027-04-30',serviceManuell:true});
 job.datum='2026-05-01';
 assert.equal(read().naechsterService,'2027-04-30');
 job.datum='2027-05-01';
 assert.equal(read().naechsterService,'2028-05-01');
 c.saveFzDetail(2,{...read(),bemerkungen:'Neue Notiz'});
 job.geloescht=true;
 assert.equal(read().naechsterService,'2027-04-30');
 assert.deepEqual(structuredClone(read().serviceHistorie),[manual]);
});

test('25 · Ein Fahrzeugwechsel verschiebt nur die offenen Punkte des zugehörigen Auftrags',()=>{
  const defect={id:3,text:'Wischer',prio:'dringend'},manual={id:8,text:'Wischer'},other={id:11,auftragId:45,text:'Wischer'};
  const job={id:44,fahrzeugId:1,maengel:[defect]};
  const point={id:9,text:'Wischer',prio:'dringend',auftragId:44,erledigt:true,datum:'2026-10-01'};
  const f1={id:1,offenePunkte:[manual,other]},f2={id:2,offenePunkte:[{id:9,text:'Werkstatt'}]};
  const c=functions('fzPunkteKey fzLocalPoints loadFzPunkte saveFzPunkte fzSyncOrderPoints',{
    db:{fahrzeuge:[f1,f2]},ahStorage:{getItem:k=>k==='ah_fzp_1'?JSON.stringify([point]):null},
    isoDate:()=>'2026-12-24',auftragNr:()=> 'A-44'
  });
  const changed={...job,fahrzeugId:2};
  c.fzSyncOrderPoints(job,changed);
  assert.deepEqual(structuredClone(c.loadFzPunkte(1)),[manual,other]);
  const to=c.loadFzPunkte(2);
  assert.equal(to.length,2);assert.notEqual(to[1].id,9);
  assert.deepEqual({...to[1],id:9},point);
  c.fzSyncOrderPoints(changed,changed);
  assert.equal(c.loadFzPunkte(2).length,2);
  c.fzSyncOrderPoints(changed,job);
  assert.equal(c.loadFzPunkte(2).length,1);assert.equal(c.loadFzPunkte(1).length,3);
  assert.equal(c.loadFzPunkte(1).at(-1).erledigt,true);
});

test('26 · Das erneute Speichern des Auftrags stellt bewusst gelöschte Punkte nicht wieder her',()=>{
 const job={id:17,fahrzeugId:1,maengel:[{id:82,text:'Wischer',prio:'normal'}]};
 const c=functions('fzPunkteKey fzLocalPoints loadFzPunkte saveFzPunkte fzSyncOrderPoints',{
   db:{fahrzeuge:[{id:1},{id:2}]},ahStorage:{getItem:()=>null},isoDate:()=>'2026-12-24',auftragNr:()=> 'A-17'
 });
 c.fzSyncOrderPoints(null,job);
 assert.equal(c.loadFzPunkte(1).length,1);
 c.saveFzPunkte(1,[],false);
 const updated={...job,beschreibung:'Ölwechsel und Lichtkontrolle'};
 c.fzSyncOrderPoints(job,updated);
 assert.equal(c.loadFzPunkte(1).length,0);
 const moved={...updated,fahrzeugId:2};
 c.fzSyncOrderPoints(updated,moved);
 assert.equal(c.loadFzPunkte(2).length,0);
 c.fzSyncOrderPoints(moved,{...moved,maengel:[{id:90,text:'Wischer',prio:'dringend'}]});
 assert.equal(c.loadFzPunkte(2)[0].prio,'dringend');
});

test('27 · Serviceübersicht liest 15’000 Aufträge für 3’000 Fahrzeuge nur einmal',()=>{
 let reads=0,storageReads=0;
 const fahrzeuge=Array.from({length:3000},(_,i)=>({id:i+1,kundeId:1}));
 const jobs=Array.from({length:15000},(_,i)=>({id:i+1,kundeId:1,fahrzeugId:i%3000+1,status:'geplant'}));
 Object.assign(jobs[0],{status:'erledigt',datum:'2025-12-10',beschreibung:'Service'});
 const db={fahrzeuge,kunden:[{id:1,nachname:'Meier'}],get auftraege(){if(++reads>1)throw Error('Erneute Auftragssuche');return jobs}};
 const c=functions('fzServiceStand loadFzDetail getServiceErinnerungen',{db,FZ_DETAIL_STORAGE:'details',
   isoDate:n=>new Date(Date.UTC(2026,11,24+n)).toISOString().slice(0,10),
   ahStorage:{getItem:()=>{storageReads++;return JSON.stringify({2:{naechsteMfk:'2027-01-06'}})}}});
 const list=c.getServiceErinnerungen();
 assert.equal(reads,1);assert.equal(storageReads,1);
 assert.deepEqual(Array.from(list,x=>[x.fz.id,x.k.nachname,x.typ,x.datum,x.faellig]),[
  [1,'Meier','Service','2026-12-10',true],[2,'Meier','MFK','2027-01-06',false]]);
});

test('36 · Nach Unterbruch den neuesten fälligen Auftrag einmalig anlegen und auf Rückstand hinweisen',()=>{
  let id=0;
  const env={formatDateDE:x=>x.split('-').reverse().join('.'),nextId:()=>++id};
  execute([code('maDatumGueltig'),code('naechsteDatum'),code('wkTermin'),code('wkPlan'),
    section('const INTERVALL_OPTS_LABEL = {','\n};')+'\n};'].join('\n'),env);
  const w={bezeichnung:'Scherenlift',intervall:'taeglich',naechsteFaelligkeit:'2026-12-21'};
  const t='2026-12-24',plan=env.wkPlan([w],[],t);
  assert.equal(plan.jobs.length,1);
  assert.equal(plan.jobs[0].datum,t);
  assert.match(plan.jobs[0].notizen,/21\.12\.2026.*3/);
  assert.equal(plan.rows[0].naechsteFaelligkeit,'2026-12-25');
  assert.equal(w.naechsteFaelligkeit,'2026-12-21');
  assert.equal(env.wkPlan([w],plan.jobs,t).jobs.length,0);
  assert.equal(env.wkPlan(plan.rows,plan.jobs,t).changed,false);
  assert.equal(env.wkPlan([{...w,naechsteFaelligkeit:'2000-01-01'}],[],t).jobs.length,1);
  const end={...w,intervall:'monatlich',naechsteFaelligkeit:'2027-01-31'};
  const feb=env.wkPlan([end],[],'2027-03-01');
  assert.equal(feb.jobs[0].datum,'2027-02-28');
  assert.equal(feb.rows[0].naechsteFaelligkeit,'2027-03-31');
  assert.equal(env.wkPlan([{...w,intervall:'woechentlich'}],[],'2027-01-06').jobs[0].datum,'2027-01-04');
  assert.equal(env.wkPlan([{...w,intervall:'jaehrlich',naechsteFaelligkeit:'2024-02-29'}],[],'2027-03-01').rows[0].naechsteFaelligkeit,'2028-02-29');
});

test('37 · Vorlagen von älteren Geräten werden ergänzt und überschreiben keine abweichenden Daten',()=>{
  const saved={id:5,bezeichnung:'Kompressor',mech:'A',naechsteFaelligkeit:'2027-04-12',intervall:'woechentlich'};
  const env={get:()=>[{...saved}]};
  execute([code('wkId'),code('maDatumGueltig'),section('const INTERVALL_OPTS_LABEL = {','\n};')+'\n};',
    section('  function compare(k,old){','  function scan(){')].join('\n'),env);
  const check=env.compare('recurring',[{...saved,id:undefined},{...saved,intervall:'taeglich'},{...saved,bezeichnung:'Lift'}]);
  assert.equal(check.count,1);
  assert.equal(check.conflicts,1);
  assert.deepEqual(check.out[0],saved);
  assert.equal(check.out[1].bezeichnung,'Lift');
  assert.notEqual(check.out[1].id,saved.id);
});

test('38 · Die wiederkehrende Arbeit trägt die für die Uhr erforderliche Zuteilung',()=>{
  const env={nextId:()=>1};
  execute([code('maDatumGueltig'),code('naechsteDatum'),code('wkTermin'),code('wkPlan'),
    section('const INTERVALL_OPTS_LABEL = {','\n};')+'\n};'].join('\n'),env);
  const w={id:1,bezeichnung:'Kompressor',mech:'Pascal Runser',intervall:'taeglich',naechsteFaelligkeit:'2026-12-24'};
  const [job]=env.wkPlan([w],[],'2026-12-24').jobs;
  assert.equal(job.mechanikerName,w.mech);
  assert.equal(job.internMech,w.mech);
  assert.equal(job.wiederkehrendId,w.id);
});

test('18 · Trotz belegter Maschine bleiben sechs spätere, freie Vorschläge wählbar',()=>{
  const worker={id:1,vorname:'Lara',nachname:'Neu'},db={auftraege:[]};
  const context={db,loadMechKap:()=>({'Lara Neu':{tage:{1:8,2:8,3:8}}}),maAktivAm:()=>true,
    getSchweizFeiertage:()=>({}),isoDate:i=>new Date(Date.UTC(2027,0,3+i)).toISOString().slice(0,10)};
  functions('wpPositiveHours wpWerkstatt wpPersonHours tmMounting tmWindow tmConflict mechIstArbeitsauftrag rlArrival timeToMin',context);
  execute(section('const ahBooking=(()=>{','// Es wird keine Bestellung ausgelöst.')+'\nthis.api=ahBooking;',context);
  const days=['2027-01-04','2027-01-05','2027-01-06'];
  for(const datum of days)for(const ankunft of ['07:30','13:00'])
    db.auftraege.push({id:10+db.auftraege.length,fahrzeugId:8,status:'geplant',datum,ankunft,geplantH:1,mechanikerName:'Andere Person',beschreibung:'Reifenmontage'});
  const job={id:1,fahrzeugId:2,status:'geplant',beschreibung:'Reifenwechsel'};
  const blocked=[],free=context.api.options(job,worker,1,days[0],blocked);
  assert.equal(blocked.length,1);
  assert.equal(blocked[0].at,days[0]+' 07:30');
  assert.deepEqual(Array.from(free,s=>s.at),days.flatMap(d=>[d+' 08:30',d+' 14:00']));
  assert.equal(context.api.options({...job,beschreibung:'Radwechsel'},worker,1,days[0])[0].at,days[0]+' 07:30');
});

test('24 · Ein geleerter Vorschlag bleibt bis zum nächsten durchgeführten Service leer',()=>{
 const job={id:77,kundeId:1,fahrzeugId:2,datum:'2026-09-10',beschreibung:'Service',status:'erledigt'};
 const db={fahrzeuge:[{id:2,kundeId:1}],auftraege:[{...job,id:66,datum:'2025-09-10'},job]};
 let raw='{}';
 const c=functions('fzServiceStand loadFzDetail saveFzDetail',{db,FZ_DETAIL_STORAGE:'details',
   ahStorage:{getItem:()=>raw,setItem:(k,v)=>{raw=v}}});
 const read=()=>c.loadFzDetail(2);
 assert.equal(read().naechsterService,'2027-09-10');
 c.saveFzDetail(2,{...read(),naechsterService:'',serviceManuell:true});
 assert.equal(read().naechsterService,'');
 c.saveFzDetail(2,{...read(),bemerkungen:'Kunde meldet sich'});
 assert.equal(read().naechsterService,'');
 assert.equal(read().serviceHistorie.length,2);
 const next={...job,id:88,datum:'2027-02-03'};
 db.auftraege.push(next);
 assert.equal(read().naechsterService,'2028-02-03');
 next.status='storniert';
 assert.equal(read().naechsterService,'');
 c.saveFzDetail(2,{...read(),naechsterService:'2027-12-02',serviceManuell:true});
 assert.equal(read().naechsterService,'2027-12-02');
});
