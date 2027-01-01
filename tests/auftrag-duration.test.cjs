const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
const section=(from,to)=>html.slice(html.indexOf(from),html.indexOf(to,html.indexOf(from)));
const source=[section('function aeInit(','\nfunction aeChangeDay('),section('function aeDraft(','\nfunction aeMerge('),section('function aeMerge(','\nfunction fzSyncOrderPoints(')].join('\n');
function app(job){
 const nodes=new Map(),warnings=[];
 function Option(text,value){this.text=text;this.value=String(value);this.dataset={};this.remove=()=>{const i=this.parent?.options.indexOf(this);if(i>=0)this.parent.options.splice(i,1);};}
 class Field{
  constructor(id){this.id=id;this._value='';this.dataset={};this.style={};this.checked=false;this.classList={remove(){}};
   const match=html.match(new RegExp('<select\\b[^>]*\\bid="'+id+'"[^>]*>([\\s\\S]*?)</select>'));
   if(match){this.options=[...match[1].matchAll(/<option\b[^>]*value="([^"]*)"[^>]*>([^<]*)/g)].map(m=>new Option(m[2],m[1]));this.options.forEach(o=>o.parent=this);}
  }
  get value(){return this._value;}
  set value(v){v=String(v);this._value=this.options&&!this.options.some(o=>o.value===v)?'':v;}
  add(o){o.parent=this;this.options.push(o);}
  querySelectorAll(){return (this.options||[]).filter(o=>Object.hasOwn(o.dataset,'aeExtra'));}
  closest(){return this;}prepend(){}
 }
 const el=id=>{if(!nodes.has(id))nodes.set(id,new Field(id));return nodes.get(id);};
 const env={el,val:id=>el(id).value,Option,JSON,CURRENT_PROFILE:{rolle:'admin'},ahSyncUsesCloud:()=>true,
  mechHatLaufendeSession:()=>false,ahKundenauftrag:()=>true,mechIstArbeitsauftrag:()=>true,
  aeIdentity(){},aeWorkers(){},aeShowPane(){},ahFormDetails:{prepare(){}},auftragNr:()=> 'A-TEST',_mechMode:false,acPlan:{init(){},admin:()=>true,readPlan:()=>job.einsatzplan||[]},ahIntake:{bind(){}},
  _apos:[],_amat:[],_adiv:[],_aMaengel:[],syncApos(){},syncAmat(){},bmDraft(){},showToast:text=>warnings.push(text),
  posZwischensumme:(qty,price)=>qty*price};
 vm.runInNewContext(source,env);
 function load(record){
  for(const [id,value] of Object.entries({'a-auftragstyp':'kunde','a-kunde':'1','a-fahrzeug':'2','a-beschreibung':'Synthetische Arbeit',
   'a-notizen':record.notizen||'','a-datum':record.datum||'2026-12-28','a-status':record.status||'geplant',
   'a-ankunft':record.ankunft||'','a-abholung':record.abholung||''}))el(id).value=value;
  env.aeInit(record);
 }
 load(job);
 return {env,el,load,warnings,draft:()=>env.aeDraft(job),merge:(current,fields)=>env.aeMerge(current,fields)};
}
test('20, 40 und 50 Minuten bleiben beim Laden und unveränderten AE-Speichern über drei Durchläufe exakt',()=>{
 for(const minutes of [20,40,50]){
  let job={id:999,geplantH:Math.floor(minutes/60*1e6)/1e6},original=job.geplantH;
  const s=app(job);
  for(let attempt=0;attempt<3;attempt++){
   if(attempt)s.load(job);
   assert.equal(Number(s.el('a-geplant').value),original);
   const fields=s.draft();assert.equal(s.merge(job,fields),true);
   job=JSON.parse(JSON.stringify({...job,...fields}));
   assert.equal(job.geplantH,original);assert.equal(Math.ceil(job.geplantH*60),minutes);
  }
 }
});
test('Manuelle Dauer bleibt vollständig erhalten; bewusste neue Dauer wird übernommen',()=>{
 for(const hours of [0.5,0.7,1.234567,2.333333]){
  const job={id:999,geplantH:hours},s=app(job),fields=s.draft();
  assert.equal(s.merge(job,fields),true);assert.equal(fields.geplantH,hours);
  if(hours===0.5)assert.equal(s.el('a-geplant').options.filter(o=>Number(o.value)===0.5).length,1);
  s.el('a-geplant').value='0.75';const changed=s.draft();
  assert.equal(s.merge(job,changed),true);assert.equal(changed.geplantH,0.75);
 }
});
test('Unveränderte lokale Dauer erhält die neue Dauer vom zweiten Gerät; zwei Änderungen bleiben ein sichtbarer Konflikt',()=>{
 const job={id:999,geplantH:0.666666},s=app(job),remote={...job,geplantH:1.234567},fields=s.draft();fields.notizen='Eigener Hinweis';
 assert.equal(s.merge(remote,fields),true);assert.equal(fields.geplantH,remote.geplantH);assert.equal(fields.notizen,'Eigener Hinweis');
 s.el('a-geplant').value='0.75';assert.equal(s.merge(remote,s.draft()),false);assert.match(s.warnings.at(-1),/Auftragsdauer.*inzwischen geändert/);
});

test('Neue Daueroptionen zeigen Kalenderminuten und behalten ihren vollständigen Wert bei mehrfachem Laden',()=>{
 const hours=[...[20,40,50,80,100].map(m=>Math.floor(m/60*1e6)/1e6),0.701234,1.234567];
 for(const h of hours){
  const job={id:999,geplantH:h},s=app(job);
  for(let load=0;load<3;load++){
   if(load)s.load(job);const field=s.el('a-geplant'),selected=field.options.find(o=>o.value===field.value);
   assert.equal(selected.text,Math.ceil(h*60)+' Min.');assert.equal(Number(selected.value),h);
   assert.equal(field.options.filter(o=>Object.hasOwn(o.dataset,'aeExtra')).length,1);
   const fields=s.draft();assert.equal(s.merge(job,fields),true);assert.equal(fields.geplantH,h);
  }
 }
});

test('W-05 · gleichzeitiges Verschieben oder Ändern der Dauer überschreibt keinen Einsatz',()=>{
 const job={id:999,datum:'2026-12-28',abholDatum:'2026-12-30',geplantH:1,
   einsatzplan:[{tag:'2026-12-29',beginn:'09:00',minuten:60,arbeit:'Kontrolle'}]};
 const s=app(job),remote={...job,einsatzplan:[{...job.einsatzplan[0],beginn:'10:00'}]};
 const fields={...s.draft(),notizen:'Hinweis'};
 assert.ok(s.merge(remote,fields));
 assert.deepEqual(fields.einsatzplan,remote.einsatzplan);
 assert.equal(fields.notizen,'Hinweis');
 assert.equal(s.merge(remote,{...s.draft(),geplantH:2}),false);
 assert.match(s.warnings.at(-1),/Einsatzplanung.*inzwischen geändert/);
 const changed={...s.draft(),einsatzplan:[{...job.einsatzplan[0],beginn:'11:00'}]};
 assert.equal(s.merge({...job,abholDatum:'2026-12-29'},changed),false);
});

test('W-08 · Eine zwischenzeitlich zugeteilte Bühne übernehmen, bei zwei Planänderungen stoppen',()=>{
 const job={id:20,datum:'2027-01-11',geplantH:1,ankunft:'08:00'};
 const s=app(job),remote={...job,hebebuehne:1};
 const fields={...s.draft(),notizen:'Kontrolle'};
 assert.ok(s.merge(remote,fields));
 assert.equal(fields.hebebuehne,1);
 assert.equal(fields.notizen,'Kontrolle');
 assert.equal(s.merge(remote,{...s.draft(),ankunft:'09:00'}),false);
 assert.equal(s.merge(remote,{...s.draft(),hebebuehne:2}),false);
 assert.match(s.warnings.at(-1),/Einsatzplanung/);
});
