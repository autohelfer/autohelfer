const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const lines = fs.readFileSync(path.resolve(__dirname,'../index.html'),'utf8').split(/\r?\n/);
const functions = [
  'fuocoCapacity','wpWerkstatt','wpPersonHours','wpWeekday','wpPositiveHours','timeToMin',
  'maAnstellungen','maAngestellt','maAktivAm','maDatumGueltig','mechKapDefault',
  'calJobsAmTag','mechIstArbeitsauftrag','ahPendingQuestions','ahQuestions','ahQuestionPending','wpHours'
];
function extract(name){
  const i=lines.findIndex(line=>line.startsWith('function '+name+'('));
  assert(i>=0,name+' fehlt');
  if(lines[i].trim().endsWith('}')) return lines[i];
  const end=lines.indexOf('}',i);
  assert(end>=i,name+' ist unvollständig');
  return lines.slice(i,end+1).join('\n');
}
const definitions=lines.slice(lines.indexOf('// L6-DELAY-START'),lines.indexOf('// L6-DELAY-END')).concat(functions.map(extract)).join('\n');

test('Speichern & umteilen übernimmt die frische Zuteilung vor dem laufenden Abgleich',()=>{
  const day='2026-12-17';
  const form={mechanikerName:'Luca Vogt',datum:day,status:'geplant',auftragstyp:'kunde'};
  const original={...form,id:4,mechanikerName:''};
  function click(action,editId,success=true,unchanged=false){
    const moved=[],noop=()=>{};
    const db={auftraege:[{...original}]};
    if(unchanged)db.auftraege[0].mechanikerName=form.mechanikerName;
    const helpers={
      db,_editId:{auftrag:editId},_apos:[],_amat:[],_adiv:[],_aSigData:null,aeSnapshot:null,aSigCheckOwner:noop,el:()=>null,
      aeCanSave:()=>true,aeMerge:()=>true,aeDraft:()=>({...form}),
      aeUpdate:fields=>{if(unchanged)delete fields.mechanikerName;},
      nextId:()=>9,closeModal:noop,renderAuftraege:noop,renderDashboard:noop,
      _mechMode:false,planConfirm:()=>true,
      acPlan:{admin:()=>true,allow:()=>true,redistribute:a=>moved.push([a.id,a.mechanikerName,a.datum])},
      // Vor der Antwort zeigt der Abgleich kurz wieder den letzten bestätigten Stand.
      saveDb:()=>{db.auftraege=[{...original}];return success;}
    };
    const save=new Function(...Object.keys(helpers),extract('aeReleaseLoaner')+'\n'+extract('saveAuftrag')+'\nreturn saveAuftrag;')(...Object.values(helpers));
    save({currentTarget:{id:action}});
    return moved;
  }
  assert.deepEqual(click('ac-save',4),[[4,form.mechanikerName,day]]);
  assert.deepEqual(click('ac-save',4,true,true),[[4,form.mechanikerName,day]]);
  assert.deepEqual(click('ac-save',null),[[9,form.mechanikerName,day]]);
  assert.deepEqual(click('btn-save-auftrag',4),[]);
  assert.deepEqual(click('ac-save',4,false),[]);
});

test('Tageskapazität, Wartekunden, Absenzen und umteilbare Aufträge',()=>{
    const AH_SYNC={},db={};
    const fuocoCapacity = new Function('AH_SYNC','db',definitions+`
      const isoDate=()=>'2026-12-17',
        getSchweizFeiertage=()=>({'2026-12-25':'Weihnachten'}),
        loadMitarbeiter=()=>AH_SYNC.people,
        loadMechKap=()=>({'Pascal Runser':{tage:{4:8},produktivitaet:80}});
      return fuocoCapacity;
    `)(AH_SYNC,db);
    const day='2026-12-17',name='Pascal Runser';
    const opt={ankunft:'10:00',wartekunde:true};
    const job=(id,geplantH,props={})=>({id,geplantH,datum:day,status:'geplant',mechanikerName:name,...props});
    const worker=(id,extra={})=>({id,vorname:'Person',nachname:String(id),...extra});
    const abs=(id,h)=>worker(id,{abwesenheiten:[{von:day,bis:day,typ:'ferien',stunden:h}]});
    AH_SYNC.people=[{id:1,vorname:'Pascal',nachname:'Runser'},abs(2,2),abs(3),worker(4,{austritt:'2026-12-16'}),worker(5,{aktiv:false}),worker(6,{eintritt:'2026-12-18'}),worker(7,{anstellungen:[{eintritt:'2025-01-01',austritt:'2025-12-31'},{eintritt:'2026-01-01'}]})];
    db.auftraege=[job(1,2),job(2,4),job(3,2,{geloescht:true}),job(4,4,{status:'offerte'}),job(5,1,{status:'storniert'}),job(6,8,{datum:'2026-12-16',abholDatum:day}),job(7,8,{mechanikerName:''})];
    const eq=assert.deepStrictEqual;
    const check=(h=4,o=opt)=>fuocoCapacity(day,2,h,o)[0];
    const rows=fuocoCapacity(day,2,4,opt);
    eq(rows.map(r=>r.name),[name,'Person 2','Person 3','Person 7']);
    eq(rows.map(r=>r.state),['amber','amber','red','amber']);
    eq(rows.map(r=>r.capacity),[6.4,5.2,0,6.8]);
    eq(rows[2].absent,true);
    eq(rows[0].booked,2);eq(rows[0].free,4.4);eq(rows[0].after,.4);
    eq(check(4.4).reason,'Wartekunde über Mittag');eq(check(4.5).state,'red');
    eq(check(0).state,'amber');eq(fuocoCapacity('',2,4)[0].state,'grey');
    eq(fuocoCapacity('2026-12-25',2,4)[0].nonWorking,true);
    eq(fuocoCapacity('2026-12-20',2,4)[0].state,'red');
    eq(check().movable.map(r=>r.id),[1]);
    db.auftraege[0].ankunft='09:30';eq(check(1).state,'green');
    db.auftraege[0].wartekunde=true;eq(check().conflict,true);eq(check().state,'red');
    eq(check(1,{wartekunde:true,ankunft:'11:30'}).state,'amber');
    eq(check(2,{ankunft:'11:00',abholung:'13:30'}).state,'amber');
    db.auftraege[0].geplantH=0;eq(check(1,{}).state,'amber');
    db.auftraege.push(job(8,1,{status:'in_arbeit'}),job(9,1,{zeiterfassung:[{start:'1',stop:'2'}]}),job(10,1,{werkstattFragen:[{id:'t',status:'offen'}]}),job(11,1,{zeitPause:{start:'3'}}),job(12,1,{status:'fertig'}));
    eq(check().movable.map(r=>r.id),[1]);eq(check().booked,5);
});

