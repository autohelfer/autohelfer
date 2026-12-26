const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../lib/vehicle-billing-ui.js'),'utf8');
function section(start,end){const a=source.indexOf(start),b=source.indexOf(end,a+start.length);assert.ok(a>=0&&b>a);return source.slice(a,b);}
const ctx={chf:n=>n.toFixed(2),esc:x=>String(x).replaceAll('<','&lt;'),mechCalcGesamtzeit:()=>0,mechHatLaufendeSession:()=>false};
vm.runInNewContext(section('  const money=','  const title=')+section('  function costComplete(','  async function openInternal(')+section('  function documentHTML(','  function showDocument('),ctx);
test('Unbekannte interne Kosten bleiben unbekannt; bekannte Nullkosten brauchen bewusste Werte',()=>{
  const v={rate:80,hours:1.5,material:0,external:0};assert.equal(ctx.costComplete(v,{}),true);
  for(const field of ['rate','material','external'])assert.equal(ctx.costComplete({...v,[field]:null},{}),false,field);
  assert.equal(ctx.costComplete({...v,hours:null},{}),false);assert.equal(ctx.costComplete({...v,rate:0},{}),false);
  ctx.mechCalcGesamtzeit=()=>5400000;assert.equal(ctx.costComplete({...v,hours:null},{}),true);
  ctx.mechHatLaufendeSession=()=>true;assert.equal(ctx.costComplete({...v,hours:null},{}),false);
});
test('Interner Ausdruck übernimmt keine Einkaufs- oder Notizdaten',()=>{
  const marker='PRIVATE-PURCHASE-NOTE';
  const doc={kind:'internal',number:'INT-2026-0001',date:'2026-12-28',complete:false,total:null,purchasePrice:marker,notes:[marker],
    snapshot:{vehicle:{id:3,kennzeichen:'BL 000 003',purchase:marker},values:{rate:null,hours:null,material:0,external:null},privateNotes:marker}};
  const html=ctx.documentHTML(doc);assert.ok(html.includes('Interne Rechnung'));assert.ok(html.includes('Unvollständig'));
  assert.ok(html.includes('Unbekannt'));assert.ok(html.includes('CHF 0.00'));assert.ok(!html.includes(marker));
  assert.ok(!html.includes('wa.me')&&!html.includes('QR-IBAN')&&!html.includes('Zahlteil'));
});
test('Gratisnachweis erzeugt keine Kundenforderung oder Zahlungsreferenz',()=>{
  const html=ctx.documentHTML({kind:'free',number:'GL-2026-0001',date:'2026-12-28',complete:true,snapshot:{scope:'Service gratis'}});
  assert.ok(html.includes('Gratis-Leistungsnachweis'));assert.ok(html.includes('Forderung CHF 0.00'));assert.ok(!html.includes('QRR'));
});
test('Globale Beleg-API gibt ohne Adminrolle keine privaten Daten heraus',async()=>{
  const sandbox={setInterval(){},el:()=>null,globalThis:null};sandbox.globalThis=sandbox;
  vm.runInNewContext(source,sandbox);const api=sandbox.ahVehicleBilling;
  assert.deepEqual(Object.keys(api).filter(k=>/state|read|data|costs|documents/i.test(k)),[]);
  await api.openInternal(1);await api.openDocument(3,'test');assert.equal(api.invoicePayload({},[]),null);
});

test('RPC-Beleg-ID wird gegen den bestätigten Zustand aufgelöst; Entwurf behält seine Belegidentität',()=>{
  const x={result:{document:'doc-1',state:{documents:[{id:'doc-1',job:7,status:'draft',number:'INT-2026-0001'}]}}};
  vm.runInNewContext(section('  const resultDocument=','  function costValues(')+'globalThis.doc=resultDocument(result,7);',x);
  assert.equal(x.doc.id,'doc-1');assert.equal(x.doc.number,'INT-2026-0001');
});
test('Interner Ausdruck zeigt die serverseitig bestätigte Stempelzeit auch ohne manuelle Stunden',()=>{
  const html=ctx.documentHTML({kind:'internal',number:'INT-2026-0002',complete:true,total:180,snapshot:{values:{rate:100,hours:null,material:30,external:0},lines:[{text:'Arbeit',hours:1.5}]}});
  assert.ok(html.includes('1.5 h'));assert.ok(html.includes('CHF 180.00'));
});
test('Frischer Zusagehinweis stoppt die Ausstellung bis zur erneuten Prüfung',async()=>{
  let checks=0;
  const calls=[],answer={garage:'g',actor:'a',vehicle:3,mode:'standard',rev:1,openServices:1};
  const env={AH_SYNC:{phase:'ready',garage:'g',actor:'a',epoch:1},CURRENT_PROFILE:{rolle:'admin',aktiv:true,id:'a',garage_id:'g'},
    CURRENT_USER:{id:'a'},ahStorage:{garage:'g',live:false},m51:{live:()=>false},document:{documentElement:{dataset:{m51:'standard'}}},
    ahInvoiceSource:'draft',val:()=>7,el:()=>null,setInterval(){},ahCheckDraft(){checks++;return true;},
    ahSyncRpc:async(name,args)=>{calls.push([name,args.p_action]);return {...answer};}};
  vm.runInNewContext(source,env);const a={id:7,fahrzeugId:3};
  assert.equal(await env.ahVehicleBilling.beforeIssue(a),false);assert.equal(checks,1);
  const initialBasis=env.ahVehicleBilling.invoiceReviewKey(a);
  assert.equal(env.ahVehicleBilling.invoiceReviewKey({...a,id:8}),null);
  assert.equal(await env.ahVehicleBilling.beforeIssue(a),true);
  answer.rev=2;assert.equal(await env.ahVehicleBilling.beforeIssue(a),false);
  assert.notEqual(env.ahVehicleBilling.invoiceReviewKey(a),initialBasis,'Eine neue Zusagenrevision entwertet dieselbe sichtbare Prüfmeldung');
  answer.rev=3;answer.openServices=0;answer.openBenefits=1;assert.equal(await env.ahVehicleBilling.beforeIssue(a),false,'Auch private Kulanz ohne Servicezähler wird vor der Ausstellung geprüft');
  assert.ok(calls.every(([name,action])=>name==='ah_vehicle_history'&&action==='hint'));
  let release;env.ahSyncRpc=()=>new Promise(r=>{release=r;});
  const pending=env.ahVehicleBilling.beforeIssue(a);env.document.documentElement.dataset.m51='test';release({...answer});
  await assert.rejects(pending,/AH_SESSION_CHANGED/);
  assert.equal(env.ahVehicleBilling.invoiceReviewKey(a),null);
  env.document.documentElement.dataset.m51='standard';env.CURRENT_PROFILE.rolle='mechaniker';
  assert.equal(env.ahVehicleBilling.invoiceReviewKey(a),null);
});

