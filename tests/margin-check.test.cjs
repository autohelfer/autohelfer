const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const file=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const html=file('index.html');
const section=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
const math=file('lib/margin-check.js').split('// AH-MARGIN-MATH-END')[0];
const {amounts,category,decimal,margin,sale,minimum,costsMatch,calc}=new Function(
  section('function posZwischensumme(','function roundRp(')+
  'const ahJobLines=()=>({}),mechCalcGesamtzeit=a=>a.ms||0,mechHatLaufendeSession=()=>false;\n'+
  section('function calc(a,cost,bill){','  function result(a,inputs=costs.')+
  'return '+math.slice(math.indexOf('(() =>'))+'return {amounts,category,decimal,margin,sale,minimum,costsMatch,calc};})();'
)();
const part={typ:'material',beschreibung:'Ersatzteil',menge:1,preis:30,rabatt:0};
test('Nettoerlös und Deckungsbeitrag nach Rabatt, separat vom Einkauf',()=>{
  const work={typ:'arbeit',beschreibung:'Prüfung',menge:1.25,preis:153.33};
  const p={...part,menge:2,preis:39.95,rabatt:10};
  const n=amounts([work,p]);
  assert.deepEqual(n,{arbeit:19166,material:7191,diverses:0,net:26357});
  assert.equal(margin(n.material,7500).delta,-309);
  assert.equal(margin(n.net,7500+9750+1000).delta,8107);
  assert.equal(calc({},{hours:0.5,rate:64.07,material:0,external:0},{subtotal:60}).labour,3204);
  assert.equal(calc({ms:300000},{hours:null,rate:67.50,material:0,external:0},{subtotal:60}).labour,563);
  assert.equal(calc({ms:600000},{hours:null,rate:63.75,material:0,external:0},{subtotal:60}).labour,1063);
  assert.equal(costsMatch([part],[{...part,rabatt:30,preis:50}]),true);
  for(const change of [{menge:2},{einheit:'l'},{typ:'arbeit'},{beschreibung:'Anderes'}]){
    assert.equal(costsMatch([part],[{...part,...change}]),false);
  }
});
test('Ziel auf Verkaufserlös statt Aufschlag, Rundungsgrenze und Verlust',()=>{
  const m=margin(sale(part),2800,3500);
  assert.equal(m.percent.toFixed(1),'6.7');
  assert.equal(m.below,true);
  assert.equal(minimum(part,m.required),4310);
  assert.equal(margin(10000,6500,3500).below,false);
  assert.equal(margin(10000,6501,3500).below,true);
  assert.equal(margin(0,7500,3000).delta,-7500);
  assert.equal(margin(0,7500,3000).percent,null);
  assert.equal(margin(100,null,3000),null);
  assert.equal(minimum({...part,rabatt:100},5000),null);
  assert.equal(margin(5000,4000,null).required,null);
});
test('Der erste passende Fünfrappenpreis hält auch nach Rabatt das Ziel',()=>{
  for(const menge of [0.25,1,1.5,3,7.13])for(const rabatt of [0,5,17.25,50,98.99]){
    const p={...part,menge,rabatt};
    const need=margin(sale(p),7240,3765).required;
    const value=minimum(p,need);
    assert.equal(value%5,0);
    assert.ok(sale(p,value/100)>=need);
    assert.ok(sale(p,(value-5)/100)<need);
  }
});
test('Fehlende und ungültige Werte sind kein Gratiseinkauf',()=>{
  for(const change of [{preis:''},{preis:null},{preis:Infinity},{preis:-2},{menge:0},{rabatt:110},{rabatt:''},{preisUnbekannt:true}]){
    assert.equal(amounts([{...part,...change}]),null);
  }
  assert.equal(amounts([{...part,rabatt:100}]).net,0);
  assert.equal(decimal(''),null);
  assert.equal(decimal('0'),0);
  assert.equal(decimal('25,75'),25.75);
  assert.equal(decimal('28.0025',4),28.0025);
  for(const bad of ['2e5','-1','0.001','CHF','7..2'])assert.ok(Number.isNaN(decimal(bad)));
  assert.equal(category({...part,beschreibung:'Winterreifen 205/55 R16'}),'tyres');
  assert.equal(category({...part,beschreibung:'Motoröl 0W-20'}),'oil');
  assert.equal(category({...part,beschreibung:'Ölfilter'}),'parts');
});

test('Ungültige oder zukünftige Stempelungen lassen nur Arbeitskosten offen',()=>{
  const start='2025-04-01T09:00:00Z',clock=Date.parse('2025-04-01T10:00:00Z');
  const a={id:1,zeiterfassung:[{start,stop:'2025-04-01T16:00:00Z'}]};
  const input=new Function('a','clock',
    'const available=()=>true,ahSettings={manager:()=>true},CURRENT_PROFILE={aktiv:true},_mechMode=false,job=()=>a;'+
    'const costs=new Map([[1,{job:1,rate:12,material:3,external:4}]]),ahSyncNow=()=>clock,calc=()=>({labour:1200});'+
    section('  function checkInputs(a){','  return {open,close,refresh,render,reset,sheet,calc,checkInputs,')+'return checkInputs(a);');
  assert.deepEqual(input(a,clock),{material:300,external:400,labour:null});
  a.zeiterfassung[0].stop=start;
  assert.equal(input(a,clock).labour,null);
  a.zeiterfassung[0].stop=new Date(clock).toISOString();
  assert.equal(input(a,clock).labour,1200);
});
