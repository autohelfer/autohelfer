'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const html=require('node:fs').readFileSync(require.resolve('../index.html'),'utf8');
function section(first,last){
  const a=html.indexOf(first),b=html.indexOf(last,a+first.length);
  assert.ok(a>=0&&b>a,first);
  return html.slice(a,b);
}
const app={kundeNr:k=>'K'+k.id};
vm.runInNewContext([
  section('function splitPhone(','function normalizeForWa('),
  section('function customerPhoneField(','function customerFields('),
  section('function customerEmail(','function prepKundeModal('),
  section('  function mobile(s) {','  const canSell = '),
  'const ahSales={contact};',
  section('function riContact(k){','// ── Rechnungsversand')
].join('\n'),app);
const match=(a,b,old=null,live=false)=>app.customerMatches(a,[{id:2,...b}],1,old,live).length;
test('Kontakt, Rechnung, Firma · nur einzelne, vollständige Adressen vergleichen',()=>{
  assert.equal(app.customerEmail(' Test+Lager@Sub.Example.test '),'test+lager@sub.example.test');
  for(const bad of ['test','a@','..x@example.test','a.@example.test','a@-example.test','a@x..ch',
      'x@test.ch?bcc=y@z.ch','a@x.ch,b@x.ch','x y@z.ch','a@x.ch\nBCC:abc','a@lokal']){
    assert.equal(app.customerEmail(bad),'',bad);
  }
  for(const key of ['email','emailRechnung','aspEmail']){
    assert.equal(match({kundenArt:'firma',[key]:'X@example.test'},{email:'x@example.test'}),1);
  }
  assert.equal(match({email:'x@example.test'},{kundenArt:'privat',aspEmail:'x@example.test'}),0);
  assert.equal(match({email:'falsch'},{emailRechnung:'falsch'}),0);
});
test('Ganze Nummer mit Landesvorwahl, Schweizer Schreibweisen und italienische Ortsnull',()=>{
  assert.equal(app.customerPhoneField('+41','41790000000'),'+41 790000000');
  assert.equal(app.customerPhoneField('0039','02 12345678'),'+39 02 12345678');
  for(const number of ['079 000 00 00','790000000','41790000000','0041790000000','+41 (0)79-000.00.00']){
    assert.equal(match({telefon:number},{mobile:'+41 79 000 00 00'}),1,number);
  }
  assert.equal(match({telefon:'0790000000',telPrefix:'+49'},{mobile:'+41790000000'}),0);
  assert.equal(match({mobile:'+49 1790000000'},{mobile:'+49 2790000000'}),0);
  assert.equal(match({mobile:'00390212345678'},{kundenArt:'firma',aspTel:'+39 02 12345678'}),1);
  assert.equal(match({mobile:'+390212345678'},{mobile:'+39212345678'}),0);
  assert.equal(match({telefon:'1234'},{mobile:'1234'}),0);
  assert.equal(match({mobile:'0790000000'},{aspTel:'0790000000',kundenArt:'privat'}),0);
});
test('Ländercodes bleiben auch ohne Leerzeichen beim erneuten Öffnen eindeutig',()=>{
  for(const [raw,prefix,number] of [['+447700900000','+44','7700900000'],['0012025550100','+1','2025550100'],
    ['+4231234567','+423','1234567'],['+390212345678','+39','0212345678'],['0033612345678','+33','612345678']]){
    const part=app.splitPhone(raw);
    assert.equal(part.prefix,prefix);assert.equal(part.number,number);
    assert.equal(app.customerPhoneField(prefix,number),prefix+' '+number);
  }
  const stored=app.customerPhoneField('+49','+41 (0)79 000 00 00');
  assert.equal(stored,'+41 79 000 00 00');
  assert.equal(app.contact({mobile:stored}).wa,'41790000000');
});
test('Zwei Vorwahlen ergeben weder einen neuen Empfänger noch einen falschen Dublettentreffer',()=>{
  for(const raw of ['+41 0044 7700 900000','+41 +44 7700900000','0041 00 79 000 00 00',
      '+41 (0)079 000 00 00','+44 0041 790000000','+41 +41 790000000']){
    const mobile=app.customerPhoneField('+41',raw);
    assert.equal(mobile,raw);
    assert.equal(app.customerPhone(mobile),'',raw);
    assert.equal(app.riContact({mobile}).wa,'',raw);
    assert.match(app.customerWarnings({mobile}),/Mobile/);
    assert.equal(match({mobile},{mobile:'+447700900000',telefon:'0790000000'}),0);
  }
  for(const raw of ['+44 7 7 0 0 9 0 0 0 0 0','0044 7700 900000']){
    const mobile=app.customerPhoneField('+41',raw);
    assert.equal(app.riContact({mobile}).wa,'447700900000');
    assert.equal(match({mobile},{mobile:'+447700900000'}),1);
  }
});
test('Bearbeitungen prüfen nur geänderte Merkmale und ignorieren den eigenen sowie gelöschte Einträge',()=>{
  const own={vorname:'Lia',nachname:'Beispiel',email:'teil@example.test'};
  assert.equal(match(own,{...own,id:1}),0);
  assert.equal(match(own,{...own,geloescht:true}),0);
  assert.equal(match({...own,ort:'Ort'},own,own),0);
  assert.equal(match({...own,email:'neu@example.test'},{emailRechnung:'NEU@example.test'},own),1);
  assert.equal(match(own,{vorname:' Lia ',nachname:'BEISPIEL'}),1);
  assert.equal(match({kundenArt:'firma',firma:'Firma Test'},{firma:'Firma   Test AG'},null,true),1);
  assert.equal(match({kundenArt:'firma',firma:'Firma Test'},{firma:'Firma   Test AG'}),0);
});
test('Fehlerhafte Altwerte gezielt markieren und unverändert lassen',()=>{
  const k=Object.freeze({kundenArt:'privat',mobile:'?123',emailRechnung:'ungueltig',aspEmail:'alt'});
  assert.match(app.customerWarnings(k),/Rechnungsadresse.*Mobile/);
  assert.doesNotMatch(app.customerWarnings(k),/Ansprechperson/);
  assert.match(app.customerWarnings({...k,kundenArt:'firma'}),/Ansprechperson/);
});
test('Debitoren verwenden den Rechnungsweg und bieten bei ungültigen Zielen keinen Ersatzempfänger an',()=>{
  const k={email:'betrieb@example.test',emailRechnung:'fibu@example.test',mobile:'0790000000'};
  assert.equal(app.riContact(k).mail,k.emailRechnung);
  assert.equal(app.riContact(k).wa,'41790000000');
  assert.equal(app.riContact({...k,emailRechnung:'fibu@'}).mail,'');
  assert.equal(app.riContact({...k,mobile:'fehler',telefon:'0790000000'}).wa,'');
  for(const telefon of ['061 000 00 00','+39 02 12345678','+49 30 12345678']){
    assert.equal(app.riContact({telefon}).wa,'');
    assert.ok(app.riContact({telefon}).tel);
  }
  assert.equal(app.riContact({telefon:'0790000000'}).wa,'41790000000');
  assert.equal(app.riContact({mobile:'+44 7700900000'}).wa,'447700900000');
  assert.equal(app.riContact({telefon:'061 000 00 00'}).tel,'+41610000000');
  for(const status of [{geloescht:true},{status:'inaktiv'}]){
    assert.ok(Object.values(app.riContact({...k,...status})).every(v=>!v));
  }
});
test('STOP gilt für Kunde oder gleiches Ziel, getrennt je Kanal und über beide Datenquellen',()=>{
  const dest='41790000000';
  for(const v of ['+41 (0)79 000 00 00','0790000000','0041790000000',dest]){
    assert.ok(app.riStopped(1,'wa',dest,{'a:2':{data:{wa:{state:'stop',dest:v}}}},[]),v);
    assert.ok(app.riStopped(1,'wa',dest,{},[{customer:2,channel:'wa',state:'stop',dest:v}]),v);
  }
  const entries=[{customer:2,channel:'mail',state:'stop',dest:'X@EXAMPLE.TEST'}];
  assert.ok(app.riStopped(1,'mail','x@example.test',{},entries));
  assert.ok(app.riStopped(2,'mail','y@example.test',{},entries));
  assert.ok(!app.riStopped(2,'wa',dest,{},entries));
  assert.ok(!app.riStopped(1,'mail','y@example.test',{},entries));
  assert.ok(app.riStopped(1,'wa',dest,null,[]));
  assert.ok(app.riStopped(1,'wa',dest,{},null));
});
