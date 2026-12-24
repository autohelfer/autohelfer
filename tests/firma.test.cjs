const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');

const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
function section(start,end){
  const a=html.indexOf(start),b=html.indexOf(end,a);
  assert.ok(a>=0&&b>a,start);
  return html.slice(a,b);
}
const source=[
  section('function rBrutto(','// ── Mahnwesen:'),
  section('const FIRMA_DEFAULTS =','function saveFirma('),
  section('function firmaCheckIban(','function firmaSetMsg('),
  section('function ahBillSnapshot(','function ahAuditInvoice('),
  section('function riStageNumber(','function rMahnInfo('),
  section('function mahnungTextStufe(','function mahnungEffStufe('),
  section('function qrText(','function drawQRToDataURL('),
  section('function buildQRBillHTML(','const PDF_CSS =')
].join('\n');

function scenario(saved,legacy=true){
  const api={
    ahStorage:{legacy,getItem:()=>JSON.stringify(saved)},
    db:{kunden:[],fahrzeuge:[]},GARAGE:{name:'Briefkopf'},
    ahLiveFirma:()=>api.FIRMA,drawQRToDataURL:text=>{api.qr=text;return '';},
    rechnungNr:()=>'R-260001',esc:String,isoDate:()=>'2026-12-21',formatDateDE:String,
    rSaldo:r=>r.total,roundRp:n=>n,chf:String,addTageIso:(_,days)=>String(days)
  };
  vm.runInNewContext(source,api);
  api.FIRMA=api.loadFirma();
  return api;
}

test('Alte und neue Firmennamen erscheinen vollständig und nur einmal',()=>{
  for(const [name,rechtsform,expected] of [
    ['Garage Aare','GmbH','Garage Aare GmbH'],
    ['Garage Aare GmbH',' gmbh ','Garage Aare GmbH'],
    ['Garage Aare AG',undefined,'Garage Aare AG'],
    ['Werkstatt TAG','AG','Werkstatt TAG AG'],
    ['Garage Bär & Co.','', 'Garage Bär & Co.'],
    ['Atelier de Genève Sàrl','Sàrl','Atelier de Genève Sàrl'],
    ['Garage Test','in Liquidation','Garage Test in Liquidation'],
    ['  ','GmbH','']
  ]){
    const {FIRMA}=scenario({name,rechtsform});
    assert.equal(FIRMA.name,expected);
    assert.equal(FIRMA.rechtsform,'');
  }
  assert.equal(scenario(undefined).FIRMA.name,'Garage Fuoco GmbH');
  assert.equal(scenario(undefined,false).FIRMA.name,'');
  assert.equal(scenario({name:'Einzelfirma'},false).FIRMA.name,'Einzelfirma');
});

test('Zahlteil und Mahnungen verwenden bei alten wie neuen Rechnungen den gespeicherten Namen',()=>{
  const api=scenario({name:'Garage Neu AG',qr_iban:'CH4431999123000889012'});
  const fresh=api.ahBillSnapshot({id:1});
  assert.equal(fresh.firma.name,'Garage Neu AG');
  assert.equal(fresh.garage.name,'Briefkopf');
  api.FIRMA.name='Anderer Name';
  for(const [snapshot,expected] of [
    [fresh,'Garage Neu AG'],
    [{firma:{...fresh.firma,name:'Garage Alt',rechtsform:'GmbH'}},'Garage Alt GmbH'],
    [{firma:{...fresh.firma,name:'Garage Alt GmbH',rechtsform:'GmbH'}},'Garage Alt GmbH'],
  ]){
    const bill={id:1,datum:'2026-12-21',total:125,snapshot};
    const before=JSON.stringify(bill);
    const print=api.buildQRBillHTML(bill,null);
    assert.equal(api.qr.split('\n')[5],expected);
    assert.equal(print.split('<br>'+expected+'<br>').length,3);
    for(const n of [1,2,3])assert.equal(api.mahnungTextStufe(bill,null,n).split('\n').at(-1),expected);
    assert.equal(JSON.stringify(bill),before);
  }
});
