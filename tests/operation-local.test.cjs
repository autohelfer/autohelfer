const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'..','index.html'),'utf8');
function section(start,end){
  const a=html.indexOf(start),b=html.indexOf(end,a);
  assert.ok(a>=0&&b>a,start);
  return html.slice(a,b);
}
const store=section('const ahStorage={','const EMPTY_DB=');
function storage(values={}){
  return Object.assign(Object.create({
    getItem(k){return Object.hasOwn(this,k)?this[k]:null;},
    setItem(k,v){this[k]=String(v);}
  }),values);
}
function scope(garage,localStorage,legacy=false){
  const ah=vm.runInNewContext(store+'\nahStorage',{localStorage});
  ah.garage=garage;ah.legacy=legacy;
  return ah;
}

test('Nach einem Wechsel bleiben Altdaten nur im bisherigen Betrieb sichtbar',()=>{
  const local=storage({autohelfer_v4:'Gerätebestand',ah_fzp_7:'Prüfung',ah_reifenlager:'Winter',
    ah_ocr_key:'Geheim',firma:'Testfirma',ah_garage_settings:'Testgarage',ah_team_msgs:'Nachricht'});
  const old=scope('original',local,true),fresh=scope('live-123',local,true);
  assert.equal(fresh.legacy,false);
  for(const key of Object.keys(local)){
    assert.equal(old.getItem(key),local[key]);
    assert.equal(fresh.getItem(key),null);
  }
  old.setItem('ah_fzp_12','Alt');
  fresh.setItem('ah_fzp_11','Neu');
  fresh.setItem('firma','Eigene Firma');
  assert.equal(fresh.getItem('ah_fzp_12'),null);
  assert.equal(fresh.getItem('firma'),'Eigene Firma');
  assert.equal(old.getItem('firma'),'Testfirma');
  assert.equal(old.getItem(fresh.prefix+'firma'),null);
  assert.deepEqual(Array.from(fresh.keys()).sort(),['ah_fzp_11','firma']);
  assert.equal(old.keys().some(k=>k.includes('live-')||k==='ah_fzp_11'),false);
  fresh.removeItem('firma');
  assert.equal(fresh.getItem('firma'),'');
  assert.equal(old.getItem('firma'),'Testfirma');
  assert.equal(scope(null,local).keys().length,0);
});

test('Zwischenspeicher und Warteschlangen verwenden bei gleicher Anmeldung getrennte Schlüssel',()=>{
  const keys=section('function ahSyncCacheKey()', 'function ahSyncPersonnel()');
  function ids(garage,rolle){
    return Array.from(vm.runInNewContext(keys+'\n[ahSyncCacheKey(),ahSyncOutboxKey()]',
      {AH_SYNC:{garage,actor:'d'},CURRENT_PROFILE:{rolle}}));
  }
  for(const r of ['admin','mechaniker']){
    const a=ids('live-123',r),b=ids('original',r);
    assert.notEqual(a[0],b[0]);
    assert.notEqual(a[1],b[1]);
  }
  assert.notEqual(ids('live-123','admin')[0],ids('live-123','mechaniker')[0]);
});

test('Anzeigeoptionen eines Echtbetriebs bleiben auch in parallelen Tabs eigenständig',()=>{
  const local=storage({'autohelfer:theme':'dark'});
  function connect(garage){
    const ahStorage=scope(garage,local),window={addEventListener(k,f){this[k]=f;}};
    const document={documentElement:{dataset:{}},querySelector:()=>({}),querySelectorAll:()=>[]};
    const api=vm.runInNewContext(section('  function applyTheme(value){',"  document.querySelectorAll('[data-ah-theme]').forEach(b=>b.onclick")+
      '\n({refreshTheme,toggleTheme})',{localStorage:local,window,document,ahStorage});
    api.refreshTheme();
    return {...api,theme:()=>document.documentElement.dataset.theme,storage:window.storage};
  }
  const a=connect('original'),b=connect('live-123');
  assert.equal(a.theme(),'dark');
  assert.equal(b.theme(),'light');
  b.toggleTheme();a.toggleTheme();
  b.storage({key:'autohelfer:theme',newValue:'light'});
  a.storage({key:'ah_garage:live-123:autohelfer:theme',newValue:'dark'});
  assert.equal(a.theme(),'light');
  assert.equal(b.theme(),'dark');
  assert.equal(connect('live-123').theme(),'dark');
});

test('Lokale HTML-Sicherung stellt nur fehlende Schlüssel im richtigen Betrieb wieder her',async()=>{
  const local=storage({autohelfer_v4:'Fiktiv',ah_ocr_key:'Privat',ah_fzp_1:'Falsche Prüfung'});
  const ahStorage=scope('live-123',local);
  ahStorage.setItem('firma','Echt');
  ahStorage.setItem('ah_fzp_3','Bremsen prüfen');
  let blob;
  vm.runInNewContext(section('function appBackup() {','function loadGarage()')+'\nappBackup()',{
    ahStorage,db:{kunden:[{name:'Eintrag </script> $& Zeichen'}]},STORAGE_KEY:'autohelfer_v4',
    Blob,showToast(){},document:{documentElement:{outerHTML:'<body><script>const example="</body>";</script></body>'},createElement(){return {click(){}};}},
    URL:{createObjectURL(b){blob=b;return 'lokal';},revokeObjectURL(){}}
  });
  const page=await blob.text();
  assert.doesNotMatch(page,/Fiktiv|Privat|Falsche Prüfung/);
  assert.ok(page.startsWith('<body><script>const example="</body>";</script><script id="ah-backup-restore">'));
  const code=page.split('id="ah-backup-restore">')[1].split('</script>')[0];
  const restored=storage({[ahStorage.prefix+'firma']:'Aktuelles Logo'});
  vm.runInNewContext(code,{localStorage:restored});
  assert.equal(restored.autohelfer_v4,undefined);
  assert.equal(restored[ahStorage.prefix+'firma'],'Aktuelles Logo');
  assert.equal(restored[ahStorage.prefix+'ah_fzp_3'],'Bremsen prüfen');
  assert.equal(JSON.parse(restored[ahStorage.prefix+'autohelfer_v4']).kunden[0].name,'Eintrag </script> $& Zeichen');
  assert.ok(Object.keys(restored).every(k=>k.startsWith(ahStorage.prefix)));
});

test('Echtbetrieb startet ohne Demo, lokalen Geräteimport oder automatisch erzeugte Lieferanten',async()=>{
  const ahStorage=scope('live-123',storage(),true);
  const ctx={ahStorage,AH_SYNC:{phase:'needs_import'},showToast(){},ahSyncUsesCloud:()=>false};
  await vm.runInNewContext(section('async function ahSyncImport(empty)', 'async function ahSyncFinishConnection(')+'\nahSyncImport(false)',ctx);
  assert.equal(ctx.AH_SYNC.phase,'needs_import');
  assert.equal(vm.runInNewContext(section('function loadLieferanten() {','function saveLieferanten(')+'\nloadLieferanten().length',ctx),0);
  const pre=section('function loadDemoData() {','    db.kunden = DEMO_DATA.kunden');
  assert.equal(vm.runInNewContext(pre+'\nreturn true;} catch {return true;}}\nloadDemoData()',ctx),undefined);
});
