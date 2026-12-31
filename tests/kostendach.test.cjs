const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
const source=html.slice(html.indexOf('function faLimit('),html.indexOf('function faSummary('));
const calc=vm.runInNewContext(source+'\nfaBudget');

test('Kostendach CHF 900 und CHF 800 vereinbart. Jeder Zusatz zählt genau einmal.',()=>{
  for(const [add,remaining] of [['90',1000],['100',0],['110',-1000]]){
    const result=calc(90000,'800',add);
    assert.equal(result.total,90000-remaining);
    assert.equal(result.remaining,remaining);
    assert.equal(result.withExtra,true);
  }
  const before=calc(90000,'800','');
  assert.equal(before.remaining,10000);
  assert.equal(before.withExtra,false);
  assert.equal(calc(90000,'905','').remaining,-500);
});

test('Kostendach fehlt, ist null Franken oder hat keine belastbare Berechnungsbasis',()=>{
  assert.equal(calc(null,'800','110').missing,true);
  assert.equal(calc(null,'800','110').remaining,undefined);
  assert.equal(calc(0,'0','0').remaining,0);
  assert.equal(calc(0,'0','0.01').remaining,-1);
  for(const limit of [undefined,NaN,-1,0.1,'900',100000000]){
    assert.equal(calc(limit,'10','20').invalid,'limit');
  }
  assert.equal(calc(90000,'  ','100').missingBase,true);
  assert.equal(calc(90000,'  ','100').remaining,undefined);
});

test('CHF werden rappengetreu gerechnet und unklare Eingaben nicht gerundet',()=>{
  assert.equal(calc(30,'0.10','0,2').remaining,0);
  assert.equal(calc(99999999,"999'999.99",'999’999,99').remaining,-99999999);
  for(const bad of ['1.005','-1','1e3','1,2,3','900 CHF','1000000','800.']){
    assert.equal(calc(90000,bad,'110').invalid,'base');
    assert.equal(calc(90000,'800',bad).invalid,'extra');
    assert.equal(calc(90000,'800',bad).remaining,undefined);
  }
});

const part=(start,end)=>html.slice(html.indexOf(start),html.indexOf(end,html.indexOf(start)));
const {preview,read}=vm.runInNewContext([
  part('function posZwischensumme(', 'function roundRp('),
  part('function ahJobLines(', 'function ahBillExcluded('),
  part('function ahSyncStable(', 'function ahSyncBusiness('),
  part('function preview(a,rate){','function sheet(a){'),
  'const ahApproval={preview};',source,'({preview,read:faBudgetOffer})'
].join('\n'),{FIRMA:{name:'Testgarage'}});
const a={positionen:[{typ:'arbeit',beschreibung:'Service',menge:1,preis:100}],
  material:[{beschreibung:'Filter',menge:1,preis:40}]};
const full={id:'a',state:'approved',decision:'approved',same:true,revoked:null,declinedLines:[],optionalLines:[1],
  created:'2026-01-01T10:00:00Z',answered:'2026-01-01T10:04:00Z',expires:'2026-01-08T10:00:00Z',offer:preview(a,8.1)};
const partial={...full,declinedLines:[1],originalOffer:full.offer,offer:preview({positionen:a.positionen},8.1)};

test('Bestätigter Bruttobetrag entspricht der vollständigen oder der reduzierten Offerte',()=>{
  assert.equal(read(a,[full]).cents,15135);
  assert.equal(read(a,[partial]).cents,10810);
  assert.equal(read(a,[partial]).partial,true);
  assert.equal(read({...a,material:[]},[full]),null);
  assert.equal(read({...a,positionen:[{...a.positionen[0],beschreibung:'Andere Arbeit'}]},[partial]),null);
});

test('Keine alte Zusage, unbestätigte Version oder widersprüchliche Teilfreigabe übernehmen',()=>{
  assert.equal(read(a,[]),null);
  for(const change of [{state:'open'},{state:'expired'},{state:'changed'},{decision:'declined'},
    {revoked:full.answered},{same:false},{answered:null},{answered:'2026-01-09T10:00:00Z'},
    {offer:{...full.offer,total:151.36}},{offer:{...full.offer,total:'151.35'}},{declinedLines:[1]}]){
    assert.equal(read(a,[{...full,...change},full]),null,JSON.stringify(change));
  }
  for(const change of [{originalOffer:null},{offer:full.offer},{optionalLines:[]},
    {declinedLines:[1,1]},{declinedLines:[0],optionalLines:[0]}]){
    assert.equal(read(a,[{...partial,...change}]),null,JSON.stringify(change));
  }
});
