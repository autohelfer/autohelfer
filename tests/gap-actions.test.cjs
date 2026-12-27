const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const code=require('node:fs').readFileSync(require.resolve('../lib/gap-actions.js'),'utf8');
const slot={day:'2027-01-07',start:'13:00',staff:'Testkraft',minutes:180};
function setup(){
  const k={id:2,mobile:'079 000 00 00',anrede:'Herr',vorname:'Jan',nachname:'Testname'};
  const f={id:4,kundeId:2,marke:'Marke',modell:'Beispiel',kennzeichen:'Internes Kennzeichen'};
  const mobile='41790000000',opened=[],records=[];
  const env={AH_SYNC:{phase:'ready',epoch:1,actor:'a',garage:'g',outbox:[]},CURRENT_PROFILE:{aktiv:true},
    ahStorage:{live:false},ahSettings:{manager:()=>true},_mechMode:false,rlArrival:x=>x,
    stTireOwner:()=>true,ahSyncNow:()=>0,garageClock:()=>({day:'2027-01-05'}),maDatumGueltig:()=>true,
    db:{kunden:[k],fahrzeuge:[f],auftraege:[]},FIRMA:{name:'Werkstatt Beispiel'},
    ahGapSlots:{fits:()=>true},ahSales:{allowed:()=>true,contact:k=>({wa:k.mobile===mobile||k.mobile==='079 000 00 00'?mobile:''})},
    ahContact:{handoff:async(input,proof)=>{
      records.push({input,proof});
      return {id:'test',channel:'wa',dest:mobile,text:input.text};
    },confirm:async t=>records.push({confirmation:t.id})},
    loadReifenlager:()=>[{id:17,kundeId:2,fahrzeugId:4}],window:{confirm:()=>true,location:{},
      open:()=>({closed:false,close(){this.closed=true;},location:{replace:u=>opened.push(u)}})}};
  vm.runInNewContext(code,env);
  const c={key:'service1',customerId:2,vehicleId:4,minutes:120,kind:'service',title:'Nur intern',phone:true,
    due:'2027-01-08',dueId:'f',proposalId:'p',wa:true,profile:{},contacts:{proposals:[{id:'p',customer:2,
      vehicle:4,channel:'wa',purpose:'appointment_invite',topic:'service',due:'2027-01-08',dueId:'f',status:'proposal'}]}};
  const api=env.ahGapActions;
  const review={valid:()=>true,reviewed:true,text:api.preview(c,slot).text,expectedDest:mobile,refresh:async()=>c};
  return {api,c,review,records,opened,env,mobile};
}
test('Vorschau nutzt Sprache und Anrede, ohne Kennzeichen, Planer oder interne Notizen',()=>{
  const {api,c,opened,records}=setup();
  const de=api.preview(c,slot);
  assert.match(de.text,/^Guten Tag Herr Testname\n\nBei Ihrem Marke Beispiel steht der Service an\./);
  assert.match(de.text,/Donnerstag.+13\.00 Uhr/);
  assert.doesNotMatch(de.text,/Intern|Testkraft/i);
  c.profile={tone:'du',messageLang:'it'};
  assert.match(api.preview(c,slot).text,/^Ciao Jan[\s\S]*Ti andrebbe bene/);
  c.profile={messageLang:'fr'};
  assert.match(api.preview(c,slot).text,/^Bonjour Jan Testname[\s\S]*13 h 00/);
  assert.deepEqual([opened,records],[[],[]]);
});
test('Serviceeinladung nutzt den zentralen Anlass, Kontakt zählt erst nach separater Bestätigung',async()=>{
  const {api,c,review,records,opened}=setup();
  const ticket=await api.whatsapp(c,slot,review);
  assert.equal(records.length,1);
  assert.equal(records[0].input.purpose,'appointment_invite');
  assert.equal(records[0].input.dueId,c.dueId);
  assert.equal(records[0].proof.expectedDest,review.expectedDest);
  assert.equal(opened[0],'https://wa.me/'+review.expectedDest+'?text='+encodeURIComponent(review.text));
  await api.confirm(ticket);
  assert.equal(records[1].confirmation,'test');
  await assert.rejects(api.confirm(ticket));
});
test('Sperren, offene Entwürfe, Doppelnummer und fehlende Prüfung verhindern Übergabe',async()=>{
  const {api,c,review,records,env,mobile}=setup();
  await assert.rejects(api.whatsapp(c,slot,{...review,reviewed:false}));
  c.contacts.proposals[0].status='draft';
  assert.equal(api.preview(c,slot).wa,'');
  c.contacts.proposals[0].status='proposal';
  c.profiles={other:{data:{wa:{state:'stop',dest:mobile}}}};
  assert.equal(api.preview(c,slot).wa,'');
  delete c.profiles;
  env.db.kunden.push({id:8,mobile});
  assert.equal(api.preview(c,slot).phone,'');
  await assert.rejects(api.whatsapp(c,slot,review));
  assert.deepEqual(records,[]);
});
test('Nach Wechsel von Sitzung, Empfänger oder Belegung öffnet keine Nachricht',async()=>{
  for(const change of ['session','number','booking','text']){
    const {api,c,review,opened,env}=setup();
    review.refresh=async()=>{
      if(change==='session')env.AH_SYNC.epoch++;
      if(change==='number')env.db.kunden[0].mobile='';
      if(change==='booking')env.ahGapSlots.fits=()=>false;
      return c;
    };
    if(change==='text')env.ahContact.handoff=async()=>({id:'test',channel:'wa',dest:review.expectedDest,text:'anderer Text'});
    await assert.rejects(api.whatsapp(c,slot,review));
    assert.deepEqual(opened,[]);
  }
});
test('Telefon öffnet nur nach Rückfrage und aktueller Nummer',()=>{
  const {api,c,env}=setup(),phone=api.preview(c,slot).phone;
  assert.throws(()=>api.call(c,slot,'000'));
  env.window.confirm=()=>false;
  assert.equal(api.call(c,slot,phone),false);
  assert.equal(env.window.location.href,undefined);
  env.window.confirm=()=>true;
  api.call(c,slot,phone);
  assert.equal(env.window.location.href,'tel:'+phone);
});
test('Reifenanlass wird mit geprüftem Satz und gesonderter Marketingfreigabe übergeben',async()=>{
  const {api,c,review,records,mobile}=setup();
  Object.assign(c,{kind:'tire',setId:17});
  assert.equal(api.preview(c,slot).wa,'');
  c.profile.wa={state:'ok',dest:mobile};
  review.text=api.preview(c,slot).text;
  assert.match(review.text,/STOP/);
  await api.whatsapp(c,slot,review);
  assert.equal(records[0].proof.expectedSet.id,17);
  assert.equal(records[0].input.topic,'tire_damage');
  assert.equal(records[0].input.purpose,'marketing');
});
