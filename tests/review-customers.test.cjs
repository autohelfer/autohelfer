const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const html=require('node:fs').readFileSync(require.resolve('../index.html'),'utf8');
function extract(name){
 const start=html.indexOf('function '+name+'(');
 assert.ok(start>=0,name);
 const indent=html.slice(html.lastIndexOf('\n',start)+1,start);
 const end=html.indexOf('\n'+indent+'}',start);
 assert.ok(end>start);
 return html.slice(start,end+2+indent.length);
}
test('R43 · italienische Ortsvorwahl bleibt nach Änderungen erhalten',()=>{
 const app={};vm.runInNewContext(extract('splitPhone')+'\n'+extract('buildPhone'),app);
 for(const raw of ['+39 02 12345678','00390212345678','+390212345678']){
   const x=app.splitPhone(raw);
   assert.equal(x.prefix,'+39');assert.ok(x.number.startsWith('02'));
   assert.equal(app.buildPhone(x.prefix,'02 12345679'),'+39 02 12345679');
 }
 assert.equal(app.buildPhone('+39','+39 02 12345678'),'+39 02 12345678');
 assert.equal(app.buildPhone('+41','079 123 45 67'),'+41 79 123 45 67');
});

test('R44 · Auch der direkte Weg aus der globalen Suche öffnet keinen Termin für Inaktive',()=>{
 const ctx={db:{kunden:[{id:1,status:'inaktiv'}]},showToast:()=>{},stCustomerCars:()=>[],stChooseCustomer:()=>{},opened:0};
 ctx.stOpen=()=>ctx.opened++;
 vm.runInNewContext(extract('stOpenFor'),ctx);
 ctx.stOpenFor(1);assert.equal(ctx.opened,0);
 ctx.db.kunden[0].status='aktiv';ctx.stOpenFor(1);assert.equal(ctx.opened,1);
});

test('R45 · Geburtstagsliste begrüsst nur aktive Kunden',()=>{
 const day=new Date(),geburtsdatum='1980-'+String(day.getMonth()+1).padStart(2,'0')+'-'+String(day.getDate()).padStart(2,'0')+'T12:00:00';
 const ctx={db:{kunden:[{id:1,geburtsdatum},{id:2,geburtsdatum,status:'inaktiv'},{id:3,geburtsdatum,geloescht:true}]}};
 vm.runInNewContext(extract('getGeburtstage'),ctx);
 assert.deepEqual(Array.from(ctx.getGeburtstage(1),r=>r.k.id),[1]);
});

test('R46 · Service bleibt bis zum Tagesende fällig, Sommerzeit ändert keine Kalendertage',()=>{
 const ctx={isoDate:()=> '2026-12-24'};
 vm.runInNewContext(extract('ahCalendarDays'),ctx);
 assert.equal(ctx.ahCalendarDays('2026-12-24'),0);
 assert.equal(ctx.ahCalendarDays('2026-12-23'),-1);
 assert.equal(ctx.ahCalendarDays('2026-03-30','2026-03-29'),1);
 assert.equal(ctx.ahCalendarDays('2026-10-26','2026-10-25'),1);
 assert.match(extract('renderFzdKontakte'),/ahCalendarDays\(datum,heute\)/);
});

test('R47 · FELP! empfiehlt bei «ohne Hybrid» keinen Hybrid',()=>{
 const ctx={norm:s=>String(s||'').toLowerCase(),offer:{model:'Toyota Yaris Hybrid',price:12000,kind:'Kleinwagen'}};
 vm.runInNewContext(extract('fit'),ctx);
 const match=model=>ctx.fit({p:{wish:true,model,budget:15000}});
 assert.equal(match('Toyota Yaris ohne Hybrid'),null);
 assert.equal(match('Toyota Yaris kein Hybrid'),null);
 assert.equal(match('Toyota Yaris Hybrid').fitLabel,'Modell und Budget passen');
 assert.equal(match('BMW 320'),null);
});
