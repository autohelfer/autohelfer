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
const {render,calculate,message}=vm.runInNewContext([
  section('function esc(s){','function today()'),
  section('// R3-ADVICE-START','// R3-ADVICE-END'),
  'r3Advice'
].join('\n'));

function fixture(){
  return {
    row:{key:'a:1',vkey:'v:3',name:'Eva Muster',k:{id:1,vorname:'Eva',nachname:'Muster'},car:'VW Tiguan',
      p:{wish:true,tone:'du',model:'Kodiaq',messageLang:'de',wa:{state:'ok'}},ok:{wa:true},dest:{wa:'41790000001'}},
    offer:{kind:'virtual',status:'active',key:'a:radar.virtual.17',rev:1,ownerId:5,confirmed:true,excluded:[5,6],
      marke:'Skoda',modell:'Kodiaq',year:2022,km:31500,price:36500,
      source:'Peter Beispiel',identity:'BL 12345',vin:'VF_SECRET',email:'privat@example.test',margin:3177},
    forecast:{data:{ok:true,conflict:false},budget:{m12:3210,m24:6420,source:'Zwei Vorjahre'}},
    garageName:'Testgarage',state:{},canWa:true
  };
}

test('Eintausch trennt Vorbereitung, Nebenkosten, Reserve und gewünschten Beitrag vom Verkaufspreis',()=>{
  const values={sale:'19’800.50',prep:'1 600',other:584.55,target:"2'100,95"};
  assert.match(calculate('trade',values),/CHF 15[’']515\.00|CHF 15[’']515$/);
  assert.match(calculate('trade',{...values,other:584.50}),/CHF 15[’']515\.05/);
  assert.match(calculate('trade',{...values,sale:4200}),/fehlen CHF 85/);
  for(const sale of [-100,Infinity,{},'1e3','1.22.3','99.999','1’00','11’222’333']){
    assert.match(calculate('trade',{...values,sale}),/prüfen/);
  }
  assert.match(calculate('trade',{...values,target:''}),/Alle Beträge/);
});

test('Vergleich über 24 Monate rechnet beide Restwerte und den heutigen Eintausch genau einmal',()=>{
  const base={repair:1200,keep:1800,value:5000,price:20000,trade:8000,newCost:2000,resale:13000};
  assert.match(calculate('compare',base),/Behalten.*3[’']000/);
  assert.match(calculate('compare',{...base,repair:4200}),/gleich/);
  assert.match(calculate('compare',{...base,repair:4200.01}),/Wechseln.*0\.01/);
  assert.match(calculate('compare',{...base,keep:''}),/Alle Beträge/);
  assert.match(calculate('compare',{...base,newCost:'0',trade:'-1'}),/prüfen/);
  assert.match(calculate('compare',{...base,newCost:'0'}),/Behalten.*1[’']000/);
});

test('Persönliche Offerte bleibt getrennt von Verkäuferdaten, internen Kalkulationen und Unterhaltsprognose',()=>{
  const input=fixture();
  const page=render(input);
  assert.match(page,/3[’']210/);
  assert.match(page,/6[’']420/);
  assert.match(page,/data-r3-field="price" value="36500"/);
  assert.match(page,/data-r3-draft/);
  assert.match(page,/data-ix="r3-wa"/);
  const expected=input.state.draft;
  assert.match(expected,/Hallo Eva\n\nFür dich/);
  assert.match(expected,/Skoda Kodiaq.*2022.*31[’']500 km.*CHF 36[’']500/);
  assert.match(expected,/Testgarage/);
  assert.doesNotMatch(expected,/Peter|Beispiel|BL 12345|VF_SECRET|privat|3177|3[’']210|6[’']420|Marge|Kalkulation/);
  Object.assign(input.state.values,{sale:12030,prep:270,other:100,target:1000,price:10000,trade:6000});
  render(input);
  assert.equal(input.state.draft,expected);
  input.forecast.data.conflict=true;
  assert.doesNotMatch(render(input),/3[’']210/);
});

test('Gesperrter Kontakt erlaubt nur interne Vorbereitung. Falsche Zuordnung und Eigenangebot sperren die Karte.',()=>{
  for(const action of [x=>x.canWa=false,x=>x.row.pause='Kontaktpause',x=>x.row.p.wa.state='stop',
    x=>x.row.dest.wa='',x=>x.row.ok.wa=false]){
    const input=fixture();
    render(input);action(input);
    const page=render(input);
    assert.doesNotMatch(page,/data-r3-draft|data-ix="r3-wa"|wa\.me|Peter|VF_SECRET|417900/);
    assert.match(page,/Persönliche Offerte · intern/);
    assert.match(page,/Skoda Kodiaq.*CHF 36(?:[’']|&#39;)500/);
    assert.equal(input.state.draft,'');
  }
  for(const action of [x=>x.row.conflict=true,x=>x.row.k.id=6,x=>x.offer.ownerId=1,x=>x.offer.status='sold',x=>x.offer.confirmed=false]){
    const input=fixture();render(input);action(input);
    assert.match(render(input),/Zuordnung prüfen/);
    assert.equal(input.state.draft,'');
    assert.doesNotMatch(render(input),/Kodiaq|data-r3-draft|data-ix="r3-wa"/);
  }
});

test('Anrede und Sprache folgen dem Profil. Bei einem Wechsel von Empfänger oder Angebot werden Eingaben verworfen.',()=>{
  const input=fixture();
  render(input);
  input.state.draft='Entwurf A';
  input.state.values.sale=17000;
  render(input);
  assert.equal(input.state.draft,'Entwurf A');
  input.row.dest.wa='41790000002';render(input);
  assert.notEqual(input.state.draft,'Entwurf A');
  assert.equal(input.state.values.sale,undefined);
  input.row.p.tone='sie';render(input);
  assert.match(input.state.draft,/Grüezi Eva Muster\n\nFür Sie/);
  input.row.p.messageLang='fr';render(input);
  assert.match(input.state.draft,/Bonjour.*\n\nVoici.*votre recherche/);
  input.row.p.messageLang='it';render(input);
  assert.match(input.state.draft,/Buongiorno.*\n\nEcco una proposta/);
  input.offer=null;render(input);
  assert.match(input.state.draft,/Quali dotazioni/);
  assert.doesNotMatch(input.state.draft,/Kodiaq|CHF/);
  input.row.p.messageLang='de';input.row.p.wish=false;input.row.signals={major:true};
  assert.match(render(input),/anstehenden Arbeiten/);
  assert.match(input.state.draft,/Reparatur oder ein Fahrzeugwechsel/);
});

test('Entwurf ist maskiert und gibt einen vollständigen Text mit Abmeldemöglichkeit ohne Versand zurück',()=>{
  const input=fixture();
  input.offer.modell='</textarea><script>42</script>';
  const page=render(input);
  assert.match(page,/&lt;script&gt;/);
  assert.doesNotMatch(page,/<script>|wa\.me/);
  for(const lang of ['de','it','fr']){
    const complete=message('  Test  ',lang);
    assert.match(complete,/^Test\n\n.*STOP/);
    assert.equal(message(complete,lang),complete);
  }
  for(const text of ['',' ',null,'{Name}','a'.repeat(1201)])assert.equal(message(text,'de'),'');
});
