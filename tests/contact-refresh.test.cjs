const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join,resolve}=require('node:path');
const vm=require('node:vm');

// Der isolierte Test-Worktree kann das aktuelle Modul ohne Kopie prüfen.
const root=process.env.AH_TEST_REPO_ROOT?resolve(process.env.AH_TEST_REPO_ROOT):join(__dirname,'..');
const source=readFileSync(join(root,'lib/contact-review-ui.js'),'utf8');
function section(start,end){
  const a=source.indexOf(start),b=source.indexOf(end,a+start.length);
  assert.ok(a>=0&&b>a,start);return source.slice(a,b);
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const snapshot=(rev,garage='garage-a')=>({day:'2026-12-25',garage,
  proposals:[],settings:{rev,appointmentReminders:rev>1}});

function fixture(){
  const reads=[],writes=[],renders=[],notices=[],shown=[];
  const dialog={open:true,close(){this.open=false;},replaceChildren(){},querySelectorAll:()=>[]};
  const today={hidden:false,replaceChildren(){}};
  const env={session:'garage-a:admin',scope:'garage-a:admin',seq:1,state:null,pending:null,resync:false,
    last:0,error:'',busy:false,selected:new Map(),dirty:new Map(),editors:new Map(),editorBases:new Map(),extras:new Map(),
    server:snapshot(1),can:()=>true,key:()=>env.session,d:()=>dialog,
    el:id=>id==='page-verkauf'?{classList:{contains:()=>false}}:id==='acr-today'?today:null,
    today:()=>{if(env.state)shown.push(env.state.settings.rev);},
    render:()=>renders.push(env.state.settings.rev),note:text=>notices.push(text),message:e=>e.message,
    ahSyncUuid:()=> 'synthetic-request',
    ahSyncRpc:async(name,args)=>{
      assert.equal(name,'ah_contact_manage');
      if(args.p_action==='daily'){
        const atStart=structuredClone(env.server);
        return new Promise(resolve=>reads.push({atStart,reply:()=>resolve(atStart)}));
      }
      assert.equal(args.p_action,'settings');
      assert.equal(args.p_rev,env.server.settings.rev,'Eine weitere Speicherung verwendet die sichtbare aktuelle Revision.');
      writes.push(args);env.server=snapshot(env.server.settings.rev+1,env.server.garage);
      return {ok:true,settings:structuredClone(env.server.settings)};
    }};
  vm.runInNewContext([
    section('function reset(){','function today(){'),
    section('async function sync(','function recallFor('),
    section('async function run(','async function launch(')
  ].join('\n'),env);
  const save=()=>env.run(()=>env.rpc('settings',{rev:env.state?.settings.rev??env.server.settings.rev,
    data:{appointmentReminders:true,reminderLeadDays:1}}),'acr-settings');
  return {env,reads,writes,renders,notices,shown,dialog,today,save};
}

test('Erzwungener Abgleich nach Mutation wartet auf eine frische Antwort; alte Revision wird nie angezeigt',async()=>{
  const s=fixture(),old=s.env.sync(true);
  assert.equal(s.reads.length,1);
  const saved=s.save();await tick();
  const forced=s.env.sync(true);
  assert.equal(s.writes.length,1);assert.equal(s.env.server.settings.rev,2);
  assert.equal(s.reads.length,1,'Der neue Abgleich wartet zunächst auf die laufende Antwort.');
  s.reads[0].reply();await tick();
  assert.equal(s.reads.length,2);assert.deepEqual(s.renders,[]);assert.deepEqual(s.shown,[]);
  s.reads[1].reply();
  const [first,second]=await Promise.all([old,forced,saved]);
  assert.equal(first.settings.rev,2);assert.equal(second.settings.rev,2);
  assert.equal(s.env.state.settings.rev,2);assert.ok(s.renders.length>0);
  assert.ok(s.renders.every(rev=>rev===2));assert.ok(s.shown.every(rev=>rev===2));
  assert.equal(s.env.pending,null);

  // Direkt danach erneut speichern: keine selbst verursachte veraltete CAS-Basis.
  const again=s.save();await tick();assert.equal(s.reads.length,3);
  s.reads[2].reply();await again;
  assert.deepEqual(s.writes.map(w=>w.p_rev),[1,2]);
  assert.equal(s.env.state.settings.rev,3);
});

test('Reset während eines Abgleichs verwirft die verspätete Antwort und schützt den neuen Kontext',async()=>{
  const s=fixture(),old=s.env.sync(true);
  s.env.reset();s.env.session='garage-b:other-admin';s.env.server=snapshot(8,'garage-b');
  const fresh=s.env.sync(true);
  assert.equal(s.reads.length,2);
  s.reads[0].reply();assert.equal(await old,null);
  assert.equal(s.env.state,null);assert.deepEqual(s.renders,[]);assert.deepEqual(s.shown,[]);
  assert.ok(s.env.pending,'Die alte Antwort darf den laufenden Abgleich der neuen Sitzung nicht entfernen.');
  s.reads[1].reply();const result=await fresh;
  assert.equal(result.garage,'garage-b');assert.equal(result.settings.rev,8);
  assert.equal(s.env.state.garage,'garage-b');assert.deepEqual(s.renders,[]);assert.deepEqual(s.shown,[8]);
  assert.equal(s.env.pending,null);
});

test('Zwei erzwungene Anfragen bündeln sich in genau einen nachgelagerten Abgleich',async()=>{
  const s=fixture(),first=s.env.sync();s.env.server=snapshot(2);
  const second=s.env.sync(true),third=s.env.sync(true);
  assert.equal(s.reads.length,1);
  s.reads[0].reply();await tick();assert.equal(s.reads.length,2);
  assert.deepEqual(s.renders,[]);
  s.reads[1].reply();
  const results=await Promise.all([first,second,third]);await tick();
  assert.deepEqual(results.map(r=>r.settings.rev),[2,2,2]);
  assert.equal(s.reads.length,2,'Es entsteht keine weitere oder endlose Abfrageschleife.');
  assert.deepEqual(s.renders,[2]);assert.equal(s.env.pending,null);assert.equal(s.env.resync,false);
});
