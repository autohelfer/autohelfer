const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
function section(start,end){
  const from=html.indexOf(start),to=html.indexOf(end,from);
  assert.ok(from>=0&&to>from,'Produktiver Quellabschnitt fehlt: '+start);
  return html.slice(from,to);
}
const source=section('let _mfsSpeechLang', 'function mfsOpen(')+'\n'+
  section('function mfsSpeechScope(a)', '// ============================================================')+'\n'+
  section('function mfsSaveNotiz()', '// Digitaler Reifenwechsel');
function fixture(){
  const classes=new Set(),attrs=new Map(),records=[],toasts=[],events={};
  let field={value:'Bisherige Notiz',isConnected:true,focus(){this.focused=true;}},saved=0,fail=false;
  const btn={classList:{add:c=>classes.add(c),remove:c=>classes.delete(c)},setAttribute:(k,v)=>attrs.set(k,v),textContent:''};
  const status={textContent:'',isConnected:true},fullscreen={classList:{contains:()=>true}};
  class Recognition{
    start(){records.push(this);if(this.throwStart)throw Error('Gesperrt');}
    abort(){this.aborted=true;this.onend?.();}
  }
  const jobs=[1,2].map(id=>({id,kundeId:1,fahrzeugId:id,mechanikerName:'Test Mechanik',mechNotizen:id===1?'Bisherige Notiz':'Zweiter Auftrag',updatedAt:'vorher'}));
  const context=vm.createContext({
    window:{SpeechRecognition:Recognition,addEventListener:(name,fn)=>events[name]=fn},CURRENT_PROFILE:{rolle:'mechaniker'},
    AH_SYNC:{epoch:1,garage:'testgarage',actor:'test-actor'},_mfsAuftragId:1,db:{auftraege:jobs},
    document:{addEventListener:(name,fn)=>events[name]=fn,getElementById:id=>({'mfs-notiz':field,'mfs-mic-btn':btn,'mfs-voice-status':status,'mech-fullscreen':fullscreen}[id]),querySelector:()=>null},
    mechArbeitsIdentitaet:()=>({name:'Test Mechanik'}),mechIdentitaet:name=>({name}),
    mechGleicherMechaniker:(a,b)=>a.name===b.name,
    saveDb(){saved++;return !fail;},showToast:(...args)=>toasts.push(args),Date,Map,JSON,
  });
  vm.runInContext(source,context);
  function event(text,final=true){const r=[{transcript:text}];r.isFinal=final;return {resultIndex:0,results:[r]};}
  return {context,jobs,records,btn,attrs,status,toasts,events,get field(){return field;},get saves(){return saved;},
    event,replaceField(value='Zweiter Auftrag'){field={value,isConnected:true,focus(){}};},failSave(){fail=true;}};
}

test('Erkennung ist ein korrigierbarer Entwurf ohne Schreibvorgang; Wiederholung verdoppelt nichts',()=>{
  const f=fixture(),c=f.context;
  c.mfsSpeechStart();const rec=f.records[0];
  assert.equal(rec.lang,'de-CH');assert.equal(f.attrs.get('aria-pressed'),'true');
  rec.onresult(f.event('Bremsen vorne',false));
  assert.equal(f.field.value,'Bisherige Notiz Bremsen vorne');
  rec.onresult(f.event('Bremsen vorne ersetzen'));
  rec.onresult(f.event('Bremsen vorne ersetzen'));
  assert.equal(f.field.value,'Bisherige Notiz Bremsen vorne ersetzen');
  assert.equal(f.jobs[0].mechNotizen,'Bisherige Notiz');assert.equal(f.saves,0);
  c.mfsSpeechStop();assert.ok(rec.aborted);assert.equal(rec.onresult,null);
  assert.equal(f.field.value,'Bisherige Notiz Bremsen vorne ersetzen');
  assert.equal(f.attrs.get('aria-pressed'),'false');
  f.field.value='Bisherige Notiz Bremsen hinten ersetzen';
  c.mfsSaveNotiz();
  assert.equal(f.jobs[0].mechNotizen,f.field.value);assert.equal(f.saves,1);
  assert.equal(f.field.mfsVoiceDraft,undefined);
});

test('Gesicherter verspäteter Callback schreibt nach Abbruch oder neuem Diktat nichts',()=>{
  const f=fixture(),c=f.context;c.mfsSpeechStart();
  const old=f.records[0],late=old.onresult,oldEnd=old.onend;
  c.mfsSpeechStop();late(f.event('Verspätet'));
  assert.equal(f.field.value,'Bisherige Notiz');
  c.mfsSpeechStart();const active=f.records[1];oldEnd();
  active.onresult(f.event('Aktueller Text'));
  assert.equal(f.field.value,'Bisherige Notiz Aktueller Text');assert.equal(f.saves,0);
});