test('Auch zugeordnete Gratispositionen und Aufträge ohne Fahrzeug durchlaufen nach dem Abgleich die aktuelle Rechnungskontrolle',async()=>{
  let checks=0;
  const env={admin:()=>true,internal:()=>false,pendingInvoice:{},invoiceProblem:()=>'',ahCheckDraft:()=>{checks++;return false;}};
  vm.runInNewContext(section('  async function beforeIssue(','  async function mountInvoice('),env);
  assert.equal(await env.beforeIssue({id:7,fahrzeugId:3}),false);assert.equal(checks,1);
  env.pendingInvoice=null;
  assert.equal(await env.beforeIssue({id:7,fahrzeugId:null}),false);assert.equal(checks,2);
  env.pendingInvoice={};env.invoiceProblem=()=> 'Zusage inzwischen geändert';
  assert.equal(await env.beforeIssue({id:7,fahrzeugId:3}),false);assert.equal(checks,2);
});

test('Die Werkstatt verwendet die interne Fahrzeug-ID und hält mehrdeutige Zuordnung zurück',()=>{
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8'),a=html.indexOf('function ahWorkVehicle('),b=html.indexOf('function mechReifenInfo(',a);
  const app={stKurzinfo:()=>({})};vm.runInNewContext(html.slice(a,b),app);
  const car={id:3,marke:'Testmarke',modell:'Werkstattwagen',kennzeichen:'BL 000 003'},other={id:4,marke:'Andere'};
  const internal={auftragstyp:'intern',internFahrzeugId:3,fahrzeugId:null,internObjekt:'Aufbereiten'};
  assert.equal(app.ahWorkVehicle(internal,[car,other]),car);assert.equal(app.mechFahrzeug(internal,car),'Testmarke Werkstattwagen');
  assert.equal(app.ahWorkVehicle({...internal,internFahrzeugId:null,fahrzeugId:4},[car,other]),null);
  assert.equal(app.ahWorkVehicle(internal,[car,{...car}]),null);
  assert.equal(app.ahWorkVehicle({...internal,auftragstyp:'kunde',typ:'intern'},[car]),car);
});

test('Gelöschte oder fremde Occasionen werden vor einer bewussten Zuordnung nicht angeboten',()=>{
  const src=fs.readFileSync(require.resolve('../lib/vehicle-history-ui.js'),'utf8'),a=src.indexOf('function stockAvailable('),b=src.indexOf('async function stockForm(',a),env={};vm.runInNewContext(src.slice(a,b),env);
  const r={rev:1,data:{kind:'stock',garageId:'g',status:'sold',deal:{verified:true}}};
  assert.equal(env.stockAvailable('a:radar.stock.test',r,'g'),true);
  for(const geloescht of [true,'true'])assert.equal(env.stockAvailable('a:radar.stock.test',{...r,data:{...r.data,geloescht}},'g'),false);
  assert.equal(env.stockAvailable('a:radar.stock.test',r,'other'),false);
  assert.equal(env.stockAvailable('a:radar.stock.test',{...r,data:{...r.data,deal:{verified:false}}},'g'),false);
});

test('Private Einträge zeigen Datum und Zeit des Garagentags in Europe/Zurich',()=>{
 const src=fs.readFileSync(require.resolve('../lib/vehicle-history-ui.js'),'utf8'),a=src.indexOf('const stamp='),b=src.indexOf('const money=',a),env={};vm.runInNewContext(src.slice(a,b)+'globalThis.format=stamp;',env);
 assert.match(env.format('2026-12-31T23:30:00Z'),/01\.01\.27.*00:30/);
 assert.match(env.format('2026-06-30T22:30:00Z'),/01\.07\.26.*00:30/);
 assert.equal(env.format('2026-12-25 10:00'),'Unbekannt');
});
