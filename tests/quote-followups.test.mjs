import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

test('Offertennachverfolgung ab bestätigtem Versand',async t=>{
  const migrations=new URL('../supabase/migrations/',import.meta.url);
  const files=(await readdir(migrations)).filter(f=>/^\d{14}_quote_followups\.sql$/.test(f));
  assert.equal(files.length,1);
  const {db,rpc,authenticated,close}=await workshopDatabase({stopBefore:files[0]});
  t.after(close);
  const actor=users.admin,garage=garages.own,name='ah_quote_followups';
  const data=seedWorkshop();
  data.fahrzeuge[0].vin='WVWZZZ1JZXW000001';
  for(const a of data.auftraege){
    a.status='offerte';
    a.positionen=[{beschreibung:'Arbeit',menge:1,preis:100}];
    a.material=[{beschreibung:'Filter',menge:1,preis:50}];
  }
  for(const id of [actor,users.other])await rpc('ah_workshop_import',{p_data:data,p_request_id:randomUUID()},id);
  const before=await rpc('ah_workshop_snapshot');
  await db.exec(await readFile(new URL(files[0],migrations),'utf8'));
  const settings={revision:0,first:3,second:7,close:30};
  const blank={garage,settings,items:[]};
  const call=(args={},user=actor)=>rpc(name,{p_garage:garage,p_actor:user||actor,p_action:'list',...args},user);
  const save=(p_action,p_data,p_request_id=randomUUID())=>call({p_action,p_data,p_request_id});
  const key=(revision,job=1)=>({job,customer:1,vehicle:job,revision});
  const basis=a=>Object.fromEntries(['kundeId','fahrzeugId','beschreibung','positionen','material','diverses'].map(k=>[k,a[k]??null]));
  const sent=(job=1)=>({...key(0,job),basis:basis(data.auftraege[job-1]),channel:'mail',amount:16215});
  const entry=(response,job=1)=>response.items.find(q=>q.job===job);
  const patch=async (id,changes)=>{
    const a=(await rpc('ah_workshop_snapshot')).data.auftraege.find(row=>row.id===id);
    const r=await rpc('ah_workshop_patch',{p_request_id:randomUUID(),
      p_operations:[{kind:'auftraege',id,before:a,after:{...a,...changes}}]});
    return r.data.auftraege.find(row=>row.id===id);
  };
  await t.test('Upgrade ohne rückwirkende Erinnerungen, Zugriff nur für aktive Admins derselben Garage',async()=>{
    assert.deepEqual(await call(),blank);
    assert.deepEqual((await rpc('ah_garage_archive')).quoteFollowups,blank);
    for(const table of ['quote_settings','quote_followups','quote_events']){
      const {rows}=await db.query("select relrowsecurity from pg_class where oid=$1::regclass",['ah_core.'+table]);
      assert.equal(rows[0].relrowsecurity,true);
      for(const stmt of ['select * from ','delete from '])
        await assert.rejects(authenticated(actor,tx=>tx.query(stmt+'ah_core.'+table)),/permission denied/);
    }
    for(const stmt of ["select ah_core.quote_state('x')","select ah_core.quote_amount_valid('{}',1)",
      "select * from ah_core.quote_approval('x',1,'{}')",'select ah_core.quote_contact()',
      'select ah_billing.archive_before_quote_followups()'])
      await assert.rejects(authenticated(actor,tx=>tx.query(stmt)),/permission denied/);
    await assert.rejects(db.transaction(async tx=>{
      await tx.exec('set local role anon');
      return tx.query("select public.ah_quote_followups($1,$2,'list')",[garage,actor]);
    }),/permission denied/);
    await assert.rejects(call({},''),/AH_LOGIN_REQUIRED/);
    for(const args of [{},{p_action:'sent',p_request_id:randomUUID(),p_data:sent()}]){
      for(const user of [users.other,users.pascal])await assert.rejects(call(args,user),/AH_ADMIN_REQUIRED/);
      await assert.rejects(call({...args,p_actor:users.other}),/AH_ADMIN_REQUIRED/);
      await assert.rejects(call({...args,p_garage:garages.other}),/AH_ADMIN_REQUIRED/);
    }
    for(const active of [false,null]){
      await db.query('update public.profile set aktiv=$1 where id=$2',[active,actor]);
      await assert.rejects(call(),/AH_(PROFILE_REQUIRED|ADMIN_REQUIRED)/);
      await assert.rejects(save('sent',sent()),/AH_(PROFILE_REQUIRED|ADMIN_REQUIRED)/);
    }
    await db.query('update public.profile set aktiv=true where id=$1',[actor]);
    assert.deepEqual(await call(),blank);
  });
  await t.test('Fristen, Wiederholung und Konflikte bleiben auf die Garage beschränkt',async()=>{
    for(const values of [{first:0},{first:1.5},{second:'5'},{second:121},{close:3},{close:null},
      {close:121},{revision:-1},{revision:0.5},{revision:2147483647},{foo:1}])
      await assert.rejects(save('settings',{...settings,...values}),/AH_QUOTE_INVALID/);
    const id=randomUUID(),values={...settings,first:1,second:120,close:120};
    const saved=await save('settings',values,id);
    assert.deepEqual(saved,{...blank,settings:{...values,revision:1}});
    assert.deepEqual(await save('settings',values,id),{...saved,replayed:true});
    await assert.rejects(save('settings',settings,id),/AH_QUOTE_CONFLICT/);
    await assert.rejects(save('settings',settings),/AH_QUOTE_CONFLICT/);
    assert.deepEqual(await call({p_garage:garages.other},users.other),{...blank,garage:garages.other});
  });
  await t.test('Nur valide aktuelle Offerten und echte Bruttobeträge können erfasst werden',async()=>{
    for(const args of [{p_action:null},{p_action:'auto'},{p_data:null},{p_data:[]},{p_data:{extra:true}},
      {p_action:'sent',p_data:sent()}])await assert.rejects(call(args),/AH_QUOTE_INVALID/);
    for(const fields of [{amount:15001},{amount:0},{amount:'16215'},{amount:null},{amount:1.2},
      {channel:'sms'},{job:-1},{vehicle:'1'},{customer:0},{customer:9007199254740992},{extra:1},{revision:null}])
      await assert.rejects(save('sent',{...sent(),...fields}),/AH_QUOTE_INVALID/);
    for(const fields of [{job:99},{customer:2},{vehicle:2},{basis:{}},{basis:null}])
      await assert.rejects(save('sent',{...sent(),...fields}),/AH_QUOTE_CHANGED/);
    await assert.rejects(save('contact',{...key(0),channel:'wa'}),/AH_QUOTE_CHANGED/);
    for(const [path,value] of [['kunden,0,status','inaktiv'],['fahrzeuge,0,kundeId',7],['fahrzeuge,0,geloescht',true],
      ['auftraege,0,typ','intern'],['auftraege,0,status','geplant'],['auftraege,0,geloescht',true]]){
      await assert.rejects(authenticated(actor,async tx=>{
        await tx.exec('reset role');
        await tx.query('update public.ah_workshops set document=jsonb_set(document,$1::text[],$2::jsonb) where garage_id=$3',
          ['{'+path+'}',JSON.stringify(value),garage]);
        await tx.exec('set local role authenticated');
        return tx.query("select public.ah_quote_followups($1,$2,'sent',$3,$4)",[garage,actor,JSON.stringify(sent()),randomUUID()]);
      }),/AH_QUOTE_CHANGED/);
    }
    assert.deepEqual((await call()).items,[]);
  });
  await t.test('Versand, Verschiebung, Nachfrage und manuelle Entscheide mit konkurrierenden Änderungen',async()=>{
    const id=randomUUID();
    const first=await save('sent',sent(),id),item=entry(first);
    assert.equal(first.items.length,1);
    assert.ok(Date.parse(item.sentAt));
    assert.deepEqual(item,{...sent(),revision:1,state:'open',sentAt:item.sentAt,changed:item.sentAt,contacts:0,
      lastAt:null,due:null,time:null,note:'',reason:'',closedAt:null,stale:false,decision:'',decisionAt:null,pending:false});
    assert.deepEqual(await save('sent',sent(),id),{...first,replayed:true});
    await assert.rejects(save('undo',key(1)),/AH_QUOTE_CONFLICT/);
    await assert.rejects(save('sent',{...sent(),channel:'wa'},id),/AH_QUOTE_CONFLICT/);
    await assert.rejects(save('sent',{...sent(),revision:1}),/AH_QUOTE_CONFLICT/);
    const due='2099-04-18',note='Interne Notiz 123';
    for(const fields of [{due:'2025-01-01'},{due:'2099-02-29'},{due:'18.04.2099'},{due:null},
      {time:'09:60'},{time:'24:00'},{note:23},{note:'x'.repeat(301)},{channel:'wa'}])
      await assert.rejects(save('defer',{...key(1),due,...fields}),/AH_QUOTE_INVALID/);
    for(const [action,fields] of [['lost',{reason:'other text'}],['won',{reason:'later'}],['contact',{channel:'paper'}]])
      await assert.rejects(save(action,{...key(1),...fields}),/AH_QUOTE_INVALID/);
    await assert.rejects(save('reopen',key(1)),/AH_QUOTE_CLOSED/);
    const later=entry(await save('defer',{...key(1),due,time:'09:45',note}));
    assert.deepEqual(later,{...item,due,time:'09:45',note,revision:2,canUndo:true,changed:later.changed});
    const again=randomUUID(),contact={...key(2),channel:'phone'};
    const repeat=await Promise.all([save('contact',contact,again),save('contact',contact,again)]);
    assert.equal(repeat.filter(r=>r.replayed).length,1);
    const called=entry(repeat[0]);
    assert.deepEqual(called,{...item,revision:3,note,contacts:1,lastAt:called.changed,changed:called.changed});
    await assert.rejects(save('undo',key(3)),/AH_QUOTE_CONFLICT/);
    const race=await Promise.allSettled(['price','silent'].map(reason=>save('lost',{...key(3),reason})));
    assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
    assert.match(race.find(r=>r.status==='rejected').reason.message,/AH_QUOTE_CONFLICT/);
    const lost=entry(await call());
    assert.equal(lost.state,'lost');
    assert.ok(['price','silent'].includes(lost.reason));
    assert.ok(Date.parse(lost.closedAt));
    await assert.rejects(save('contact',{...key(4),channel:'wa'}),/AH_QUOTE_CLOSED/);
    const reopened=entry(await save('reopen',key(4)));
    assert.deepEqual(reopened,{...called,revision:5,canUndo:true,changed:reopened.changed});
    const won=entry(await save('won',key(5)));
    assert.equal(won.state,'won');
    assert.deepEqual(entry(await save('contact',contact,again)),won);
    await assert.rejects(save('lost',key(6)),/AH_QUOTE_CLOSED/);
    assert.equal(entry(await save('reopen',key(6))).contacts,1);
    const archive=await rpc('ah_garage_archive');
    assert.deepEqual(archive.quoteFollowups,await call());
    assert.deepEqual(archive.workshop.data,before.data);
    assert.equal(archive.workshop.revision,before.revision);
    assert.deepEqual(archive.supplierReturns,[]);
    assert.deepEqual(archive.marginTargets,{garage,revision:0,targets:{}});
    const logs=(await db.query('select * from ah_core.quote_events')).rows;
    assert.equal(logs.length,8);
    assert.doesNotMatch(JSON.stringify(logs),/Interne Notiz|Arbeit|Filter|Meier|BL123/);
  });
  await t.test('Halterwechsel, VIN-Dubletten und inaktive Kunden sperren auch bereits erfasste Offerten',async()=>{
    for(const [path,values] of [['kunden,0,status',['inaktiv']],['fahrzeuge,1,vin',['wvwzzz1jzxw000001']],
      ['fahrzeuge,0,kundeId',[2,1]],['fahrzeuge,0,status',['inaktiv']],['auftraege,0,typ',['intern']]]){
      await assert.rejects(db.transaction(async tx=>{
        await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[actor]);
        for(const value of values)await tx.query('update public.ah_workshops set document=jsonb_set(document,$1::text[],$2::jsonb) where garage_id=$3',
          ['{'+path+'}',JSON.stringify(value),garage]);
        await tx.exec('set local role authenticated');
        const {rows}=await tx.query("select public.ah_quote_followups($1,$2,'list') as r",[garage,actor]);
        assert.equal(entry(rows[0].r).stale,true,path);
        assert.equal(entry(rows[0].r).canUndo,undefined,path);
        await tx.query("select public.ah_quote_followups($1,$2,'contact',$3,$4)",[garage,actor,
          JSON.stringify({...key(7),channel:'wa'}),randomUUID()]);
      }),/AH_QUOTE_CHANGED/);
    }
  });
  await t.test('Nur die letzte manuelle Aktion derselben Person ist einmalig rückgängig zu machen',async()=>{
    const second=randomUUID();
    await db.query("insert into public.profile(id,garage_id,rolle,aktiv) values($1,$2,'admin',true)",[second,garage]);
    const prior=entry(await save('defer',{...key(7),due:'2099-04-22',time:'11:40',note:'Ursprünglicher Termin'}));
    const modified=entry(await save('defer',{...key(8),due:'2099-04-23',time:'',note:'Verschoben'}));
    assert.equal(modified.canUndo,true);
    assert.equal(entry(await call({},second)).canUndo,undefined);
    await assert.rejects(call({p_action:'undo',p_data:key(9),p_request_id:randomUUID()},second),/AH_QUOTE_CONFLICT/);
    await assert.rejects(save('undo',key(8)),/AH_QUOTE_CONFLICT/);
    await assert.rejects(save('undo',{...key(9),note:'Fremddaten'}),/AH_QUOTE_INVALID/);
    const id=randomUUID();
    const restored=entry(await save('undo',key(9),id));
    const {canUndo,...expected}=prior;
    assert.deepEqual(restored,{...expected,changed:restored.changed,revision:10});
    assert.deepEqual(entry(await save('undo',key(9),id)),restored);
    await assert.rejects(save('undo',key(10)),/AH_QUOTE_CONFLICT/);
    await save('won',key(10));
    const open=entry(await save('undo',key(11)));
    assert.deepEqual(open,{...expected,revision:12,changed:open.changed});
    const lost=entry(await save('lost',{...key(12),reason:'later'}));
    await save('reopen',key(13));
    const back=entry(await save('undo',key(14)));
    const {canUndo:valid,...closed}=lost;
    assert.deepEqual(back,{...closed,revision:15,changed:back.changed});
    await save('reopen',key(15));
    await save('lost',{...key(16),reason:'other'});
    assert.equal(entry(await save('undo',key(17))).state,'open');
    await save('defer',{...key(18),due:'2099-05-04'});
  });
  await t.test('Neue Fassung muss neu versandt werden, Umwandlung sperrt weitere Kontakte',async()=>{
    const edited=await patch(1,{positionen:[{beschreibung:'Arbeit',preis:125,menge:1}]});
    const stale=entry(await call());
    assert.equal(stale.stale,true);
    assert.equal(stale.decision,'changed');
    assert.equal(stale.canUndo,undefined);
    await assert.rejects(save('undo',key(19)),/AH_QUOTE_CHANGED/);
    await assert.rejects(save('contact',{...key(19),channel:'wa'}),/AH_QUOTE_CHANGED/);
    await assert.rejects(save('sent',{...sent(),revision:19}),/AH_QUOTE_CHANGED/);
    const fresh=entry(await save('sent',{...key(19),channel:'paper',amount:18920,basis:basis(edited)}));
    assert.equal(fresh.revision,20);
    assert.equal(fresh.stale,false);
    assert.equal(fresh.note,'');
    assert.equal(fresh.contacts,0);
    assert.equal(fresh.lastAt,null);
    await patch(1,{status:'offen'});
    const converted=entry(await call());
    assert.equal(converted.stale,false);
    assert.equal(converted.decision,'approved');
    assert.equal(converted.decisionAt,null);
    await assert.rejects(save('contact',{...key(20),channel:'wa'}),/AH_QUOTE_CHANGED/);
    await patch(1,{beschreibung:'Zusatzposition'});
    assert.equal(entry(await call()).decision,'changed');
  });
  await t.test('Kundenlink allein ist kein Versand, Teilfreigabe, Freigabe und Absage stoppen die Nachverfolgung',async()=>{
    const company='Testgarage';
    const lines=[{label:'Arbeit',price:100},{label:'Filter',price:50}].map(x=>({...x,discount:0,qty:1,amount:x.price}));
    const preview={company,lines,net:150,vat:8.1,tax:12.15,total:162.15};
    const link=async job=>{
      const token=randomBytes(32).toString('hex');
      const [r]=await rpc('ah_approval_manage',{p_action:'create',p_job:job,
        p_data:{basis:sent(job).basis,company,token,vat:8.1,preview,optionalLines:[1]}});
      return {token,id:r.id};
    };
    for(const [job,choice,decision,acceptedAmount] of [[2,'approved:[1]','partial',10810],
      [3,'declined','declined',undefined],[4,'approved','approved',16215]]){
      let {token,id}=await link(job);
      assert.equal(entry(await call(),job),undefined);
      const fresh=entry(await save('sent',sent(job)),job);
      assert.equal(fresh.approvalState,'open');
      assert.equal(fresh.decision,'');
      if(job===2){
        await rpc('ah_approval_manage',{p_action:'revoke',p_job:job,p_data:{id}});
        assert.equal(entry(await call(),job).approvalState,'revoked');
        ({token,id}=await link(job));
        await db.query("update ah_approvals.requests set expires=now()-interval '1 second' where id=$1",[id]);
        assert.equal(entry(await call(),job).approvalState,'expired');
        ({token,id}=await link(job));
      }
      await save('defer',{...key(1,job),due:'2099-05-12'});
      await db.transaction(async tx=>{
        await tx.exec('set local role anon');
        const ans=await tx.query('select public.ah_approval_customer($1,$2) as r',[token,choice]);
        assert.equal(ans.rows[0].r.choice,decision==='partial'?'approved':decision);
      });
      const answered=entry(await call(),job);
      assert.equal(answered.decision,decision);
      assert.equal(answered.acceptedAmount,acceptedAmount);
      assert.ok(Date.parse(answered.decisionAt));
      assert.ok(!JSON.stringify(answered).includes(token));
      assert.equal(answered.canUndo,undefined);
      await link(job);
      assert.deepEqual(entry(await call(),job),answered,'Ein neuer unbeantworteter Link darf keinen Entscheid aufheben');
      for(const action of ['won','defer','contact','reopen','undo'])
        await assert.rejects(save(action,key(2,job)),/AH_QUOTE_CLOSED/);
    }
    await patch(2,{status:'geplant'});
    assert.equal(entry(await call(),2).decision,'partial');
    assert.equal(entry(await call(),2).acceptedAmount,10810);
  });
  await t.test('Getrennter Echtbetrieb ausschliesslich über den Dispatcher mit eigenem Archiv',async()=>{
    const original=await call();
    const live=(await db.query('select ah_core.operation_provision($1,$2) as g',[garage,actor])).rows[0].g;
    const run=(p_args,user=actor,p_rpc=name)=>rpc('ah_operation_rpc',{p_garage:live,p_actor:user,p_rpc,p_args},user);
    const read={p_garage:live,p_actor:actor,p_action:'list'};
    await assert.rejects(run(read),/AH_OPERATION_SCOPE/);
    await rpc('ah_operation_start',{p_actor:actor,p_base:garage,p_live:live,p_settings:{}});
    await assert.rejects(run(read,users.other),/AH_OPERATION_SCOPE/);
    await assert.rejects(call(read),/AH_ADMIN_REQUIRED/);
    await assert.rejects(run({...read,p_garage:garage}),/AH_ADMIN_REQUIRED/);
    await assert.rejects(run({...read,wrong:true}),/AH_OPERATION_ARGUMENTS/);
    assert.deepEqual(await run(read),{...blank,garage:live});
    const updated=await run({...read,p_action:'settings',p_data:settings,p_request_id:randomUUID()});
    assert.deepEqual(updated,{garage:live,settings:{...settings,revision:1},items:[]});
    assert.deepEqual((await run({},actor,'ah_garage_archive')).quoteFollowups,updated);
    assert.deepEqual(await call(),original);
    assert.deepEqual((await rpc('ah_garage_archive',{},users.other)).quoteFollowups,{...blank,garage:garages.other});
    await assert.rejects(rpc('ah_garage_archive',{},users.pascal),/AH_ADMIN_REQUIRED/);
  });
});

