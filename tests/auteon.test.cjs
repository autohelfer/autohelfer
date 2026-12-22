const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync(require.resolve('../index.html'),'utf8');
const api = vm.runInNewContext(html.slice(html.indexOf('const ahAuteon=(()=>{'),
  html.indexOf('const ahParts=(()=>{')) + '\nahAuteon');
const vin='WVWZZZ1KZ6W000001';
const run=(data,before=[],vehicle=vin)=>api.prepare(data,api.schema(data[0]).map,before,vehicle);
const head=['Pos','Marke','Teilenummer','Bezeichnung','Rabatt','UPE','Menge','Gesamtpreis'];
const line=['1','A','00 142','Scheibe','10','175.20','2','240.72'];
const data=[head,line];

test('PL24 bewahrt die Artikelnummer und behandelt UPE nur als Vorschlag',()=>{
  const {rows}=run(data);
  assert.equal(rows.length,1);
  assert.equal(rows[0].artNr,'00 142');
  assert.equal(rows[0].menge,2);
  assert.equal(rows[0].preis,null);
  assert.equal(rows[0].upe,175.20);
  assert.ok(!JSON.stringify(rows).includes('240.72'));
  assert.equal(run(data,[{artNr:'00142'}]).duplicates,1);
  for(const x of ['0','-/-','1.235','1e3','-70','','NaN','CHF 0,00']){
    const copy=line.slice();copy[5]=x;
    assert.equal(run([head,copy]).rows[0].upe,null);
  }
});
test('CHF und Rappen, keine Verwechslung von VK, EK, Gesamtpreis und Bruttowert',()=>{
  for(const label of ['VK netto','Verkaufspreis exkl. MwSt.', 'Kundenpreis netto pro Stück (CHF)']){
    const row=run([[...head,label],[...line,'CHF 1’700,50']]).rows[0];
    assert.equal(row.preis,1700.50);
  }
  for(const label of ['VK','EK netto','Preis inkl. MwSt.','VK brutto','Gesamtpreis','Kaufpreis','Purchase price','Netto','Bestellwert','Verkaufspreis gesamt']){
    assert.equal(run([[...head,label],[...line,'29.50']]).rows[0].preis,null);
  }
  assert.equal(run([[...head,'VK netto','VK netto'],[...line,'120','150']]).rows[0].preis,null);
  const {map}=api.schema(head);
  for(const index of [4,5,7])assert.throws(()=>api.prepare(data,{...map,menge:index},[],vin),/zuordnen/);
});
test('Unterschiedliche Lieferanten bleiben getrennt, keine doppelten Materialartikel',()=>{
  const labels=[...head,'Händler'],a=[...line,'Nord'],b=[...line,'Süd'];b[2]='0043';
  const duplicate=a.slice();duplicate[2]='00142';
  const result=run([labels,a,b,duplicate]);
  assert.equal(result.duplicates,1);
  assert.deepEqual(Array.from(result.rows,x=>x.lieferant),['Nord','Süd']);
  duplicate[8]='Süd';
  assert.throws(()=>run([labels,a,duplicate]),/Zuordnung prüfen/);
  assert.throws(()=>run([labels,a,['','','','Händler: Süd','','','','','']]),/Händler/);
});
test('Währung und FIN vor Übernahme prüfen, auch bei mehreren Zeilen',()=>{
  for(const label of ['VIN','Fahrgestell-Nr.','FIN','VIN / Fahrgestellnr.']){
    const data=[[...head,label],[...line,vin]];
    assert.equal(run(data).rows.length,1);
    assert.throws(()=>run(data,[],''),/VIN/);
    assert.throws(()=>run([...data,[...line,vin.slice(0,-1)+'3']]),/VIN/);
  }
  for(const label of ['Währung','Waehrung','Currency'])assert.throws(()=>run([[...head,label],[...line,'EUR']]),/Fremdwährung/);
  assert.throws(()=>run([[...head,'UPE €'],[...line,'30']]),/Fremdwährung/);
  assert.throws(()=>run([[...head,'VK netto'],[...line,'EUR 12.99']]),/Fremdwährung/);
});
test('Fehlende oder doppelte Spalten und ungültige Artikeldaten werden nicht übernommen',()=>{
  const {map}=api.schema(head);
  assert.throws(()=>api.prepare(data,{...map,menge:map.artNr},[],vin),/zuordnen/);
  assert.throws(()=>run([[...head,'Teilenummer'],[...line,'00993']]),/zuordnen/);
  for(const [index,value] of [[2,'=FORMEL()'],[3,'@TEST'],[6,'-1'],[6,'0'],[6,'1e7'],[6,'0.001']]){
    const bad=line.slice();bad[index]=value;
    assert.equal(run([head,bad]).invalid,1);
  }
});

test('Nur im Testbetrieb wird bei fehlender Währung ein eigener CHF-VK verlangt',()=>{
  const original=[['Pos.','Typ','Teilenummer','Beschreibung','TG','UPE','Menge','Gesamtpreis'],
    ['1','TEXT','Testanbieter | A-260001','','','','',''],
    ['2','TNR','2193141','Ölfilter','0','11.38','1.00','11.38']];
  function testRows(rows,before=[]){return api.prepare(rows,api.schema(rows[0]).map,before,'',true);}
  const result=testRows(original);
  assert.equal(result.rows.length,1);
  const [row]=result.rows;
  assert.equal(row.artNr,'2193141');
  assert.equal(row.menge,1);
  assert.ok(row.priceUnclear);
  assert.equal(row.preis,null);
  assert.equal(row.upe,null);
  assert.equal(run(original).rows[0].upe,11.38);
  assert.equal(testRows(original,[row]).duplicates,1);
  const sales=[['Teilenummer','Bezeichnung','Menge','VK netto'],['12345','Teil','1','25.00']];
  assert.equal(testRows(sales).rows[0].preis,null);
  for(const table of [
    [sales[0].map(x=>x==='VK netto'?'VK netto CHF':x),sales[1]],
    [sales[0],[...sales[1].slice(0,3),'CHF 25.00']],
    [[...sales[0],'Währung'],[...sales[1],'CHF']]
  ]) assert.equal(testRows(table).rows[0].preis,25);
  assert.throws(()=>testRows([[...sales[0],'Währung'],[...sales[1],'EUR']]),/Fremdwährung/);
  assert.throws(()=>testRows([sales[0],[...sales[1].slice(0,3),'25 EUR']]),/Fremdwährung/);
});

test('Fremdwährungen bleiben ausserhalb der Testvorschau gesperrt, auch bei eindeutigem Artikel',()=>{
  const item={article:'2193141',description:'Ölfilter',qty:1,supplier:'Test',state:'open',currency:'EUR'};
  assert.ok(api.matchCart([item],[],{})[0].blocked);
  assert.equal(api.matchCart([item],[],{},{})[0].blocked,false);
  assert.ok(api.matchCart([{...item,currency:'GBP'}],[],{},{})[0].blocked);
  assert.ok(api.matchCart([item],[],{},{mechMaterial:[{artNr:item.article}]})[0].blocked);
  assert.ok(api.matchCart([item],[],{},{positionen:[{typ:'material',artNr:item.article}]})[0].blocked);
});
