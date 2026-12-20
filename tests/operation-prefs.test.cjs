const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
const src=html.split('// M51-PREFS-START')[1]?.split('// M51-PREFS-END')[0];
assert.ok(src?.includes('const m51Prefs='));
const api=vm.runInNewContext(src+'\nm51Prefs',{TextEncoder});
const plain=x=>JSON.parse(JSON.stringify(x));
const logo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const actor='12345678-0000-4000-a000-000000000001',garage='training';
const selected=['company','rates','templates','hours','display'];
const tage={1:8.5,2:8.5,3:8,4:8,5:7,6:0};
const ctx={admin:true,actor,garage,selected,
  g:{name:'Garage GmbH',uid:'CHE-999.999.999 MWST',logo,iban:'intern',wallee_payment_link:'intern',
    stundenansatz:173.50,mwstSatz:8.1,mwstPflichtig:true,zahlungsbedingungen:'30 Tage netto'},
  f:{name:'Garage',rechtsform:'GmbH',email:'team@example.org',qr_iban:'intern',bank:'intern',postfach:'intern',mahnung2_gebuehr:0},
  db:{kunden:[{nachname:'intern'}],fahrzeuge:[{vin:'intern'}],rechnungen:[{summe:54321}],wiederkehrend:[{mech:'intern'}],
    vorlagen:[{id:77,name:'Sichtprüfung',createdAt:'intern',beschreibung:'Neues Fahrzeug',
      punkte:[{text:'Vorderreifen',notiz:'intern',erledigt:true}]}],
    verbrauchsmaterial:[{id:91,bezeichnung:'Dichtung',preis:3.20,lager:'intern'}],
    _c:{a:898},_counters:{kat:99},lerndaten:{notes:'intern'}},
  plans:{intern:{tage,produktivitaet:91,abwesenheiten:['intern']}},
  theme:'dark',layout:{rev:17,pending:true,order:['week','calls','intern','week'],off:['calls','intern'],
    sizes:{week:'full',calls:'hacked',intern:'full'},notes:'intern'}};
function build(options={}){return plain(api.build({...ctx,...options}));}

test('Nur ausdrücklich gewählte Einstellungen und keine Betriebsdaten übernehmen',()=>{
  const original=structuredClone(ctx),p=build();
  assert.deepEqual(ctx,original);
  assert.deepEqual(build({selected:[]}),{});
  assert.deepEqual(build({selected:['company']}),{
    g:{name:'Garage GmbH',logo,uid:'CHE-999.999.999 MWST'},f:{name:'Garage',rechtsform:'GmbH',email:'team@example.org'}});
  assert.deepEqual(build({selected:['rates']}),{
    g:{stundenansatz:173.50,mwstSatz:8.1,mwstPflichtig:true},f:{mahnung2_gebuehr:0},materials:[{bezeichnung:'Dichtung',preis:3.20}]});
  assert.deepEqual(build({selected:['templates']}),{g:{zahlungsbedingungen:'30 Tage netto'},templates:[
    {name:'Sichtprüfung',beschreibung:'Neues Fahrzeug',punkte:[{text:'Vorderreifen'}]}]});
  assert.deepEqual(build({selected:['display']}),{owner:actor,theme:'dark',
    layout:{order:['week','calls'],off:['calls'],sizes:{week:'full',calls:'medium'}}});
  assert.deepEqual(build({selected:['hours']}),{hours:{tage}});
  assert.ok(!JSON.stringify(p).includes('intern'));
  assert.deepEqual(plain(api.clean(p)),p);
});

test('Bei fehlender Berechtigung oder manipulierten Übergaben nichts importieren',()=>{
  for(const patch of [{admin:false},{admin:'true'},{garage:'live-123'},{garage:''},{db:{garageId:'fremd'}},
    {g:{garage_id:'fremd'}},{selected:['templates','kunden']},{selected:null}])assert.equal(build(patch),null);
  const p=build();
  for(const patch of [{db:{}},{g:{iban:'intern'}},{f:{wallee_space_id:'intern'}},{hours:{tage,mechanikerName:'intern'}},
    {owner:'andere:person'},{layout:{...p.layout,rev:33}},{templates:[{...p.templates[0],id:66}]},
    {theme:'auto'},{g:{logo:'data:image/svg+xml;base64,dGVzdA=='}}]){
    assert.equal(api.clean({...p,...patch}),null);
  }
  assert.equal(api.clean(JSON.parse('{"__proto__":{"kunden":[1]}}')),null);
  assert.equal(api.clean({materials:[{bezeichnung:'Produkt',preis:-12}]}),null);
  assert.equal(api.clean({templates:[{name:'Prüfen',beschreibung:'',punkte:[{text:'Test',kundeId:3}]}]}),null);
});

test('Ungeprüfte Logos, Markup, fremde Daten und doppeldeutige Preise weglassen',()=>{
  for(const bad of ['https://example.org/pixel.png','javascript:bad','data:image/svg+xml;base64,PHN2Zy8+',
    logo+'" onerror="bad',logo+'a'.repeat(910000),'data:image/png;base64,PHN2ZyBvbmV2ZW50PSJiYWQiLz4='])
    assert.equal(build({g:{logo:bad}}).g?.logo,undefined);
  const p=build({g:{stundenansatz:NaN,claim:'<script>',mwstSatz:123,logo},
    db:{vorlagen:[{name:'Test',punkte:[{text:'Öl prüfen',garageId:'fremd'}]},
      {name:'Mail',punkte:[{text:'Intern@example.org'}]},{name:'Test',punkte:[{text:'sk-ant-test'}]}],
      verbrauchsmaterial:[{bezeichnung:'Falsch',preis:'24'},{bezeichnung:'X',preis:25,garage_id:'fremd'},
        {bezeichnung:'Öl',preis:20},{bezeichnung:'öl',preis:17}]}});
  assert.deepEqual(p.g,{logo});
  assert.deepEqual(p.templates,[]);
  assert.deepEqual(p.materials,[]);
  const many=Array.from({length:3000},(_,i)=>({name:'Test '+i,beschreibung:'é'.repeat(200),punkte:[]}));
  assert.equal(build({db:{vorlagen:many}}),null);
});