for(const [label,change] of [
  ['Auftragswechsel',c=>{c._mfsAuftragId=2;}],
  ['Fahrzeugwechsel',c=>{c.db.auftraege[0].fahrzeugId=99;}],
  ['Betriebswechsel',c=>{c.AH_SYNC.epoch++;}],
  ['Garagenwechsel',c=>{c.AH_SYNC.garage='andere-garage';}],
  ['Benutzerwechsel',c=>{c.AH_SYNC.actor='anderer-actor';}],
  ['Rollenwechsel',c=>{c.CURRENT_PROFILE.rolle='gast';}],
  ['Neue Zuteilung',c=>{c.db.auftraege[0].mechanikerName='Andere Person';}],
])test(label+' verwirft eine verspätete Antwort',()=>{
  const f=fixture(),c=f.context;c.mfsSpeechStart();const late=f.records[0].onresult;
  change(c);late(f.event('Falsche Zuordnung'));
  assert.equal(f.field.value,'Bisherige Notiz');assert.equal(f.saves,0);
  assert.equal(f.jobs[0].mechNotizen,'Bisherige Notiz');
});

test('Ersetztes Notizfeld und eine Tastaturkorrektur haben Vorrang vor Erkennung',()=>{
  const f=fixture(),c=f.context;c.mfsSpeechStart();let late=f.records[0].onresult;
  f.replaceField();late(f.event('Alter Text'));assert.equal(f.field.value,'Zweiter Auftrag');
  c.mfsSpeechStart();late=f.records[1].onresult;
  f.field.value='Bewusste Korrektur';late(f.event('Späte Erkennung'));
  assert.equal(f.field.value,'Bewusste Korrektur');assert.ok(f.records[1].aborted);assert.equal(f.saves,0);
});

test('Entwurf überlebt Aufnahmeabbruch und gehört nur zum selben Auftrag und derselben Sitzung',()=>{
  const f=fixture(),c=f.context;c.mfsSpeechStart();f.records[0].onresult(f.event('Befund'));
  c.mfsSpeechStop();
  assert.equal(c.mfsSpeechDraft(f.jobs[0]).value,'Bisherige Notiz Befund');
  assert.equal(c.mfsSpeechDraft(f.jobs[1]),undefined);
  c.AH_SYNC.epoch++;
  assert.equal(c.mfsSpeechDraft(f.jobs[0]),undefined);
  c.mfsSaveNotiz();assert.equal(f.saves,0);assert.ok(f.toasts.length);
});

test('Zwischenzeitliche Änderung verhindert Überschreiben; Speicherfehler erhält den Entwurf',()=>{
  const f=fixture(),c=f.context;c.mfsSpeechStart();f.records[0].onresult(f.event('Befund'));
  f.jobs[0].mechNotizen='Notiz vom zweiten Gerät';
  c.mfsSaveNotiz();assert.equal(f.saves,0);assert.equal(f.jobs[0].mechNotizen,'Notiz vom zweiten Gerät');
  assert.equal(f.field.value,'Bisherige Notiz Befund');
  f.jobs[0].mechNotizen='Bisherige Notiz';f.failSave();c.mfsSaveNotiz();
  assert.equal(f.saves,1);assert.equal(f.jobs[0].mechNotizen,'Bisherige Notiz');assert.ok(f.field.mfsVoiceDraft);
});

test('Ohne Spracherkennung oder mit verweigertem Mikrofon bleibt direkte Texteingabe möglich',()=>{
  const f=fixture(),c=f.context;delete c.window.SpeechRecognition;c.mfsSpeechStart();
  assert.match(f.status.textContent,/Notiz direkt eingeben/);assert.ok(f.field.focused);assert.equal(f.saves,0);
  c.window.SpeechRecognition=class{start(){}abort(){}};c.mfsSpeechStart();
  vm.runInContext("_mfsSpeechObj.onerror({error:'not-allowed'})",c);
  assert.match(f.status.textContent,/Mikrofon gesperrt/);assert.equal(f.field.value,'Bisherige Notiz');
});


test('Verlassen der Seite beendet die Aufnahme; ein Startfehler bietet das Notizfeld an',()=>{
  const f=fixture(),c=f.context;c.mfsSpeechStart();
  f.events.pagehide();assert.ok(f.records[0].aborted);assert.equal(f.records[0].onresult,null);
  c.window.SpeechRecognition=class{start(){throw Error('Start gesperrt');}abort(){}};
  c.mfsSpeechStart();assert.match(f.status.textContent,/Aufnahme nicht gestartet/);assert.ok(f.field.focused);
  c.window.SpeechRecognition=class{constructor(){throw Error('Nicht verfügbar');}};
  c.mfsSpeechStart();assert.match(f.status.textContent,/Notiz direkt eingeben/);
});
