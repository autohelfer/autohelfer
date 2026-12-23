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
  const ctx=execute(code('riContact')+'\n'+src,{ahSales:{contact:v=>({mail:v.email})},h:'',isInvoice:true,b:{status:'ausstehend',id:5,amount:100,saldo:60,label:'Test'},tel:'123',k:{email:'a@example.test'},GARAGE:{name:'Test'},chf:String});
  const txt=decodeURIComponent(ctx.h);
  assert.equal(txt.match(/CHF 60/g)?.length,2);
  assert.ok(!txt.includes('CHF 100'));
});

test('14 · Rechnungen und Mahnungen gehen an die Rechnungsadresse',async()=>{
  const c=functions('riContact mahnungMailLink',{ahSales:{contact:k=>({mail:k.email})},mahnungEffStufe:()=>1,MAHNSTUFE_TITEL:{1:'Mahnung'},rechnungNr:()=>1,mahnungTextStufe:()=>''});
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
  const c=functions('mahnungTextStufe addTageIso',{ahLiveFirma:()=>({mahnung1_frist_tage:10}),firmaVollname:()=>'',rechnungNr:()=>1,formatDateDE:s=>s,chf:String,rSaldo:()=>10,isoDate:()=>'2026-12-23'});
  const r={datum:'2026-11-01',mahnung_log:[{stufe:1,datum:'2026-12-06'}]};
  assert.match(c.mahnungTextStufe(r,null,1),/2026-12-16/);
  assert.match(c.mahnungTextStufe({...r,mahnung_log:[]},null,1),/2027-01-02/);
});