test('Arbeitszeit nur als anonymes Wochenmuster. Mehrere Muster erfordern eine Auswahl',()=>{
  const short={tage:{...tage,3:0}};
  const plans={one:{tage},two:{tage},three:{...short,produktivitaet:25},invalid:{tage:{...tage,3:15}}};
  assert.deepEqual(plain(api.week(plans)),[{tage},short]);
  assert.equal(build({plans}).hours,undefined);
  assert.deepEqual(build({plans,week:1}).hours,short);
  assert.deepEqual(build({plans,week:short}).hours,short);
  assert.equal(build({plans,week:{tage:{...tage,4:1}}}).hours,undefined);
  assert.deepEqual(plain(api.hours(JSON.stringify(short))),{...short,produktivitaet:80});
  for(const x of ['bad',null,{}, {tage:{...tage,2:-1}},{tage:{...tage,2:Infinity}}])assert.equal(api.hours(x),null);
});

test('Katalog und Vorlagen starten mit neuen Schlüsseln. Bestehende Einträge bleiben erhalten',()=>{
  const db={kunden:[],fahrzeuge:[],auftraege:[],rechnungen:[],verbrauchsmaterial:[],_c:{a:0}},p=build();
  assert.equal(api.seed(db,p),true);
  assert.deepEqual(plain(db.vorlagen),[{id:1,...p.templates[0]}]);
  assert.deepEqual(plain(db.verbrauchsmaterial),[{id:1,...p.materials[0]}]);
  assert.deepEqual(plain(db._counters),{kat:1,vorlagen:1});
  assert.equal(db._c.a,0);
  db.vorlagen[0].punkte[0].text='Im Echtbetrieb geändert';
  assert.equal(api.seed(db,p),false);
  assert.equal(db.vorlagen[0].punkte[0].text,'Im Echtbetrieb geändert');
  assert.equal(p.templates[0].punkte[0].text,'Vorderreifen');
  assert.equal(api.seed({auftraege:[{id:1}]},p),false);
});

test('Erststart nur im Echtbetrieb, Dashboard nur für das zugehörige Konto, lokale Änderungen bleiben',()=>{
  const target='live-123',vals=new Map();
  const storage={garage:target,live:false,legacy:false,getItem:k=>vals.get(k)??null,setItem:(k,v)=>vals.set(k,v)};
  const input=build(),opts={actor,storage,localStore:storage};
  assert.equal(api.install(input,opts),false);
  assert.equal(vals.size,0);
  storage.live=true;
  assert.equal(api.install(input,{...opts,actor:'andere'}),true);
  assert.deepEqual([...vals.keys()],['ah_garage_settings','firma','m51_workhours']);
  vals.set('firma','Eigene Änderungen');
  assert.equal(api.install(input,opts),true);
  assert.equal(vals.get('firma'),'Eigene Änderungen');
  assert.equal(vals.get('autohelfer:theme'),'dark');
  assert.deepEqual(JSON.parse(vals.get('autohelfer:dashboard:v1:'+target+':'+actor)),input.layout);
  vals.set('m51_workhours','');
  assert.equal(api.install(input,opts),true);
  assert.equal(vals.get('m51_workhours'),'');
});

test('Rasterlogos akzeptieren und nicht passende Dateikennungen verwerfen',()=>{
  for(const prefix of ['R0lGODlh','R0lGODdh']){
    const gif='data:image/gif;base64,'+prefix+'AQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    assert.equal(build({g:{logo:gif}}).g.logo,gif);
    assert.equal(build({g:{logo:gif.replace('gif','png')}}).g,undefined);
    assert.equal(build({g:{logo:gif.replace(prefix,'R0lGODhh')}}).g,undefined);
  }
});

test('Nur die Sitzung des aktuellen Test-Admins kann Einstellungen für die Übernahme liefern',()=>{
  const env={TextEncoder,CURRENT_USER:{id:actor},AH_SYNC:{actor,garage},ahStorage:{garage,live:false},
    ahSales:{allowed:()=>true},GARAGE:ctx.g,FIRMA:ctx.f,db:ctx.db,loadMechKap:()=>({}),mechKapDefault:()=>({tage}),
    document:{documentElement:{dataset:{theme:'dark'}}},
    localStorage:{getItem:k=>k==='autohelfer:dashboard:v1:'+garage+':'+actor?JSON.stringify(ctx.layout):null}};
  const prefs=vm.runInNewContext(src+'\nm51Prefs',env);
  assert.deepEqual(plain(prefs.build({...prefs.source(),selected})),build());
  for(const patch of [{AH_SYNC:{actor:'other',garage}},{ahStorage:{garage,live:true}},
    {ahStorage:{garage:'other',live:false}},{ahSales:{allowed:()=>false}},{CURRENT_USER:null}]){
    const p=vm.runInNewContext(src+'\nm51Prefs',{...env,...patch});
    assert.deepEqual(plain(p.source()),{admin:false});
    assert.equal(p.build({...p.source(),selected}),null);
  }
});