test('Übergabe und tatsächliche Bestätigung aus der Kontaktübersicht',async t=>{
  const {db,rpc,close}=await workshopDatabase();
  t.after(close);
  const data=seedWorkshop(),a=data.auftraege[0],dest='test@example.test';
  data.kunden[0].email=dest;
  Object.assign(a,{status:'offerte',positionen:[{beschreibung:'Diagnose',menge:1,preis:100}]});
  const basis=Object.fromEntries(['kundeId','fahrzeugId','beschreibung','positionen','material','diverses'].map(k=>[k,a[k]]));
  await rpc('ah_workshop_import',{p_data:data,p_request_id:randomUUID()});
  const ids={job:1,customer:1,vehicle:1};
  const quote=async (p_action='list',p_data={})=>(await rpc('ah_quote_followups',{
    p_actor:users.admin,p_garage:garages.own,p_action,p_data,p_request_id:randomUUID()})).items[0];
  const manage=(p_action,p_data,row,p_request=randomUUID())=>rpc('ah_contact_manage',{
    p_action,p_data,p_rev:row?.rev??0,p_request,...(row?{p_id:row.id}:{})});
  const purpose='job_message',channel='mail';
  await manage('consent',{customer:1,purpose,channel,state:'ok',dest,source:'Lokale Testeinwilligung',attested:true});
  let count=0;
  const draft=async (topic='quote_followup')=>{
    const {proposal}=await manage('draft',{...ids,purpose,topic,channel,subject:'Rückfrage',
      text:'Guten Tag, gibt es Fragen zur Offerte? Variante '+(++count),language:'de'});
    assert.equal(proposal.status,'draft',proposal.reason);
    return proposal;
  };
  const approve=async row=>(await manage('approve',{reviewed:true},row)).proposal;
  const claim=async row=>(await manage('claim',{},await approve(row))).proposal;
  const confirm=(row,request)=>manage('confirm',{sent:true},row,request);
  await t.test('Kein Versandbeleg oder Änderung nach dem Entwurf verhindert die Übergabe',async()=>{
    const old=await draft();
    await assert.rejects(claim(await draft()),/AH_QUOTE_CHANGED/);
    assert.equal(await quote(),undefined);
    await quote('sent',{...ids,revision:0,amount:10000,channel,basis});
    await assert.rejects(claim(old),/AH_QUOTE_CHANGED/);
    const previous=await draft();
    await quote('defer',{...ids,revision:1,due:'2099-06-05'});
    await assert.rejects(claim(previous),/AH_QUOTE_CHANGED/);
    assert.equal((await quote()).pending,false);
    assert.equal((await quote()).contacts,0);
  });
  await t.test('Nur die Bestätigung verbucht die Nachfrage genau einmal und entfernt das offene Ticket',async()=>{
    const handed=await claim(await draft());
    assert.equal(handed.status,'claimed');
    const pending=await quote();
    assert.equal(pending.pending,true);
    assert.equal(pending.pendingId,handed.id);
    assert.equal(pending.contacts,0);
    await assert.rejects(manage('confirm',{sent:false},handed),/AH_CONTACT_CONFIRM/);
    assert.deepEqual(await quote(),pending);
    const id=randomUUID();
    const done=await confirm(handed,id);
    assert.equal(done.proposal.status,'confirmed');
    assert.equal((await confirm(handed,id)).replayed,true);
    assert.equal((await confirm(handed)).alreadyConfirmed,true);
    const current=await quote();
    assert.equal(current.pending,false);
    assert.equal(current.pendingId,undefined);
    assert.equal(current.contacts,1);
    assert.equal(current.revision,3);
    assert.equal(current.due,null);
    const {rows}=await db.query("select request_id,channel from ah_core.quote_events where action='contact'");
    assert.deepEqual(rows,[{request_id:handed.claim,channel}]);
  });
  await t.test('Andere Auftragsnachrichten sowie zwischenzeitliche Absagen bleiben reine Kontakthistorie',async()=>{
    const before=await quote(),other=await claim(await draft('repair'));
    assert.deepEqual(await quote(),before);
    assert.equal((await confirm(other)).proposal.status,'confirmed');
    assert.deepEqual(await quote(),before);
    const handed=await claim(await draft());
    await quote('lost',{...ids,revision:3,reason:'price'});
    assert.equal((await confirm(handed)).proposal.status,'confirmed');
    assert.equal((await quote()).contacts,1);
    assert.equal((await quote()).state,'lost');
    await quote('reopen',{...ids,revision:4});
    const changed=await claim(await draft());
    await db.query("update public.ah_workshops set document=jsonb_set(document,'{auftraege,0,positionen,0,preis}','125') where garage_id=$1",[garages.own]);
    assert.equal((await confirm(changed)).proposal.status,'confirmed');
    assert.equal((await quote()).contacts,1);
    assert.equal((await quote()).stale,true);
    await db.query("update public.ah_workshops set document=jsonb_set(document,'{auftraege,0,positionen,0,preis}','100') where garage_id=$1",[garages.own]);
  });
  await t.test('Auch ein neuer Link nach digitaler Absage lässt keine weitere Nachfrage zu',async()=>{
    const company='Testgarage',token=randomBytes(32).toString('hex');
    const preview={company,lines:[{label:'Diagnose',qty:1,price:100,discount:0,amount:100}],net:100,vat:0,tax:0,total:100};
    const link=value=>rpc('ah_approval_manage',{p_action:'create',p_job:1,p_data:{basis,company,token:value,vat:0,preview}});
    const handed=await claim(await draft());
    await link(token);
    await rpc('ah_approval_customer',{p_token:token,p_choice:'declined'});
    await link(randomBytes(32).toString('hex'));
    assert.equal((await confirm(handed)).proposal.status,'confirmed');
    assert.equal((await quote()).decision,'declined');
    assert.equal((await quote()).contacts,1);
    await assert.rejects(claim(await draft()),/AH_QUOTE_CHANGED/);
    await assert.rejects(quote('contact',{...ids,revision:5,channel}),/AH_QUOTE_CLOSED/);
  });
});
