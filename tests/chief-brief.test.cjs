const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
const part=name=>{
  const start=html.indexOf('// G4-'+name+'-START'),end=html.indexOf('// G4-'+name+'-END');
  assert.ok(start>0&&end>start);
  return html.slice(start,end);
};
const {clock,intent,combine,answer,summary}=vm.runInNewContext([part('REPORTS'),part('BRIEF'),'g4Brief'].join('\n'));
const card=(kind,level='normal',text='Aktuell',properties={})=>({kind,title:kind,text,level,items:[],detail:'',...properties});
const now=clock(new Date('2026-12-20T06:15:00Z'));
const base=()=>({clock:now,work:{urgent:[],workshop:[card('today')],future:[]},finance:[card('open')],sales:[],entries:[]});

test('07.15 Uhr in Zürich gilt auch bei Winterzeit, Sommerzeit und gleichzeitigen Berichten',()=>{
  for(const d of ['2026-12-20T06:15:00Z','2027-03-28T05:15:00Z','2027-10-31T06:15:00Z','2027-04-30T05:15:00Z']){
    const at=new Date(d),before=clock(new Date(+at-1)),after=clock(at);
    assert.equal(before.preview,true);
    assert.equal(before.due.length,0);
    assert.equal(after.now,'07:15');
    assert.equal(after.preview,false);
    assert.equal(after.today,d.slice(0,10));
  }
  assert.deepEqual(Array.from(clock(new Date('2027-04-30T05:15:00Z')).due),['week','month']);
  assert.equal(clock(new Date('2027-04-30T22:00:00Z')).today,'2027-05-01');
  assert.equal(clock(new Date('2027-04-30T22:00:00Z')).month.interim,false);
});
test('Kugel zeigt den dringendsten Zustand unabhängig von der Reihenfolge',()=>{
  const data=base();
  assert.equal(combine(data).level,'normal');
  data.work.future=[card('service','chance')];
  assert.equal(combine(data).level,'chance');
  data.finance.push(card('unbilled','attention'));
  assert.equal(combine(data).level,'attention');
  data.work.urgent.push(card('parts','urgent'));
  const c=combine(data);
  assert.equal(c.level,'urgent');
  assert.equal(c.lead.kind,'parts');
  assert.equal(c.groups.finance[0].kind,'unbilled');
  assert.equal(data.finance[0].kind,'open');
});
test('Alle sechs Geschäftsfragen und Nachfragen landen in der richtigen Auswertung',()=>{
  for(const [phrase,id] of [
    ['Guten Morgen Autohelfer. Was muss ich heute wissen?','today'],
    ['Wo verlieren wir momentan Geld?','loss'],
    ['Was würde ich heute übersehen?','urgent'],
    ['Wie kann ich nächste Woche die Werkstatt füllen?','fill'],
    ['Welchen Kunden sollte ich heute persönlich anrufen?','calls'],
    ['Wie steht meine Garage im Vergleich zum letzten Monat da?','current'],
    ['Was haben wir für Prioritäten?','memory'],['Was hast Du Dir gemerkt?','memory'],
    ['Merke dir, die Marge prüfen','remember'],['Monatsanalyse','month'],['Wochenbericht','week']
  ])assert.equal(intent(phrase),id,phrase);
  assert.equal(intent('Warum?','loss'),'more');
  assert.equal(intent('Wer genau?','calls'),'more');
  assert.equal(intent('Wer genau?'),'');
});
test('Vorhandene Sprachbefehle behalten die Zuständigkeit für Termine, Diktate, Rückrufe und Cockpit',()=>{
  for(const phrase of ['Anruf 061 000 00 00 Geschäftsführer will Rückruf','Werkstattauslastung',
    'Rückruf für den Geschäftsführer','Wie geht es mit dem Unterhalt meines Autos weiter?',
    'Wann sind nächste Woche 5 Stunden frei?','Wen soll ich zurückrufen?','Freie Stunden nächsten Freitag',
    'Wo ist meine Rechnung?','Zeige mir den Verkaufsradar','Wer sucht einen Kodiaq?','Termin für Montag Geschäftsführer',
    'Notiz Geschäftsführer informieren','WhatsApp an den Geschäftsführer','Wie viele Autos muss ich verkaufen?'])
    assert.equal(intent(phrase),'',phrase);
});
test('Bestätigte Vorgaben sind bereichsbezogen, einzeln ansprechbar und nach Abschluss ausgeblendet',()=>{
  const data=base();
  const first={type:'goal',area:'finance',id:'1',due:'',text:'Marge verbessern',confirmedOn:'2026-12-18',done:false};
  data.entries=[first,{...first,id:'2',text:'Ausgaben überprüfen'},{...first,id:'3',text:'Abgeschlossen',done:true},
    {...first,id:'4',text:'Hebebühne prüfen',type:'priority',area:'workshop',due:now.today}];
  const model=combine(data);
  assert.equal(model.level,'attention');
  assert.equal(model.urgent[0].id,'4');
  assert.match(answer(model,'finance/memory/2').text,/Ausgaben überprüfen/);
  assert.doesNotMatch(answer(model,'finance/memory/2').text,/Marge|Abgeschlossen/);
  assert.match(answer(model,'loss').text,/Marge verbessern/);
  assert.doesNotMatch(answer(model,'memory').text,/Abgeschlossen/);
  assert.equal(answer(model,'remember').tab,'memory');
});
test('Konkrete Vorschläge verwenden nur bestätigte Planzeit und stellen die Telefonfreigabe klar',()=>{
  const data=base();
  data.sales=[card('calls','attention','Verkauf',{items:[{label:'Testperson',detail:'Heute · Angebot prüfen'}]})];
  data.work.workshop.push(card('nextWeek','normal','Nächste Woche 13 h frei.',{free:13,items:[
    {free:2,label:'Mo 2 h'},{free:5,label:'Di 5 h'},{free:6,label:'Mi 6 h'},{free:null,label:'Dauer offen'}]}));
  const model=combine(data);
  assert.match(model.fill,/Mi 6 h.*Di 5 h/);
  assert.doesNotMatch(model.fill,/Mo 2 h|Dauer offen/);
  assert.match(summary('sales',model.groups.sales),/Testperson.*Telefonfreigabe prüfen\./);
  assert.match(answer(model,'today').text,/Telefonfreigabe prüfen\./);
  data.work.workshop[1].free=null;
  assert.doesNotMatch(combine(data).fill,/Mi 6 h/);
});
