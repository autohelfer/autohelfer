const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
function section(from,to){
  const i=html.indexOf(from),j=html.indexOf(to,i+from.length);
  assert.ok(i>=0&&j>i,from);
  return html.slice(i,j);
}
function invoice(r,policy={}){
  const context={
    db:{rechnungen:[r],kunden:[],auftraege:[],fahrzeuge:[]},FIRMA:{zahlungsfrist_tage:30,...policy},
    GARAGE:{name:'Testgarage',iban:'Konto'},PDF_CSS:'',
    isoDate:()=> '2026-12-24',formatDateDE:String,chf:n=>Number(n).toFixed(2),esc:String,
    rechnungNr:()=> 'R-260123',firmaCheckIban:()=>({valid:true,isQr:true}),
    rechnungQRR:String,qrRefFormat:String,firmaVollname:String,drawQRToDataURL:String,
    buildSPCPayload:d=>context.qrAmountSent=d.betrag,
    openPdfOverlay:(title,body)=>{context.reminder=body;},showToast:assert.fail
  };
  vm.runInNewContext([
    section('function roundRp(','const MAHNSTUFE_LABEL'),
    section('function qrAmount(','function qrRefFormat('),
    section('function buildQRBillHTML(','// PDF-Druck-CSS'),
    section('function ahLiveFirma(','function openPdfOverlay('),
    section('function generatePdfMahnung(','// SECTION: FAHRZEUG-DETAIL')
  ].join('\n'),context);
  return context;
}

