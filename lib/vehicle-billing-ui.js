/* Private Fahrzeugbelege und bewusste Einlösung; keine Kundennachricht. */
globalThis.ahVehicleBilling=(()=>{
  let state=null,serial=0,pendingInvoice=null,hintSerial=0,invoiceHint=null;
  const prints=new Map();
  const hints=new Map();
  const signed=()=>typeof AH_SYNC!=='undefined'&&['admin','mechaniker'].includes(CURRENT_PROFILE?.rolle)&&CURRENT_PROFILE?.aktiv!==false&&
    AH_SYNC.phase==='ready'&&AH_SYNC.actor===CURRENT_USER?.id&&AH_SYNC.actor===CURRENT_PROFILE.id&&
    String(AH_SYNC.garage)===String(CURRENT_PROFILE.garage_id)&&String(AH_SYNC.garage)===String(ahStorage.garage)&&m51.live()===ahStorage.live;
  const admin=()=>signed()&&CURRENT_PROFILE.rolle==='admin';
  const mode=()=>document.documentElement?.dataset.m51||(ahStorage.live?'live':'standard');
  const scope=()=>[AH_SYNC.epoch,AH_SYNC.garage,AH_SYNC.actor,CURRENT_PROFILE?.rolle,ahStorage.live,mode()].join(':');
  const responseFor=(r,vehicle)=>r&&r.garage===AH_SYNC.garage&&r.actor===AH_SYNC.actor&&r.vehicle===vehicle&&r.mode===mode()&&(r.mode==='live')===ahStorage.live;
  const job=id=>db.auftraege.find(a=>a.id===Number(id)&&!a.geloescht);
  const internal=a=>a?.auftragstyp==='intern'||a?.typ==='intern';
  const money=v=>v==null||!Number.isFinite(Number(v))?'Unbekannt':'CHF '+chf(Number(v));
  const title=a=>a?auftragNr(a)+' · '+(a.beschreibung||'Arbeit'):'';
  const clean=()=>!AH_SYNC.error&&!AH_SYNC.conflict&&!AH_SYNC.storageError&&!AH_SYNC.outbox.length;
  const valid=s=>state===s&&admin()&&s.scope===scope()&&s.serial===serial;
  const same=(a,b)=>JSON.stringify(ahSyncStable(a))===JSON.stringify(ahSyncStable(b));
  function root(){let d=el('avb-dialog');if(!d){d=document.createElement('dialog');d.id='avb-dialog';d.setAttribute('aria-label','Geschützter Fahrzeugbeleg');document.body.append(d);}return d;}
  function error(e){
    const m=e?.message||'';
    if(/CONFLICT|VERSION|REVISION/.test(m))return 'Auf einem anderen Gerät geändert. Deine Eingaben bleiben erhalten. Erst den aktuellen Stand vergleichen.';
    if(/AH_VEHICLE_PERIOD/.test(m))return 'Besitzperiode und Arbeitsdatum im Auftrag prüfen. Der Beleg wurde nicht gespeichert.';
    if(/OWNER|HOLDER|PERIOD|VEHICLE/.test(m))return 'Fahrzeug, aktuelle Besitzperiode und Halterzuordnung prüfen.';
    if(/PROMISE|REDEEM|BENEFIT/.test(m))return 'Zusage oder Einlösung geändert. Den gemeinsamen Verlauf erneut prüfen.';
    if(/COST/.test(m))return 'Kostenstand geändert oder unvollständig. Keine zusätzlichen Kosten wurden angenommen.';
    if(/ADMIN|SESSION|42501/.test(m))return 'Zugriff geändert. Vorgang abgebrochen.';
    return 'Keine Speicherbestätigung. Den gemeinsamen Verlauf prüfen, bevor Du erneut speicherst.';
  }
  function note(s,text){if(valid(s)){const n=root().querySelector('[role=status]');if(n)n.textContent=text;}}
  function clear(){serial++;state=null;const d=el('avb-dialog');if(d?.open)d.close();d?.replaceChildren();}
  async function leave(){const s=state;if(s?.busy)return false;if(s?.dirty&&!await appConfirm('Ungespeicherte Angaben','Eingaben wirklich verwerfen?','Verwerfen',true))return false;clear();return true;}
  function resetInvoice(){pendingInvoice=null;invoiceHint=null;hintSerial++;const n=el('avb-invoice');if(n){n.hidden=true;n.replaceChildren();}}
  function reset(){clear();resetInvoice();for(const w of prints.keys())try{w.close();}catch{}prints.clear();for(const n of hints.keys())n.replaceChildren();hints.clear();}
  function begin(id,view){
    clear();const s=state={serial,scope:scope(),id:Number(id),view,dirty:false,busy:false,request:null};
    const d=root();d.innerHTML='<header><h2>'+esc(view==='internal'?'Interne Rechnung':view==='benefit'?'Zugesagte Leistung prüfen':'Geschützter Beleg')+'</h2><button type="button" data-avb-close>Schliessen</button></header><div class="avb-body">Stand wird geprüft …</div><footer><p role="status" aria-live="polite"></p></footer>';
    d.querySelector('[data-avb-close]').onclick=()=>leave();d.oncancel=e=>{e.preventDefault();void leave();};d.onclose=()=>{if(state===s&&!d.open)clear();};d.showModal();return s;
  }
  async function read(s,vehicle){
    if(!valid(s)||!clean())throw Error('AH_SESSION_CHANGED');
    const r=await ahSyncRpc('ah_vehicle_history',{p_action:'read',p_vehicle:vehicle});
    if(!valid(s)||!responseFor(r,vehicle))throw Error('AH_SESSION_CHANGED');return r;
  }
  async function mutate(s,action,vehicle,id,rev,data){
    if(!valid(s)||!clean())throw Error('AH_SESSION_CHANGED');
    const payload={p_action:action,p_vehicle:vehicle,p_id:id||null,p_rev:rev,p_data:data};
    const key=JSON.stringify(payload);
    if(!s.request||s.request.key!==key)s.request={key,id:ahSyncUuid()};
    const result=await ahSyncRpc('ah_vehicle_history',{...payload,p_request:s.request.id});
    if(!valid(s)||!responseFor(result?.state,vehicle))throw Error('AH_SESSION_CHANGED');return result;
  }
  const resultDocument=(r,id)=>r.state?.documents?.find(d=>d.id===(typeof r.document==='string'?r.document:r.document?.id))||r.state?.documents?.find(d=>d.job===id&&d.status!=='void');
  function costValues(form){return Object.fromEntries(['rate','hours','material','external'].map(k=>[k,form.elements[k].value===''?null:Number(form.elements[k].value)]));}
  function costComplete(v,a){return v.rate>0&&[v.rate,v.material,v.external].every(x=>x!=null&&Number.isFinite(x)&&x>=0)&&
    (v.hours!=null?Number.isFinite(v.hours)&&v.hours>=0:mechCalcGesamtzeit(a)>0&&!mechHatLaufendeSession(a));}
  async function openInternal(id){
    if(!admin())return;const a=job(id);if(!internal(a))return;
    if(!a.internFahrzeugId){showToast('Im internen Auftrag zuerst das eigene Fahrzeug zuordnen.','warning');return;}
    if(!await leave()||!admin())return;
    const s=begin(id,'internal'),vehicle=Number(a.internFahrzeugId);s.vehicle=vehicle;
    if(!a.datum){
      root().querySelector('.avb-body').innerHTML='<p role="alert">Das Arbeitsdatum fehlt. Ergänze es im internen Auftrag, damit die Kosten zur richtigen Besitzperiode gehören.</p><button type="button" class="btn btn-primary" id="avb-fix-date">Arbeitsdatum ergänzen</button>';
      el('avb-fix-date').onclick=()=>{if(!valid(s))return;clear();ahSheet.close();openModal('auftrag',id);aeShowPane('plan');el('a-datum-btn')?.scrollIntoView({block:'center'});el('a-datum-btn')?.focus();};return;
    }
    try{
      await ahSyncFlush();if(!valid(s)||!clean())throw Error('AH_SESSION_CHANGED');
      const [history,costs]=await Promise.all([read(s,vehicle),ahSyncRpc('ah_cost_sheet',{p_job:a.id})]);if(!valid(s))return;
      const current=job(id);if(!internal(current)||current.internFahrzeugId!==vehicle)throw Error('AH_VEHICLE_CHANGED');
      const documents=(history.documents||[]).filter(d=>d.job===a.id&&d.kind==='internal'&&d.status!=='void');
      if(documents.length>1)throw Error('AH_COST_CONFLICT');
      if(documents[0]&&documents[0].status==='final'){showDocument(s,documents[0],vehicle);return;}
      const savedCost=costs.find(c=>c.job===a.id),previous=documents[0];
      const saved=previous?{...savedCost,...(previous.snapshot||previous.data)?.values}:savedCost,periods=history.periods||[],basis=ahSyncCopy(current);
      const body=root().querySelector('.avb-body');
      const input=(k,label,max)=>'<label>'+label+'<input name="'+k+'" inputmode="decimal" type="number" step="0.01" min="'+(k==='rate'?'0.01':'0')+'" max="'+max+'" value="'+esc(saved?.[k]??'')+'"></label>';
      body.innerHTML='<p>'+esc(title(current))+'</p><p>Eigenes Fahrzeug · ID '+vehicle+'</p><form id="avb-cost-form">'+
        '<label>Besitzperiode<select name="period" required><option value="">Bewusst zuordnen</option>'+periods.map(p=>'<option value="'+esc(p.id)+'">'+esc((p.boughtOn||p.acquired||p.purchaseDate||p.acquiredOn||'Ankaufdatum unbekannt')+' · '+(p.soldOn||p.sold||p.saleDate||'Im Eigenbestand'))+'</option>').join('')+'</select></label>'+
        input('rate','Interne Arbeitskosten pro Stunde · CHF',100000)+input('hours','Tatsächliche Stunden · leer für gestempelte Zeit',10000)+
        '<small>Gestempelt '+(mechCalcGesamtzeit(current)/3600000).toFixed(2)+' h'+(mechHatLaufendeSession(current)?' · Uhr läuft':'')+'. Unbekannt bleibt leer.</small>'+
        input('material','Materialeinkauf netto · CHF',10000000)+input('external','Fremdleistungen und weitere direkte Kosten · CHF',10000000)+
        '<small>0 nur eintragen, wenn tatsächlich keine Kosten entstanden sind. Leere Werte ergeben einen ausdrücklich unvollständigen Beleg.</small>'+
        '<label class="avb-check"><input type="checkbox" name="reviewed" required>Fahrzeug, Periode, tatsächlich erbrachte Arbeit und Kosten geprüft.</label>'+
        '<button class="btn btn-primary" type="submit">Interne Rechnung speichern</button></form>';
      const form=el('avb-cost-form'),active=periods.filter(p=>!p.sold&&!p.saleDate&&!p.soldOn&&!['sold','closed'].includes(p.status));
      if(previous&&periods.some(p=>p.id===previous.period))form.elements.period.value=previous.period;
      else if(active.length===1)form.elements.period.value=active[0].id;
      form.oninput=()=>{s.dirty=true;note(s,'');form.querySelector('[type=submit]').textContent=costComplete(costValues(form),current)?'Interne Rechnung speichern':'Unvollständigen Beleg speichern';};
      form.onsubmit=async e=>{
        e.preventDefault();if(!valid(s)||s.busy||!form.reportValidity())return;
        const values=costValues(form),period=form.elements.period.value;
        s.busy=true;form.inert=true;form.querySelector('button').disabled=true;
        try{
          if(!same(job(id),basis))throw Error('AH_JOB_VERSION');
          const costRev=savedCost?.revision||0;
          const unchanged=savedCost&&same(values,{rate:savedCost.rate,hours:savedCost.hours??null,material:savedCost.material,external:savedCost.external});
          const result=await mutate(s,'internal_receipt',vehicle,previous?.id||null,history.rev,{job:a.id,period,costRev,jobVersion:current.updatedAt??null,reviewed:true,...(!unchanged?{values}:{})});
          s.dirty=false;const doc=resultDocument(result,a.id);
          if(doc)showDocument(s,doc,vehicle);else{body.textContent='Interner Beleg gespeichert. Den Verlauf für die Belegnummer öffnen.';note(s,'Gespeichert. Keine Kundenforderung erstellt.');}
        }catch(e){note(s,error(e));}finally{if(valid(s)){s.busy=false;form.inert=false;const b=form.querySelector('button');if(b)b.disabled=false;}}
      };
    }catch(e){note(s,error(e));}
  }
  function documentHTML(doc){
    const x=doc.snapshot||{},v=x.values||x.costs||{},f=x.vehicle||x.fahrzeug||{},hours=v.hours??x.lines?.find(l=>l.text==='Arbeit')?.hours;
    const kind=doc.kind==='free'||doc.kind==='gratis'||doc.kind==='benefit'||doc.kind==='free_service'?'Gratis-Leistungsnachweis':'Interne Rechnung';
    return '<article class="avb-document"><h2>'+kind+'</h2><p>'+esc(doc.number||doc.nr||'Nummer ausstehend')+' · '+esc(doc.date||doc.day||'Datum prüfen')+'</p>'+
      '<p>'+esc([f.kennzeichen,f.marke,f.modell,f.id?'Fahrzeug-ID '+f.id:''].filter(Boolean).join(' · '))+'</p>'+
      '<p>'+esc(x.description||x.job?.beschreibung||x.job?.description||doc.text||(doc.job?'Auftrag '+doc.job:''))+'</p>'+
      (kind==='Interne Rechnung'?'<dl><dt>Arbeitszeit</dt><dd>'+esc(hours==null?'Unbekannt':hours+' h')+'</dd><dt>Interner Stundenansatz</dt><dd>'+money(v.rate)+'</dd><dt>Material</dt><dd>'+money(v.material)+'</dd><dt>Fremdkosten</dt><dd>'+money(v.external)+'</dd><dt>Interne Kosten total</dt><dd>'+money(doc.total??x.total)+'</dd></dl>':'<p>Forderung CHF 0.00 · '+esc(x.scope||doc.scope||'Zugesagte Leistung erfüllt')+'</p>')+
      '<p><strong>'+esc(doc.status==='void'?'Storniert':doc.complete===false?'Unvollständig · ungeklärte Werte prüfen':'Gespeichert')+'</strong></p><small>Geschützter interner Beleg. Keine Kundenrechnung, keine Zahlungsreferenz, kein Versand.</small></article>';
  }
  function showDocument(s,doc,vehicle){
    if(!valid(s))return;s.dirty=false;s.document=doc.id;
    root().querySelector('.avb-body').innerHTML=documentHTML(doc)+'<button type="button" class="btn btn-secondary" id="avb-print">Druckansicht öffnen</button>';
    el('avb-print').onclick=()=>printDocument(vehicle,doc.id);note(s,'Beleg im internen Fahrzeugverlauf gespeichert.');
  }
  async function openDocument(vehicle,id){
    if(!admin()||!await leave())return;const s=begin(0,'document');s.vehicle=Number(vehicle);
    try{const h=await read(s,Number(vehicle)),doc=h.documents?.find(d=>d.id===id);if(!doc)throw Error('AH_DOCUMENT_MISSING');showDocument(s,doc,Number(vehicle));}catch(e){note(s,error(e));}
  }
  async function printDocument(vehicle,id){
    if(!admin())return;const token=scope(),w=window.open('','_blank');if(!w){showToast('Druckfenster nicht geöffnet. Popups für diese bewusste Druckaktion erlauben.','warning');return;}prints.set(w,token);
    try{
      const h=await ahSyncRpc('ah_vehicle_history',{p_action:'read',p_vehicle:vehicle});
      if(!admin()||scope()!==token||!responseFor(h,vehicle))throw Error('AH_SESSION_CHANGED');const doc=h.documents?.find(d=>d.id===id);if(!doc)throw Error('AH_DOCUMENT_MISSING');
      w.document.write('<!doctype html><html lang="de-CH"><meta charset="utf-8"><title>Interner Fahrzeugbeleg</title><style>body{font:16px/1.5 system-ui;color:#172334;max-width:760px;margin:32px}dl{display:grid;grid-template-columns:1fr 1fr}dd{text-align:right}small{display:block;border-top:1px solid #bbb;padding-top:16px}button{padding:12px}@media print{button{display:none}}</style><body>'+documentHTML(doc)+'<button type="button" onclick="window.print()">Drucken</button></body></html>');w.document.close();
    }catch(e){try{w.close();}catch{}prints.delete(w);if(state)note(state,error(e));}
  }
  const lineBasis=rows=>JSON.stringify(rows.map(p=>[p.typ,p.beschreibung,Number(p.menge),Number(p.preis),Number(p.rabatt||0)]));
  function invoiceProblem(a){
    if(!pendingInvoice)return '';
    return !admin()||pendingInvoice.scope!==scope()||pendingInvoice.job!==a?.id||pendingInvoice.source!==ahInvoiceSource||pendingInvoice.signature!==lineBasis(_positionen)?
      'Die geprüfte Gratisleistung passt nicht mehr zu diesem Entwurf. Zusage und Positionen erneut prüfen.':'';
  }
  function invoicePayload(a,lines){
    if(!pendingInvoice)return null;
    if(invoiceProblem(a)||pendingInvoice.signature!==lineBasis(lines))throw Error('AH_VEHICLE_REDEMPTION_CHANGED');
    const {vehicle,rev,promise,positions}=pendingInvoice;return {vehicle,rev,promise,qty:1,positions,reviewed:true,scopeConfirmed:true};
  }
  function invoiceReminder(a){return admin()&&!pendingInvoice&&invoiceHint?.scope===scope()&&invoiceHint.job===a?.id&&invoiceHint.openBenefits>0?'Für dieses Fahrzeug ist eine Gratisleistung offen. Prüfen, ob die ausgeführte Arbeit davon gedeckt ist.':'';}
  function invoiceReviewKey(a){
    if(!admin())return null;
    if(pendingInvoice?.scope===scope()&&pendingInvoice.job===a?.id)return JSON.stringify(['selected',pendingInvoice.rev,pendingInvoice.promise]);
    return invoiceHint?.scope===scope()&&invoiceHint.job===a?.id?JSON.stringify(['hint',invoiceHint.rev]):null;
  }
  async function beforeIssue(a){
    if(!admin())return false;if(!a?.fahrzeugId)return ahCheckDraft(true);if(internal(a))return false;if(pendingInvoice)return !invoiceProblem(a)&&ahCheckDraft(true);
    const token=scope(),source=ahInvoiceSource,id=a.id;
    const h=await ahSyncRpc('ah_vehicle_history',{p_action:'hint',p_vehicle:a.fahrzeugId,p_data:{job:id}});
    if(!admin()||scope()!==token||source!==ahInvoiceSource||Number(val('r-auftrag'))!==id||!responseFor(h,a.fahrzeugId))throw Error('AH_SESSION_CHANGED');
    const previous=invoiceHint;invoiceHint={scope:token,job:id,rev:h.rev,openBenefits:Number(h.openBenefits??h.openServices)||0};
    if(invoiceHint.openBenefits>0&&(!previous||previous.rev!==h.rev)){
      const n=el('avb-invoice');if(n){n.hidden=false;n.textContent='Zugesagte Leistung inzwischen geändert. Vor dem Verrechnen prüfen.';const b=document.createElement('button');b.type='button';b.textContent='Gratisleistung prüfen';b.className='btn btn-secondary';b.onclick=()=>openBenefit(id);n.append(b);}
      ahCheckDraft(true);return false;
    }
    return ahCheckDraft(true);
  }
  async function mountInvoice(a){
    resetInvoice();if(!admin()||!a?.fahrzeugId||internal(a)||a.gratisErledigt)return;
    let n=el('avb-invoice');if(!n){n=document.createElement('aside');n.id='avb-invoice';n.hidden=true;el('qi-proposal')?.after(n);}
    const token=scope(),request=++hintSerial,id=a.id,source=ahInvoiceSource;
    try{
      const h=await ahSyncRpc('ah_vehicle_history',{p_action:'hint',p_vehicle:a.fahrzeugId,p_data:{job:id}});
      if(!admin()||scope()!==token||request!==hintSerial||source!==ahInvoiceSource||Number(val('r-auftrag'))!==id||!el('modal-rechnung')?.classList.contains('open'))return;
      if(!responseFor(h,a.fahrzeugId))throw Error('AH_SESSION_CHANGED');
      invoiceHint={scope:token,job:id,rev:h.rev,openBenefits:Number(h.openBenefits??h.openServices)||0};ahCheckDraft();
      if(!((h.openBenefits??h.openServices)>0||h.hints?.length)){n.hidden=true;return;}
      n.hidden=false;n.replaceChildren();const label=document.createElement('p');label.textContent='Zugesagte Leistung offen. Vor dem Verrechnen prüfen.';
      const b=document.createElement('button');b.type='button';b.className='btn btn-secondary';b.textContent='Gratisleistung prüfen';b.onclick=()=>openBenefit(id);n.append(label,b);
    }catch{if(admin()&&scope()===token&&request===hintSerial){n.hidden=false;n.textContent='Zugesagte Leistungen konnten nicht geprüft werden. Vor dem Verrechnen den Fahrzeugverlauf prüfen.';}}
  }
  async function openBenefit(id){
    if(!admin())return;const a=job(id);if(!a?.fahrzeugId||internal(a)||!await leave())return;
    const s=begin(id,'benefit'),vehicle=a.fahrzeugId,source=ahInvoiceSource,original=lineBasis(_positionen),basis=ahSyncCopy(a);s.vehicle=vehicle;
    try{
      const h=await read(s,vehicle),promises=(h.promises||[]).filter(p=>p.eligible===true&&p.remaining>0);
      const body=root().querySelector('.avb-body');
      body.innerHTML='<p>'+esc(title(a))+'</p><p>Nur bestätigte ausgeführte Leistungen übernehmen. Die Zusage wird erst mit dem Beleg einmalig verbraucht.</p>'+
        '<form id="avb-benefit-form"><label>Zusage<select name="promise" required><option value="">Bewusst auswählen</option>'+promises.map(p=>'<option value="'+esc(p.id)+'">'+esc((p.scope||p.text||p.description||'Leistung prüfen')+' · '+p.remaining+' offen')+'</option>').join('')+'</select></label>'+
        '<fieldset><legend>Welche Rechnungspositionen sind vollständig gedeckt?</legend>'+_positionen.map((p,i)=>'<label class="avb-check"><input type="checkbox" name="line" value="'+i+'">'+esc(p.menge+' × '+p.beschreibung+' · '+money(p.preis))+'</label>').join('')+'</fieldset>'+
        '<label class="avb-check"><input type="checkbox" name="scope" required>Umfang, gültiger Anspruch dieses Halters und tatsächlich erbrachte Arbeit geprüft.</label>'+
        '<button type="submit" class="btn btn-primary">Gewählte Positionen als Gratisleistung übernehmen</button>'+
        '<details><summary>Gesamter Auftrag ist gratis</summary><p>Nur wenn der gesamte Auftrag von dieser Zusage gedeckt und abgeschlossen ist. Es entsteht ein Leistungsnachweis mit CHF 0, keine Kundenrechnung.</p><label class="avb-check"><input type="checkbox" name="whole">Gesamter ausgeführter Auftrag ist gedeckt.</label><button type="button" id="avb-whole">Gratis-Leistungsnachweis speichern</button></details></form>';
      const form=el('avb-benefit-form');form.onchange=()=>{s.dirty=true;note(s,'');};
      function check(){
        if(!valid(s)||s.busy||!form.elements.promise.value||!form.elements.scope.checked)return false;
        if(!same(job(id),basis)||source!==ahInvoiceSource||original!==lineBasis(_positionen)||Number(val('r-auftrag'))!==id){note(s,'Auftrag oder Rechnungsentwurf geändert. Erneut prüfen.');return false;}return true;
      }
      form.onsubmit=e=>{
        e.preventDefault();if(!check())return;
        const positions=[...form.querySelectorAll('[name=line]:checked')].map(e=>Number(e.value));
        if(!positions.length){note(s,'Die gedeckten Positionen bewusst auswählen.');return;}
        if(positions.some(i=>!_positionen[i]?.beschreibung?.trim()||!(_positionen[i].menge>0)||!Number.isFinite(_positionen[i].preis)||el('ppreis-'+_positionen[i]._id)?.value==='')){note(s,'Offene Preise oder Mengen zuerst im Rechnungsentwurf klären.');return;}
        if(pendingInvoice){note(s,'Zuerst die bestehende Gratiszuordnung im Rechnungsentwurf zurücknehmen. Deine übrigen Positionen bleiben erhalten.');return;}
        const discounts=positions.map(i=>({id:_positionen[i]._id,rebate:Number(_positionen[i].rabatt||0)}));
        positions.forEach(i=>{_positionen[i].rabatt=100;});
        pendingInvoice={scope:scope(),job:id,source,vehicle,rev:h.rev,promise:form.elements.promise.value,positions,discounts,signature:lineBasis(_positionen)};
        s.dirty=false;clear();renderPositionen();ahCheckDraft();
        const n=el('avb-invoice');if(n){
          n.hidden=false;n.textContent='Gratisleistung geprüft · '+positions.length+' Position(en) mit 100 % Rabatt. Einlösung erfolgt mit dem Ausstellen.';
          const remove=document.createElement('button');remove.type='button';remove.className='btn btn-secondary';remove.textContent='Gratiszuordnung zurücknehmen';
          remove.onclick=()=>{
            if(!admin()||pendingInvoice?.scope!==scope()||pendingInvoice.job!==id||Number(val('r-auftrag'))!==id)return;
            for(const old of pendingInvoice.discounts){const p=_positionen.find(p=>p._id===old.id);if(p&&Number(p.rabatt)===100)p.rabatt=old.rebate;}
            pendingInvoice=null;renderPositionen();ahCheckDraft();void mountInvoice(job(id));
          };n.append(remove);
        }
      };
      el('avb-whole').onclick=async()=>{
        if(!check())return;if(!form.elements.whole.checked){note(s,'Die vollständige Deckung des Auftrags ausdrücklich bestätigen.');return;}
        s.busy=true;form.inert=true;el('avb-whole').disabled=true;
        try{
          const result=await mutate(s,'redeem',vehicle,form.elements.promise.value,h.rev,{job:id,qty:1,jobVersion:basis.updatedAt??null,reviewed:true,scopeConfirmed:true});
          s.dirty=false;await ahSyncRefresh();if(!valid(s))return;
          const doc=resultDocument(result,id);
          resetInvoice();closeModal('rechnung');if(doc)showDocument(s,doc,vehicle);else note(s,'Leistungsnachweis gespeichert. Keine Kundenforderung erstellt.');
        }catch(e){note(s,error(e));}finally{if(valid(s)){s.busy=false;form.inert=false;const b=el('avb-whole');if(b)b.disabled=false;}}
      };
      if(!promises.length)note(s,'Keine aktuell einlösbare Zusage. Gültigkeit, Halter und Verlauf prüfen.');
    }catch(e){note(s,error(e));}
  }
  async function mountJobHint(id,n){
    const a=job(id);if(!n||!signed()||!a?.fahrzeugId||internal(a))return;
    const token=scope(),stamp=ahSyncUuid(),fid=a.fahrzeugId,kid=a.kundeId;n.hidden=true;hints.set(n,{token,id,stamp});
    try{
      const h=await ahSyncRpc('ah_vehicle_history',{p_action:'hint',p_vehicle:a.fahrzeugId,p_data:{job:a.id}});
      if(!signed()||scope()!==token||!n.isConnected||hints.get(n)?.stamp!==stamp||job(id)?.fahrzeugId!==fid||job(id)?.kundeId!==kid||!responseFor(h,fid))return;
      const texts=(h.hints||[]).filter(x=>typeof x.text==='string').map(x=>x.text+' · '+x.remaining+' offen');
      n.textContent=texts.join(' · ');n.hidden=!texts.length;
    }catch{if(hints.get(n)?.stamp===stamp){n.hidden=true;n.replaceChildren();}}
  }
  setInterval(()=>{
    if(state&&(!admin()||state.scope!==scope()))reset();
    if(pendingInvoice&&(!admin()||pendingInvoice.scope!==scope()))resetInvoice();
    for(const [w,token] of prints){if(w.closed){prints.delete(w);continue;}if(!admin()||token!==scope()){try{w.close();}catch{}prints.delete(w);}}
    for(const [n,h] of hints){if(!n.isConnected){hints.delete(n);continue;}if(!signed()||h.token!==scope()){n.hidden=true;n.replaceChildren();hints.delete(n);}}
  },250);
  return Object.freeze({openInternal,openDocument,mountInvoice,mountJobHint,invoiceProblem,invoiceReminder,invoiceReviewKey,beforeIssue,invoicePayload,reset,resetInvoice});
})();
