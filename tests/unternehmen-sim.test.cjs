const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
const start=html.indexOf('// DNA-SIM-START'),end=html.indexOf('// DNA-SIM-END',start);
assert.ok(start>0&&end>start);
const {calculate,render}=vm.runInNewContext(html.slice(start,end)+'\ndnaSim',{});

test('Stundenansatz zeigt eine Umsatzänderung bei gleichem Volumen in CHF netto',()=>{
  const unchanged=Object.freeze({scenario:'rate',rate:Object.freeze({base:175,next:185})});
  const result=calculate(unchanged.scenario,unchanged.rate);
  assert.equal(result.value,35000);
  assert.match(result.label,/Umsatz/);
  assert.equal(calculate('rate',{next:'180,00',hours:'3’500'}).value,17500);
  assert.equal(calculate('rate',{next:'180.50',hours:"3'500"}).value,19250);
  assert.equal(calculate('rate',{next:170,hours:'1 000'}).value,-5000);
  assert.equal(calculate('rate',{next:185,hours:0}).value,0);
  assert.match(render(unchanged),/\+CHF 35['’]000/);
  assert.match(render(unchanged),/Beispielrechnung ohne MwSt/);
});

test('Zusätzlicher Mechaniker berücksichtigt nur verrechenbare Stunden, variable Kosten und volle Jahreskosten',()=>{
  const costs={capacity:1700,use:80,rate:155,variable:35,payroll:85000,fixed:13000};
  assert.equal(calculate('mechanic',costs).value,65200);
  assert.equal(calculate('mechanic',{...costs,use:0}).value,-98000);
  assert.equal(calculate('mechanic',{...costs,rate:25}).value,-111600);
  assert.match(calculate('mechanic',{...costs,rate:35}).detail,/kein positiver Beitrag/);
  assert.match(calculate('mechanic',{...costs,capacity:800}).detail,/ungedeckt/);
  assert.equal(calculate('mechanic',{use:105}).field,'use');
});

test('Verkäufe runden erst die Ergebnislücke in Rappen und dann die Fahrzeuge auf',()=>{
  const sales={target:36000,existing:6000,margin:2500};
  assert.equal(calculate('sales',sales).value,1);
  assert.equal(calculate('sales',{...sales,target:'36’000,01'}).value,2);
  assert.equal(calculate('sales',{...sales,existing:37000}).value,0);
  assert.equal(calculate('sales',{target:12000,existing:-12000,margin:1000}).value,2);
  assert.equal(calculate('sales',{target:'0.84',existing:0,margin:'0,07'}).value,1);
  assert.equal(calculate('sales',{margin:0}).field,'margin');
  assert.equal(calculate('sales',{margin:-100}).field,'margin');
});

test('Provision, Hebebühne, Öffnungszeiten und Werkstattfläche sind jährliche Differenzen',()=>{
  assert.equal(calculate('commission',{previous:80000,base:65000,volume:200000,percent:10}).value,-5000);
  assert.equal(calculate('lift',{cost:25000,years:5,running:500,hours:100,margin:100}).value,4500);
  assert.equal(calculate('hours',{extra:4,weeks:50,use:50,rate:180,cost:60}).value,6000);
  assert.equal(calculate('hours',{extra:'−4',weeks:50,use:50,rate:180,cost:60}).value,-6000);
  assert.equal(calculate('space',{area:50,rent:150,other:500,margin:7000}).value,-1000);
  assert.equal(calculate('lift',{years:0}).field,'years');
  assert.equal(calculate('hours',{weeks:54}).field,'weeks');
});

test('Reduzierter Occasionenbestand trennt freies Kapital vom Ergebnis',()=>{
  const r=calculate('stock',{units:2,purchase:20000,interest:5,saving:100,lost:400});
  assert.equal(r.value,1800);
  assert.match(r.detail,/CHF 40['’]000 Kapital/);
  assert.equal(calculate('stock',{units:0.5}).field,'units');
  assert.equal(calculate('stock',{interest:-5}).field,'interest');
});

test('Fehlende und ungültige Eingaben erzeugen keine fiktiven Beträge oder ausführbaren HTML-Code',()=>{
  for(const hours of [null,undefined,'','  ','1e3','3.500','3’50','-1','12 CHF',NaN,Infinity,'123,4567',true]){
    const result=calculate('rate',{hours});
    assert.equal(result.field,'hours');
    assert.equal(result.value,undefined);
  }
  assert.ok(calculate('__proto__').error);
  assert.ok(calculate('constructor').error);
  const result=render({scenario:'rate',rate:{next:'"><img src=x onerror="alert(1)">'}});
  assert.doesNotMatch(result,/<img|\+CHF/);
  assert.match(result,/Berechnung offen/);
  for(const scenario of ['rate','mechanic','sales','commission','lift','hours','stock','space']){
    assert.match(render({scenario}),new RegExp('value="'+scenario+'" selected'));
    assert.ok(Number.isFinite(calculate(scenario).value));
  }
});
