const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
const rules={};
vm.runInNewContext(html.split('// AH-INVOICE-ASSIST-START')[1].split('// AH-INVOICE-ASSIST-END')[0],rules);
const line=(beschreibung,typ='arbeit')=>({beschreibung,typ,menge:1,preis:140,rabatt:0});
const suggest=(...lines)=>rules.iaSuggestions({},lines,[],false);

test('Nur die manuelle Prüfung fragt nach Zusatzleistungen',()=>{
  const audit=html.slice(html.indexOf('function ahAuditInvoice('),html.indexOf('function ahValidateBill('));
  assert.doesNotMatch(audit,/iaSuggestions|Altreifen|Ersatzwagen vorgesehen|Reifenhotel vorgesehen|Verschleisssensor/);
  const a={ersatzwagen:true,reifenhotel:true,mechNotizen:'Verschleisssensor erneuert'};
  const lines=[line('4 neue Reifen montiert')];
  const before=JSON.stringify([a,lines]);
  const rows=rules.iaSuggestions(a,lines,[],false);
  assert.deepEqual(Array.from(rows,r=>r.id),['disposal','loan','storage','sensor']);
  assert.equal(rows[0].qty,'4');
  assert.equal(rows[0].preis,undefined);
  assert.equal(JSON.stringify([a,lines]),before);
});
test('Menge nur aus eindeutiger Angabe, kein Rückschluss aus Satz oder Felgengrösse',()=>{
  for(const s of ['Reifenmontage · 19 Zoll · 1 Satz','Reifen de- und montieren','Pneus ersetzt','Neue Reifen montiert'])
    assert.equal(suggest(line(s))[0].qty,'',s);
  assert.equal(suggest(line('Montage von 2 neuen Reifen'))[0].qty,'2');
  assert.equal(suggest(line('2 Winterreifen neu montiert'),line('2 Reifen montiert'))[0].qty,'');
});
test('Kein Entsorgungsvorschlag bei Radwechsel, geplantem Einbau oder bereits erfasster Entsorgung',()=>{
  for(const s of ['Radwechsel inkl. Auswuchten','Räder montiert','Reifen nicht montiert','Reifenmontage abgelehnt','Keine Reifenmontage','Reifenmontage?','Reifenmontage mit Recycling','Pneus mitgenommen','Reifenmontage inkl. Entsorgung'])
    assert.equal(suggest(line(s)).length,0,s);
  assert.equal(suggest(line('Reifenmontage','material')).length,0);
  assert.equal(suggest(line('Reifenmontage'),line('Entsorgung Altreifen','diverses')).length,0);
});
test('Keine Doppelverrechnung und keine Übernahme abgelehnter oder nicht eingebauter Sensoren',()=>{
  const a={ersatzwagen:true,reifenhotel:true,mechNotizen:'Verschleisssensor ersetzt'};
  const lines=[line('Mietwagen'),line('Einlagerung'),line('Warnkontakt','material')];
  assert.equal(rules.iaSuggestions(a,lines,[],false).length,0);
  assert.equal(rules.iaSuggestions({mechNotizen:a.mechNotizen},[],[{name:'Verschleisssensor vorne'}],false).length,0);
  assert.equal(rules.iaSuggestions({mechNotizen:'Warnkontakt nicht verbaut'},[],[],false).length,0);
  assert.equal(rules.iaSuggestions({},[],[],true)[0].id,'loan');
});
test('Nur positive Mengen und explizite Nettopreise mit maximal zwei Rappenstellen',()=>{
  const item=suggest(line('Reifenmontage'))[0];
  for(const price of ['','0','-1','1e3','0.123','6 CHF','NaN','Infinity','5,00.00'])assert.equal(rules.iaLine(item,'2',price),null);
  for(const qty of ['','0','-1','1.5','NaN','5x','1000'])assert.equal(rules.iaLine(item,qty,'8.50'),null);
  for(const price of ['6,50','6.50']){
    const p=rules.iaLine(item,'4',price);
    assert.deepEqual({...p},{typ:'diverses',beschreibung:'Entsorgung Altreifen',menge:4,preis:6.5,rabatt:0});
  }
});
