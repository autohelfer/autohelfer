const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
function app() {
  const ctx = {db:{kunden:[{id:1, mobile:'+41 79 000 00 00'}, {id:2, telefon:'0790000000'}], rechnungen:[]}};
  for (const name of ['stKurzinfo','stTreffer','ahCanInvoice']) {
    const pos = html.indexOf('function '+name+'(');
    assert.ok(pos>0);
    vm.runInNewContext(html.slice(pos,html.indexOf('\n}',pos)+2),ctx);
  }
  return ctx;
}
test('Kurznotiz mit Schweizer Rufnummer, Fahrzeug und Arbeit',()=>{
  const {stKurzinfo,stTreffer}=app();
  for (const n of ['0790000000','+41 79 000 00 00','0041 79 000 00 00']) {
    const x=stKurzinfo('Muster Petra '+n+' BMW X5 Radwechsel');
    assert.equal(x.name,'Muster Petra');
    assert.equal(x.car,'BMW X5');
    assert.equal(x.work,'Radwechsel');
    assert.equal(x.phone,'+41790000000');
    assert.equal(stTreffer(x.phone).length,2);
  }
  assert.equal(stTreffer('').length,0);
  assert.equal(stKurzinfo('Wintercheck').work,'Wintercheck');
});
test('Ohne Zuordnung keine Rechnung, auch nach Freigabe',()=>{
  const {ahCanInvoice}=app();
  const job={id:12,status:'freigegeben',schnellinfo:'Termin'};
  assert.equal(ahCanInvoice(job),false);
  assert.equal(ahCanInvoice({...job,schnellinfo:null,kundeId:1,fahrzeugId:2}),true);
});
