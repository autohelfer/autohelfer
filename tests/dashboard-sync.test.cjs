const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
const helpers=html.slice(html.indexOf('function ahdPreferences('),html.indexOf('function ahdIcon('));
const widgets=html.slice(html.indexOf('const ahWidgets='),html.indexOf('  const visible=()=>order.filter'));
const sync=widgets.slice(widgets.indexOf('  let scope=null'));
const defaults=['orders','calls','work','week','waiting','cash','bday','list','approvals'];
const local={order:['week','orders','calls','work',...defaults.slice(4)],off:['cash'],sizes:{work:'full'}};

function device(server,initial,wide=true){
  let cache=JSON.stringify(initial);
  const env={
    defaults,hidden:defaults.slice(4),wide:{matches:wide},sizeNames:{small:1,medium:1,full:1},
    localStorage:{getItem:()=>cache,setItem:(key,value)=>{cache=value;}},
    AH_SYNC:{epoch:1,garage:'garage',actor:'admin'},ahSales:{allowed:()=>true},account:()=>'user',
    document:{hidden:false},navigator:{onLine:true},showToast(){},apply(){},setTimeout(){},clearTimeout(){},
    async ahSyncRpc(name,{p_layout,p_rev}){
      if(server.offline)throw Error('offline');
      const conflict=!!p_layout&&p_rev!==server.rev;
      if(p_layout&&!conflict){server.rev++;server.layout=structuredClone(p_layout);}
      return {rev:server.rev,layout:server.layout,conflict};
    }
  };
  vm.runInNewContext(helpers+sync+
    'scope=account();read();this.edit=k=>{sizes.work=k;save();};this.state=snapshot;',env);
  return {...env,cached:()=>JSON.parse(cache)};
}
test('Nur eine angepasste Ansicht wird übernommen. Ein weiteres Gerät folgt dem gespeicherten Stand.',async()=>{
  const server={rev:0,layout:null};
  const pad=device(server),pc=device(server,local),phone=device(server,local,false);
  await pad.refresh();await phone.refresh();await pc.refresh();
  assert.equal(server.rev,0);
  await pc.refresh();await pad.refresh();
  assert.equal(server.rev,1);
  assert.deepEqual([...pad.state().order],local.order);
  assert.deepEqual([...pad.state().off],local.off);
  assert.equal(pad.state().sizes.work,'full');
  pad.edit('small');await pad.refresh();await pc.refresh();
  assert.equal(pc.state().sizes.work,'small');
  const legacy=device(server,local);
  await legacy.refresh();await legacy.refresh();
  assert.equal(legacy.state().sizes.work,'small');
  assert.equal(server.rev,2);
});
test('Eine ausstehende Änderung bleibt nach einem Neustart erhalten und verdrängt keinen neueren Stand',async()=>{
  const server={rev:0,layout:null};
  const pc=device(server),pad=device(server);
  await pc.refresh();await pad.refresh();
  server.offline=true;
  pc.edit('small');await pc.refresh();
  assert.equal(pc.cached().pending,true);
  server.offline=false;
  pad.edit('full');await pad.refresh();
  const restart=device(server,pc.cached());
  await restart.refresh();await restart.refresh();
  assert.equal(restart.state().sizes.work,'full');
  assert.equal(restart.cached().pending,false);
  assert.equal(server.rev,1);
});
