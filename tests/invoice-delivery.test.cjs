'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
require('../lib/invoice-delivery.js');
const {plan,message,draft}=globalThis.ahInvoiceDelivery;
const r={_rev:3,status:'ausstehend',total:108.10,snapshot:{firma:{},kunde:{}},qrr:'1'.repeat(27)};
const info={offenMitGebuehr:108.10,offen:true,gebuehr:0,stufe:0};
test('Versandweg hängt vom bestätigten Beleg und aktuellen Saldo ab',()=>{
  assert.equal(plan(r,info).kind,'pdf');
  assert.equal(plan({...r,snapshot:null},info).kind,'legacy');
  assert.equal(plan({...r,bezahlt:40},{...info,offenMitGebuehr:68.10}).kind,'balance');
  assert.equal(plan({...r,status:'mahnung'},{...info,stufe:1,gebuehr:5,offenMitGebuehr:113.10}).kind,'balance');
  const reminder=plan({...r,status:'mahnung'},{...info,stufe:2,gebuehr:20,offenMitGebuehr:128.10});
  assert.equal(message(reminder.kind,'R-260123','CHF '+reminder.due.toFixed(2),'de',false),
    'Für die Rechnung R-260123 sind noch CHF 128.10 offen.');
  const settled={...info,offen:false,offenMitGebuehr:0};
  assert.equal(plan({...r,status:'bezahlt',bezahlt:108.10},settled).kind,'paid');
  assert.throws(()=>plan({...r,status:'bezahlt'},settled));
  const partial={...info,offenMitGebuehr:68.10};
  const history=[{betrag:50},{betrag:-10}];
  assert.equal(plan({...r,bezahlt:40,zahlungen:history},partial).kind,'balance');
  assert.equal(plan({...r,minderung:40},partial).kind,'balance');
  assert.throws(()=>plan({...r,zahlungen:history},info));
  assert.throws(()=>plan({...r,bezahlt:40,zahlungen:[{betrag:39}]},partial));
  assert.throws(()=>plan({...r,bezahlt:40.001},partial));
  assert.throws(()=>plan({...r,bezahlt:40},info));
  for(const delta of [{_rev:null},{_rev:0},{held:true},{geloescht:true},{status:'storniert'},{status:'bezahlt'},
      {status:'entwurf'},{total:99},{bezahlt:-1},{bezahlt:'?' }])assert.throws(()=>plan({...r,...delta},info));
  for(const n of [-1,0,NaN,Infinity])assert.throws(()=>plan(r,{...info,offenMitGebuehr:n}));
});
test('Saldo und Zahlungsbestätigung in allen drei Sprachen ohne ungesichertes Versprechen eines Anhangs',()=>{
  for(const lang of ['de','it','fr']){
    for(const du of [true,false]){
      assert.match(message('balance','R-1','CHF 68.10',lang,du),/R-1.*CHF 68\.10/);
      assert.doesNotMatch(message('paid','R-1','CHF 0.00',lang,du),/CHF/);
      for(const kind of ['pdf','balance','legacy','paid'])
        assert.doesNotMatch(message(kind,'R-1','CHF 68.10',lang,du),/Anhang|allegato|jointe/i);
    }
  }
});
const msg={subject:'Rechnung · '+'üœé'.repeat(33),text:'Grüezi\n\nVielen Dank!\n--=_Autohelfer_Rechnung',dest:'rechnung+1@example.org'};
const bytes=new TextEncoder().encode('%PDF-1.7\n'+'A'.repeat(70000));
test('EML trägt genau ein PDF, korrekt gefaltete UTF-8-Kopfzeilen und nur einen Empfänger',async()=>{
  const blob=draft(msg,'RE-1',bytes);
  assert.equal(blob.type,'message/rfc822');
  const mime=await blob.text();
  assert.doesNotMatch(mime,/(?<!\r)\n/);
  assert.match(mime,/^X-Unsent: 1\r\nTo: rechnung\+1@example.org\r\n/);
  const parts=mime.split('--=_Autohelfer_Rechnung');
  assert.equal(parts.length,4);
  const sub=[...parts[0].matchAll(/=\?UTF-8\?B\?(.*?)\?=/g)].map(m=>Buffer.from(m[1],'base64').toString()).join('');
  assert.equal(sub,msg.subject);
  assert.ok(parts[0].split('\r\n').every(l=>l.length<=78));
  assert.match(parts[2],/attachment; filename="Rechnung-RE-1.pdf"/);
  assert.deepEqual(Buffer.from(parts[2].split('\r\n\r\n')[1],'base64'),Buffer.from(bytes));
});
test('Kein zweiter Adressat, keine eingeschmuggelte Kopfzeile, kein leeres Dokument',async()=>{
  for(const delta of [{subject:'Test\r\nBcc: other@example.org'},{subject:' '},{text:''},
      {dest:'A <a@example.org>'},{dest:'a@example.org,b@example.org'},{dest:'a@example.org\r\ncc:other@example.org'}])
    assert.throws(()=>draft({...msg,...delta},'RE',bytes));
  assert.throws(()=>draft(msg,'RE',new Uint8Array()));
  const mime=await draft(msg,'RE"\r\nBcc: other@example.org',bytes).text();
  assert.doesNotMatch(mime,/\r\nBcc:/i);
});