test('07 · PDF, QR, Mahnung, Detail und Kundenentwurf verwenden auch bei Textwerten dasselbe Total',()=>{
  for(const fields of [{betrag:'100',mwstBetrag:'8.10'},{subtotal:'100',mwstBetrag:'8.10'},{total:'108.10',betrag:123}]){
    const r={id:1,status:'mahnung',datum:'2026-10-15',mahnstufe:2,...fields};
    const c=invoice(r,{mahnung2_gebuehr:20});
    const doc=c.generatePdfRechnung(1,r);
    assert.match(doc,/total-final-val">CHF 108\.10/);
    assert.equal(c.qrAmountSent,'108.10');
    c.generatePdfMahnung(1);
    assert.match(c.reminder,/Rechnungsbetrag<\/span><span>108\.10</);
    assert.equal(c.qrAmountSent,'128.10');
    const draft=section('const date=src.a?.datum?formatDateDE','const link=share?new URL(share)');
    assert.equal(vm.runInNewContext(draft+'amount',{...c,src:{r}}),'CHF 108.10');
    const detail=section('function showRechnungDetail(id){','// Auftragsname aus Snapshot');
    assert.equal(vm.runInNewContext(detail+'return tot;} showRechnungDetail(1)',c),108.10);
  }
});

test('08 · Rücknahme der Mahnung berechnet den Status neu, ohne eine Zahlung nachzubuchen',async()=>{
  for(const [stage,fee,paid,status] of [[2,0,108.10,'bezahlt'],[2,0,108.05,'mahnung'],[2,5,108.10,'mahnung'],[1,10,108.10,'bezahlt']]){
    const r={id:2,status:'mahnung',datum:'2026-10-14',total:108.1,mahnstufe:stage,
      mahnung_log:[{stufe:'mahnung1',datum:'2026-11-23'},{stufe:'mahnung2',datum:'2026-12-18'}].slice(0,stage),
      bezahlt:paid,zahlungen:[{betrag:paid,datum:'2026-12-22'}],bezahltAm:'2026-12-22'};
    const c=invoice(r,{mahnung1_gebuehr:fee,mahnung2_gebuehr:20});
    let saved;
    Object.assign(c,{ahSyncCopy:structuredClone,appConfirm:async()=>true,ahBills:{change:([row])=>{saved=row;}}});
    vm.runInNewContext(section('function mahnungZuruecksetzen(','function rechnungenFilter('),c);
    c.mahnungZuruecksetzen(2);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(saved.status,status);
    assert.equal(c.rMahnInfo(saved).offen,status!=='bezahlt');
    assert.equal(saved.mahnung_log.length,stage-1);
    assert.equal(saved.bezahltAm,r.bezahltAm);
    assert.deepEqual(saved.zahlungen,r.zahlungen);
    assert.equal(saved.bezahlt,r.bezahlt);
    assert.equal(r.status,'mahnung');
  }
});

test('09 · Kundenübersicht, Assistent und Dashboard zählen Mahngebühren genau einmal',()=>{
  const r={id:1,kundeId:7,status:'mahnung',datum:'2026-10-15',total:100,mahnstufe:2};
  const c=invoice(r,{mahnung2_gebuehr:20});
  const b={...r,id:2,total:50,status:'ausstehend',mahnstufe:0};
  c.db.rechnungen.push(b,{...r,geloescht:true},{...r,status:'storniert'});
  const dialog={dataset:{},showModal(){},querySelector:()=>({})};
  Object.assign(c,{dialog,fmt:c.chf,action:()=>{},lines:(_,title,items)=>{c.items=items;},
    say:text=>{c.text=text;},item:r=>({r,mi:c.rMahnInfo(r),live:null,local:true}),statusText:()=>''});
  vm.runInNewContext([
    section("const money=new Intl.NumberFormat('de-CH',{minimumFractionDigits:2,maximumFractionDigits:2});\n  const amount=n=>money.format(n);","const compact=v=>"),
    section('  function command(action,title){','  function run(action,id){'),
    section('  function invoices(overdue) {','  function service(t) {'),
    'function dashboard(){'+section('const offChf = db.rechnungen.',"if(el('stat-umsatz'))")+'return offChf;}'
  ].join('\n'),c);
  c.show(r);
  assert.match(dialog.innerHTML,/2 offene Rechnungen · CHF 170\.00/);
  assert.equal(c.dashboard(),170);
  c.invoices(false);
  assert.match(c.text,/CHF 170\.00/);
  r.bezahlt=100;b.status='bezahlt';
  c.invoices(true);
  assert.match(c.text,/CHF 20\.00/);
  assert.match(c.items[0],/CHF 20\.00/);
  assert.equal(c.dashboard(),20);
});

test('10 · Nur unbezahlte Rechnungen enthalten Zahlungsfrist, Konto und Zahlteil',()=>{
  const r={id:3,status:'bezahlt',datum:'2026-10-10',total:120,bezahlt:120};
  const c=invoice(r);
  const paid=c.generatePdfRechnung(3,r);
  assert.match(paid,/RECHNUNG BEZAHLT/);
  assert.match(paid,/CHF 120\.00/);
  assert.doesNotMatch(paid,/Fällig bis|Zahlbar bis|Zahlbar innert|IBAN|Empfangsschein/);
  assert.equal(c.qrAmountSent,undefined);
  const due=c.generatePdfRechnung(3,{...r,bezahlt:0,status:'ausstehend'});
  for(const term of ['Fällig bis','Zahlbar bis','IBAN','Empfangsschein'])assert.ok(due.includes(term),term);
  assert.equal(c.qrAmountSent,'120.00');
});

test('11 · Kein Rest der Zahlungsfrist auf einem stornierten Beleg',()=>{
  const r={id:3,status:'storniert',datum:'2026-10-10',total:120};
  const c=invoice(r);
  const doc=c.generatePdfRechnung(3,r);
  assert.match(doc,/RECHNUNG STORNIERT/);
  assert.match(doc,/Keine Zahlung erforderlich/);
  assert.doesNotMatch(doc,/Fällig bis|Zahlbar bis|Zahlbar innert|IBAN|Empfangsschein/);
  assert.equal(c.qrAmountSent,undefined);
});

test('12 · Nächster Vorschlag erst nach Ablauf der Zahlungsfrist und nach der konfigurierten Wartezeit',()=>{
  const r={id:1,status:'mahnung',total:100,datum:'2026-09-01',mahnstufe:1,
    mahnung_log:[{stufe:1,datum:'2026-12-15'}],
    snapshot:{firma:{mahnung1_frist_tage:14,mahnung2_frist_tage:5}}};
  const c=invoice(r,{mahnung1_frist_tage:2,mahnung2_frist_tage:1});
  for(const today of ['2026-12-20','2026-12-29','2026-12-30']){
    c.isoDate=()=>today;
    const mi=c.rMahnInfo(r);
    assert.equal(mi.naechsteAb,'2026-12-30');
    assert.equal(mi.naechsteMoeglich,today==='2026-12-30');
  }
  r.snapshot.firma.mahnung2_frist_tage=21;
  assert.equal(c.rMahnInfo(r).naechsteAb,'2027-01-05');
  assert.equal(c.rMahnInfo({...r,mahnstufe:0}).naechsteAb,'2026-10-15');
});

test('13 · Alle Mahntexte und der Nachdruck verwenden auch bei alten Stufen den letzten Versandtag',()=>{
  for(const hist of [
    {mahnung_log:[{stufe:2,datum:'2026-12-02'},{stufe:'mahnung2',datum:'2026-12-10'}]},
    {mahnungen:[{stufe:'mahnung2',datum:'2026-12-10'}]},
    {mahnung_log:[{stufe:'2',datum:'2026-12-10'}]}
  ]){
    const r={id:9,status:'mahnung',mahnstufe:'mahnung2',datum:'2026-10-10',total:100,...hist};
    const c=invoice(r,{mahnung2_frist_tage:8,mahnung3_frist_tage:3});
    vm.runInNewContext(section('function mahnungTextStufe(','function mahnungEffStufe('),c);
    c.generatePdfMahnung(9);
    assert.match(c.reminder,/Zahlbar bis <strong>2026-12-18/);
    assert.match(c.mahnungTextStufe(r,null,2),/2026-12-18/);
    assert.equal(c.rMahnInfo(r).naechsteAb,'2026-12-19');
  }
});

async function approval(garage={},firma={},price=100){
  const input={},calls=[];
  const a={id:1,status:'geplant',kundeId:1,fahrzeugId:2};
  const dlg={open:false,replaceChildren(){this.innerHTML='';},showModal(){this.open=true;},close(){this.open=false;},
    set innerHTML(text){
      this.content=text;
      for(const key of ['aha-reviewed','aha-onsite','aha-vat','aha-err']){
        input[key]=text.includes('id="'+key+'"')?{id:key,checked:text.includes('id="'+key+'" checked')}:null;
      }
      this.create={dataset:{approval:'create'}};
    },
    querySelector(sel){return sel[0]==='#'?input[sel.slice(1)]:this.create;},
    querySelectorAll(){return [];}
  };
  const api={
    window:{CURRENT_PROFILE:{rolle:'admin'}},AH_SYNC:{phase:'ready',outbox:[]},
    document:{querySelector:()=>null},db:{auftraege:[a]},GARAGE:garage,FIRMA:{name:'Test',...firma},
    el:id=>id==='ah-approval'?dlg:input[id],val:()=>'',ahBuy:{update(){}},
    ahJobLines:()=>({cents:price*100,rows:[{beschreibung:'Service',menge:1,preis:price}]}),
    ahSyncFlush:async()=>{},ahSyncCopy:structuredClone,ahSyncEqual:(a,b)=>JSON.stringify(a)===JSON.stringify(b),
    ahSyncRpc:async(_,data)=>{if(data.p_action==='create')calls.push(data.p_data);return [];},
    esc:String,chf:n=>n.toFixed(2),crypto:require('node:crypto').webcrypto,URL,location:{href:'https://example.test/'},
    bmBoard:{render(){}},ahMP:{sync(){}}
  };
  vm.runInNewContext(section('function ahVatDefault(','// Deckungsbeitrag auf Nettobasis')+'\nthis.form=ahApproval;',api);
  api.form.open(1);
  await new Promise(resolve=>setImmediate(resolve));
  return {dlg,input,calls,submit:()=>dlg.onclick({target:{closest:()=>dlg.create}})};
}
test('16 · MwSt-Wechsel behält die Vor-Ort-Unterschrift und verlangt eine neue Prüfung',async()=>{
  const {dlg,input,calls,submit}=await approval();
  input['aha-onsite'].checked=true;
  dlg.onchange({target:input['aha-onsite']});
  input['aha-reviewed'].checked=true;
  dlg.onchange({target:{id:'aha-vat',value:'0'}});
  assert.ok(input['aha-onsite'].checked);
  assert.match(dlg.content,/Unterschrift vorbereiten/);
  assert.equal(input['aha-reviewed'].checked,false);
  await submit();
  assert.equal(calls.length,0);
  input['aha-reviewed'].checked=true;
  await submit();
  assert.equal(calls.length,1);
  assert.equal(calls[0].onsite,true);
  assert.equal(calls[0].vat,0);
});

test('17 · Freigabe und Rechnungsentwurf übernehmen auch den Satz 0',async()=>{
  for(const [g,f,rate] of [
    [{mwstPflichtig:false,mwstSatz:8.1},{mwst_satz:8.1},0],
    [{mwstPflichtig:true,mwstSatz:8.1},{mwst_satz:'0'},0],
    [{mwstPflichtig:true,mwstSatz:8.1},{mwst_satz:2.6},2.6],[{mwstSatz:2.6},{},2.6],[{},{},8.1]
  ]){
    const {input,calls,submit}=await approval(g,f);
    input['aha-reviewed'].checked=true;
    await submit();
    assert.equal(calls[0].vat,rate);
    assert.equal(calls[0].preview.total,100+rate);
    assert.equal(calls[0].onsite,false);
    const state={};
    vm.runInNewContext(section('function ahVatDefault(','const ahApproval=')+
      section("setVal('r-datum',today());","el('pos-import-hint').style.display="),
      {GARAGE:g,FIRMA:f,today:()=>'',setVal:(k,v)=>{state[k]=v;}});
    assert.equal(state['r-mwst'],String(rate));
    const total={}, label={};
    const editor={GARAGE:g,FIRMA:f,_apos:[{beschreibung:'Service',menge:1,preis:100}],_amat:[],_adiv:[],
      syncApos:()=>{},posZwischensumme:(q,p)=>q*p,chf:n=>n.toFixed(2),
      el:id=>({'modal-auftrag':{classList:{contains:()=>false}},'a-total-inkl-val':total,'a-mwst-label':label})[id]};
    vm.runInNewContext(section('function roundRp(','function rBrutto(')+
      section('function ahVatDefault(','const ahApproval=')+
      section('function updateAposSubtotal(','// MATERIAL-POSITIONEN (Auftrag-Modal)')+'\nupdateAposSubtotal()',editor);
    assert.equal(total.textContent,'CHF '+calls[0].preview.total.toFixed(2));
    if(!rate&&g.mwstPflichtig)assert.equal(label.textContent,'MwSt 0.0%');
  }
});

test('39 · Erledigt sendet Änderungen zusammen mit der aktuellen Revision und validiert vorab',()=>{
  const record={id:'a',revision:5,note:'Abklären',caller:'',topic:'Notiz',paper:'yellow',urgent:false,phone:''};
  const sent=[],button={},message={},fields={'ahcl-name':{value:''},'ahcl-note':{value:record.note},'ahcl-topic':{value:record.topic}};
  const form={querySelector:()=>button};
  const api={record,sent,form,el:id=>fields[id],phone:String,input:{value:''},priority:{getAttribute:()=>'false'},
    message,editor:{dataset:{paper:'yellow'}},change:args=>sent.push(args)};
  vm.runInNewContext(section("    if(record)form.querySelector('[data-ahcl-done]')","    present(record?'To-Do bearbeiten'"),api);
  button.onclick();
  assert.equal(sent.pop().p_action,'done');
  fields['ahcl-note'].value='   ';
  button.onclick();
  assert.equal(sent.length,0);
  fields['ahcl-note'].value='Antwort eingetroffen';
  button.onclick();
  assert.equal(sent[0].p_action,'update_done');
  assert.equal(sent[0].p_data.note,'Antwort eingetroffen');
  assert.equal(sent[0].p_rev,5);
  form.onsubmit({preventDefault(){}});
  assert.equal(sent[1].p_action,'update');
});

test('40 · Fotos aus einer verworfenen Team-Info bleiben getrennt und während des Ladens ist Speichern gesperrt',async()=>{
  const listeners={},nodes={},pending=[],messages=[];
  function node(id){
    return nodes[id]??={value:'',addEventListener:(name,fn)=>{listeners[id+name]=fn;}};
  }
  const api={
    document:{body:{appendChild:o=>{nodes[o.id]=o;}},createElement:()=>{
      const classes=new Set();
      return {addEventListener(){},classList:{contains:k=>classes.has(k),add:k=>classes.add(k),remove:k=>classes.delete(k)}};
    }},
    el:id=>id==='modal-team-msg'?nodes[id]:node(id),isoDate:()=> '2026-12-24',
    loadTeamMsgs:()=>[],saveTeamMsgs:async rows=>{messages.push(rows[0]);return true;},
    renderTeam:()=>{},showToast:assert.fail,fotoKomprimieren:()=>new Promise(resolve=>pending.push(resolve))
  };
  vm.runInNewContext(section('function ahResourceImage(','const ahShared=')+
    section('// ---- Team-Mitteilung Fotos ----','// Team-Msg Button verdrahten'),api);
  const load=()=>api.tmsgHandleFotos({target:{files:[{type:'image/jpeg'}]}});
  api.openTeamMsgModal();
  const first=load();
  listeners['btn-close-team-msgclick']();
  api.openTeamMsgModal();
  node('tmsg-text').value='Zweiter Entwurf';
  const second=load();
  const save=listeners['btn-save-team-msgclick'];
  await save();
  assert.equal(messages.length,0);
  pending.shift()('data:image/jpeg;base64,QQ==');
  await first;
  assert.equal(node('btn-save-team-msg').disabled,true);
  assert.equal(node('tmsg-foto-preview').innerHTML,'');
  pending.shift()('data:image/jpeg;base64,Qg==');
  await second;
  assert.equal(node('btn-save-team-msg').disabled,false);
  assert.match(node('tmsg-foto-preview').innerHTML,/Qg==/);
  await save();
  assert.deepEqual(Array.from(messages[0].fotos),['data:image/jpeg;base64,Qg==']);
});

test('41 · Beim Lieferanten lässt sich der gewählte Anhang als Datei laden',async()=>{
  const docs=[{name:'Rechnung.pdf',data:'data:application/pdf;base64,JVBERg=='},
    {name:'Bild.png',data:'data:image/jpeg;base64,SGFsbG8='}];
  let clicked,blob,removed=false,warning;
  const link={click(){clicked=this.download;},remove(){removed=true;}};
  const btn={dataset:{idx:'0'},addEventListener(_,fn){this.click=fn;}};
  const overlay={classList:{add(){}},querySelectorAll:selector=>selector==='.btn-lief-doc-save'?[btn]:[]};
  const c={ahShared:{rev:()=>0},loadLieferanten:()=>[{id:3,name:'Test',docs}],
    el:id=>id==='modal-lief-detail'?overlay:null,esc:String,showToast:text=>{warning=text;},
    atob,Blob,URL:{createObjectURL:b=>{blob=b;return 'blob:test';},revokeObjectURL(){}},setTimeout:f=>f(),
    document:{createElement:()=>link,body:{appendChild(){}}}};
  vm.runInNewContext(section('function liefDownload(','function openLieferantModal('),c);
  c.openLieferantDetail(3);
  assert.match(overlay.innerHTML,/Rechnung\.pdf herunterladen/);
  btn.click();
  assert.equal(clicked,'Rechnung.pdf');
  assert.equal(await blob.text(),'%PDF');
  assert.ok(removed);
  btn.dataset.idx='1';btn.click();
  assert.equal(clicked,'Bild.jpg');
  assert.equal(await blob.text(),'Hallo');
  c.liefDownload({name:'Fehlt',data:''});
  assert.match(warning,/nicht verfügbar/);
});

test('42 · Fahrzeug und Kontaktkarte beantworten die angeklickte Zeile, auch bei gleichem Kontakttyp',()=>{
  for(const card of [false,true]){
    let state={kontaktLog:[
      {typ:'Service',datum:'2026-12-09',kanal:'WA',antwort:false},
      {typ:'MFK',datum:'2026-12-10',kanal:'Tel',antwort:false},
      {typ:'Service',datum:'2026-12-11',kanal:'Mail',antwort:false}
    ]};
    const events={};
    const wrap={
      classList:{contains:()=>false},querySelector:s=>s==='.modal-actions'?{}:wrap,
      querySelectorAll:selector=>{
        if(!selector.endsWith('mark-antwort'))return [];
        const matches=Array.from(wrap.innerHTML.matchAll(/data-log-index="(\d+)" data-fzid="(\d+)" data-typ="([^"]+)"/g));
        return matches.map(([,logIndex,fzid,typ])=>({
          dataset:{logIndex,fzid,typ},addEventListener:(_,fn)=>{events[logIndex]=fn;}
        }));
      }
    };
    const c={db:{fahrzeuge:[{id:1}],kunden:[],auftraege:[]},el:()=>wrap,
      loadFzDetail:()=>structuredClone(state),saveFzDetail:(_,row)=>{state=row;},
      document:{getElementById:()=>null},showToast(){},esc:String,formatDateDE:String,kz:String,
      isoDate:()=> '2026-12-24'};
    vm.runInNewContext(section('function renderFzdKontakte(','function showToast('),c);
    if(card)c.seOpenKontaktkarte(1,'Service');else c.renderFzdKontakte(1);
    assert.ok(events[2]);
    state.kontaktLog.push({typ:'Service',datum:'2026-12-12',kanal:'WA',antwort:false});
    events[0]();
    assert.deepEqual(state.kontaktLog.map(l=>l.antwort),[true,false,false,false]);
    state.kontaktLog[2].kanal='Tel';
    events[2]();
    assert.equal(state.kontaktLog[2].antwort,false);
  }
});

test('07 · In der Fahrzeughistorie stimmt der Bruttobetrag auch beim Altbeleg ohne Total',()=>{
 const r={id:9,auftragId:44,betrag:'100',mwstBetrag:'8.10'};
 const c=invoice(r),list={};
 c.db.auftraege.push({id:44,fahrzeugId:1,status:'fakturiert',beschreibung:'Material'});
 Object.assign(c,{el:()=>list,A_STATUS:{},ahHistoryNet:()=>100,mechCalcGesamtzeit:()=>0});
 vm.runInNewContext(section('function renderFzHistorie(','function renderFzBesitz(')+'\nrenderFzHistorie(1);',c);
 assert.match(list.innerHTML,/CHF 100\.00 exkl\. MwSt/);
 assert.match(list.innerHTML,/CHF 108\.10<\/span>/);
});

test('17 · Preis inkl. MwSt. stimmt im Auftrag, in der Kundenfreigabe und auf der Rechnung auf 5 Rp. überein',async()=>{
 for(const [rate,gross] of [[2.6,92.35],[8.1,97.30],[0,90]]){
  const g={mwstPflichtig:true,mwstSatz:8.1},f={mwst_satz:rate};
  const {input,calls,submit}=await approval(g,f,90);
  input['aha-reviewed'].checked=true;
  await submit();
  assert.equal(calls[0].preview.total,gross);
  const node={'r-mwst':{value:String(rate)},'modal-auftrag':{classList:{contains:()=>false}}};
  const line={beschreibung:'Service',menge:1,preis:90,_id:1};
  const editor={GARAGE:g,FIRMA:f,_apos:[line],_positionen:[line],_amat:[],_adiv:[],
   syncApos:()=>{},syncPos:()=>{},ahCheckDraft:()=>{},chf:n=>n.toFixed(2),
   el:id=>node[id]??={style:{}}};
  vm.runInNewContext(section('function posZwischensumme(','function rBrutto(')+
    section('function ahVatDefault(','const ahApproval=')+
    section('function updateAposSubtotal(','// MATERIAL-POSITIONEN (Auftrag-Modal)')+
    section('function recalcTotals(','// Hilfsfunktion: gibt true')+'\nupdateAposSubtotal();recalcTotals()',editor);
  assert.equal(node['a-total-inkl-val'].textContent,'CHF '+gross.toFixed(2));
  assert.equal(node['a-total-inkl-val'].textContent,node['t-total'].textContent);
 }
});
