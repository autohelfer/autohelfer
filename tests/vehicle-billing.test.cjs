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
