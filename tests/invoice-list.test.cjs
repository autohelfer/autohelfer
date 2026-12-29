const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');

function block(first,last){
  const a=html.indexOf(first),b=html.indexOf(last,a+1);
  assert.ok(a>=0&&b>a,first);
  return html.slice(a,b);
}
function scenario(row){
  const changes=[];
  const fields={'#tz-datum':{reportValidity:()=>true,value:'2026-12-17'},'#tz-betrag':{valueAsNumber:108.10},'#tz-art':{value:'Twint'},'#tz-save':{}};
  const api={
    db:{rechnungen:[row],kunden:[]},FIRMA:{zahlungsfrist_tage:30},
    isoDate:()=>'2026-12-17',rechnungNr:()=> 'R-260001',chf:String,esc:String,
    appConfirm:async()=>true,ahSyncCopy:structuredClone,
    ahBills:{change:async([next])=>{changes.push(next);return true;}},
    ahFin:{fresh:async()=>true},riPaymentOverlay:()=>({isConnected:true,querySelectorAll:()=>[],querySelector:id=>fields[id],dismiss(){}})
  };
  vm.runInNewContext([
    block('function roundRp(','const MAHNSTUFE_LABEL'),
    block('function mahnungZuruecksetzen(','function rechnungenFilter('),
    block('function openTeilzahlungModal(',"el('search-rechnungen')?.addEventListener")
  ].join('\n'),api);
  return {api,changes,fields};
}

test('Saldo und Vollzahlung verwenden auch bei Altbelegen denselben Bruttobetrag',async()=>{
  for(const values of [{betrag:100,mwstBetrag:8.1},{betrag:'100',mwstBetrag:'8.10'},{total:108.1,betrag:0}]){
    const row={id:1,status:'ausstehend',datum:'2026-10-12',...values};
    const {api,changes,fields}=scenario(row);
    assert.equal(api.rSaldo(row),108.1);
    api.openTeilzahlungModal(1);
    await fields['#tz-save'].onclick();
    assert.equal(changes.length,1);
    assert.equal(changes[0].bezahlt,108.1);
    assert.equal(changes[0].status,'bezahlt');
    assert.equal(api.rSaldo(changes[0]),0);
    assert.equal(row.bezahlt,undefined);
  }
});

test('Teilzahlung behält die Mahnstufe und berücksichtigt bereits bezahlte Beträge',async()=>{
  const row={id:1,status:'mahnung',datum:'2026-10-12',mahnstufe:2,total:200,bezahlt:20.50};
  const {api,fields,changes}=scenario(row);
  api.openTeilzahlungModal(1);
  fields['#tz-betrag'].valueAsNumber=100;
  await fields['#tz-save'].onclick();
  assert.equal(changes[0].bezahlt,120.50);
  assert.equal(api.rSaldo(changes[0]),79.50);
  assert.equal(changes[0].status,'mahnung');
  assert.equal(api.rMahnstufe(changes[0]),'stufe2');
});

test('Historische Mahnstufen lassen sich einzeln zurücknehmen',async()=>{
  for(const level of ['mahnung2','2',2]){
    const row={id:1,status:'mahnung',datum:'2026-10-12',total:100,mahnstufe:level,
      mahnung_log:[{stufe:'erinnerung',datum:'2026-11-11'},{stufe:level,datum:'2026-12-11'}]};
    const {api,changes}=scenario(row);
    assert.equal(api.rMahnInfo(row).stufe,2);
    api.mahnungZuruecksetzen(1);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(changes.length,1);
    assert.equal(changes[0].mahnstufe,1);
    assert.deepEqual(changes[0].mahnung_log,[row.mahnung_log[0]]);
    assert.equal(row.mahnung_log.length,2);
  }
});

test('Abgebrochener Storno bleibt beim nächsten Bestätigen verworfen',async()=>{
  const controls={};
  function el(id){
    return controls[id]??=Object.assign(new EventTarget(),{
      classList:{add(){},remove(){}},focus(){},click(){this.dispatchEvent(new Event('click'));}
    });
  }
  const api={el,document:new EventTarget()};
  vm.runInNewContext(block('function appConfirm(','\n}')+'\n}',api);
  const first=api.appConfirm('Erste Rechnung','Stornieren?');
  api.appConfirm.dismiss();
  const second=api.appConfirm('Zweite Rechnung','Stornieren?');
  el('confirm-ok').click();
  assert.deepEqual(await Promise.all([first,second]),[false,true]);
  const replaced=api.appConfirm('Andere Rechnung','Stornieren?');
  const current=api.appConfirm('Aktuelle Rechnung','Stornieren?');
  el('confirm-ok').click();
  assert.deepEqual(await Promise.all([replaced,current]),[false,true]);
});

test('Mahngebühr bleibt bis zum vollständigen Zahlungseingang offen',async()=>{
  const row={id:1,status:'mahnung',mahnstufe:2,total:100,snapshot:{firma:{mahnung2_gebuehr:20}}};
  for(const paid of [100,120]){
    const {api,changes,fields}=scenario(row);
    assert.equal(api.rMahnInfo(row).offenMitGebuehr,120);
    api.openTeilzahlungModal(1);
    fields['#tz-betrag'].valueAsNumber=paid;
    await fields['#tz-save'].onclick();
    assert.equal(changes[0].bezahlt,paid);
    assert.equal(changes[0].status,paid===120?'bezahlt':'mahnung');
    assert.equal(api.rMahnInfo(changes[0]).offenMitGebuehr,120-paid);
  }
});
