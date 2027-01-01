const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const html=require('node:fs').readFileSync(require.resolve('../index.html'),'utf8');
const {split,learn}=vm.runInNewContext(html.split('// L5-WORK-START')[1].split('// L5-WORK-END')[0]+'\n;({split:workSplit,learn:l5Work})');
const minute=60000,at=Date.parse('2026-12-01T08:00:00Z'),end=at+90*minute;
const from=m=>new Date(at+m*minute).toISOString();
const stamp={id:5,mechanikerId:1,mechanikerName:'Testperson',start:from(0),stop:from(90)};
const job=()=>({id:1,kundeId:1,fahrzeugId:1,beschreibung:'Bremsen vorne',zeiterfassung:[{...stamp}]});
const read=(a,now=end)=>split.read(a,'id:1',now);
const light={name:'Licht',ms:30*minute};

test('Nachträgliche Aufteilung, Korrektur und Rücknahme verändern keinen Stempel',()=>{
 const a=job(),before=structuredClone(a.zeiterfassung);
 a.zeitAufteilung=split.assign(a,read(a),[light]);
 assert.equal(read(a).main,60*minute);
 a.zeitAufteilung=split.assign(a,read(a),[light,{name:'Öl',ms:10*minute}]);
 assert.equal(read(a).main,50*minute);
 a.zeitAufteilung=split.assign(a,read(a),[]);
 assert.equal(read(a).main,90*minute);
 assert.deepEqual(a.zeiterfassung,before);
});
test('Licht starten, neu laden, zurück zu den Bremsen · nur eine Uhr',()=>{
 const a=job();delete a.zeiterfassung[0].stop;
 a.zeitAufteilung=split.assign(a,read(a,at+30*minute),[],{ab:at+30*minute,name:'Licht'});
 const b=JSON.parse(JSON.stringify(a));
 const mid=read(b,at+60*minute);
 assert.equal(mid.active.ms,30*minute);
 b.zeitAufteilung=split.assign(b,mid,mid.parts);
 assert.equal(read(b).main,60*minute);
 assert.equal(read(b).active,null);assert.equal(b.zeiterfassung.length,1);
});
test('Pause begrenzt Zusatzzeit. Neue Sitzung beginnt mit Hauptarbeit. Übergabe bleibt personengebunden',()=>{
 const a=job();delete a.zeiterfassung[0].stop;
 a.zeitAufteilung=split.assign(a,read(a,at+30*minute),[],{ab:at+30*minute,name:'Licht'});
 a.zeiterfassung[0].stop=from(45);
 a.zeiterfassung.push({...stamp,id:6,start:from(60)});
 assert.equal(read(a).main,60*minute);assert.equal(read(a).total,75*minute);
 assert.equal(read(a).active,null);assert.equal(read(a).parts[0].ms,15*minute);
 a.zeiterfassung.push({...stamp,id:7,mechanikerId:2,start:from(91),stop:from(101)});
 const other=split.read(a,'id:2',end+11*minute);
 assert.equal(other.total,10*minute);assert.equal(other.parts.length,0);
 a.zeitAufteilung=split.assign(a,other,[{name:'Öl',ms:minute}]);
 assert.equal(read(a).main,60*minute);assert.equal(a.zeitAufteilung.length,2);
});
test('Fremde Aufträge, unklare Zeiten und veraltete Zuordnungen nicht verwenden',()=>{
 for(const ms of [0,-1,NaN,91*minute,1.5])assert.equal(split.assign(job(),read(job()),[{name:'Licht',ms}]),null);
 for(const change of [a=>a.id++,a=>a.fahrzeugId++,a=>a.zeiterfassung[0].id++,a=>a.zeiterfassung[0].stop=from(83),
   a=>a.zeiterfassung.push({...stamp}),a=>a.zeitAufteilung[0].teile[0].ms=91*minute,a=>a.zeitAufteilung.push(a.zeitAufteilung[0])]){
   const a=job();a.zeitAufteilung=split.assign(a,read(a),[{...light}]);change(a);assert.equal(read(a),null,String(change));
 }
});
test('Kurze Spracheingaben, Wortzahlen, andere Sprachen und eindeutige Zweiteilung',()=>{
 for(const text of ['Licht 30','30 Minuten Licht','Licht dreissig Minuten','eine halbe Stunde Licht',
   '30 Minuten für die Beleuchtung','Luci trenta minuti','Éclairage trente minutes','Lights thirty minutes',
   '60 Minuten Bremsen, 30 Minuten Licht','Licht 30, Bremsen 60','30']){
   const v=split.speech(text,'Bremsen vorne',90);
   assert.equal(v?.minutes,30,text);
   if(/licht/i.test(text))assert.equal(v.name,'Licht',text);
 }
 for(const text of ['0','Licht 93','Licht 30 oder 40','90 Minuten, 30 Licht','30 Licht 60 Öl','Licht -30','1:30 Uhr',
  'Bremsen 65 Licht 30','1.5 Stunden','20 Sekunden','nein 30','Licht']){
   assert.equal(split.speech(text,'Bremsen vorne',90),null,text);
 }
});
test('Lernwert 60 statt 90, auch bei separat aufgeführtem Licht. Nur Bremsen für den Rechnungsvergleich',()=>{
 const car={id:1,kundeId:1,marke:'Test',modell:'Beispiel'},db={kunden:[{id:1}],fahrzeuge:[car],auftraege:[],rechnungen:[]};
 for(let i=1;i<=5;i++){
   const a={...job(),id:i,status:'fakturiert',datum:'2026-12-0'+i};
   const s=a.zeiterfassung[0];s.start=a.datum+'T08:00:00Z';s.stop=a.datum+'T09:30:00Z';
   a.zeitAufteilung=split.assign(a,read(a,Date.parse(s.stop)),[{...light}]);a.mechNotizen='Zusatzarbeit Licht';
   a.positionen=[{typ:'arbeit',beschreibung:'Licht',einheit:'min',menge:30},{typ:'arbeit',beschreibung:a.beschreibung,einheit:'h',menge:1}];
   db.auftraege.push(a);db.rechnungen.push({id:i,auftragId:i,kundeId:1,datum:a.datum,status:'bezahlt',positionen:structuredClone(a.positionen)});
 }
 const run=()=>learn.build({db,garage:'test',admin:true,today:'2026-12-20',now:Date.parse('2026-12-20'),planning:true,billsReady:true}).planning;
 const s=learn.estimate(run(),car,'Bremsen vorne',1);
 assert.equal(s.typical,60);assert.equal(s.minutes,65);
 assert.equal(learn.comparison(s.rows,'bill').delta,0);
 db.auftraege[0].zeitAufteilung[0].teile[0].ms=96*minute;
 assert.equal(run().length,4);
});

test('Nachgetragene Dauer zählt separat, überlappende echte Stempel bleiben gesperrt',()=>{
 const a=job();
 a.zeiterfassung.push({...stamp,id:6,manuell:true,start:from(65),stop:from(95)});
 const state=read(a,end+5*minute);
 assert.equal(state.total,120*minute);
 a.zeitAufteilung=split.assign(a,state,[light]);
 assert.equal(read(a,end+5*minute).main,90*minute);
 a.zeiterfassung[1].manuell=false;
 assert.equal(read(a,end+5*minute),null);
});
