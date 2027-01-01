/* Gemeinsame Kontaktprüfung: kein automatischer Versand. */
const ahContact=(()=>{
const purposes={appointment_invite:'Einladung zur Terminvereinbarung',appointment_reminder:'Gebuchter Terminhinweis',marketing:'Marketing',job_message:'Vereinbarte Auftragsnachricht'};
const topics={service:'Service',mfk:'MFK',wheels:'Saisonwechsel',campaign:'Kampagne',birthday:'Geburtstag',radar_offer:'Fahrzeugangebot',offer:'Fahrzeugangebot',warranty_expiry:'Garantieablauf',reactivation:'Wiederkontakt'};
const statuses={proposal:'Vorschlag prüfen',draft:'Entwurf prüfen',approved:'Admin-Freigabe erteilt',review:'Zuordnung prüfen',suppressed:'Passender Termin vorhanden',invalidated:'Grundlage geändert – erneut prüfen',claimed:'Übergabe offen – Versand prüfen',confirmed:'Kontakt bestätigt',deferred:'Zurückgestellt',rejected:'Verworfen'};
let state=null,scope='',pending=null,resync=false,last=0,seq=0,error='',busy=false,options={},selected=new Map(),dirty=new Map(),editors=new Map(),editorBases=new Map(),extras=new Map();
const d=()=>el('acr-dialog');
const can=()=>typeof AH_SYNC!=='undefined'&&ahSales.allowed()&&AH_SYNC.phase==='ready'&&CURRENT_PROFILE?.aktiv!==false&&AH_SYNC.actor===CURRENT_USER?.id&&AH_SYNC.garage===String(CURRENT_PROFILE?.garage_id);
const key=()=>[AH_SYNC.epoch,AH_SYNC.garage,AH_SYNC.actor,CURRENT_PROFILE?.rolle,ahStorage.live].join(':');
const name=k=>k?.firma||[k?.vorname,k?.nachname].filter(Boolean).join(' ')||'Kunde prüfen';
const car=f=>[f?.kennzeichen,f?.marke,f?.modell].filter(Boolean).join(' · ')||'Fahrzeug prüfen';
const customer=id=>db.kunden.find(k=>String(k.id)===String(id)&&!k.geloescht);
const vehicle=id=>db.fahrzeuge.find(f=>String(f.id)===String(id)&&!f.geloescht);
function message(e){
 const text=e?.message||'';
 if(/AH_INQUIRY_OPEN/.test(text))return 'Offene Terminanfrage zuerst am Empfang prüfen.';
 if(/CONFLICT/.test(text))return 'Auf einem anderen Gerät geändert. Beide Fassungen prüfen; eigene Angaben bleiben erhalten.';
 if(/ADMIN|42501|SESSION/.test(text))return 'Zugriff geändert. Keine Übergabe möglich.';
 if(/APPOINTMENT/.test(text))return 'Nur einen gültigen, noch ausstehenden Kundentermin bestätigen. Datum, Uhrzeit und Status prüfen.';
 if(/CALENDAR/.test(text))return 'Kalenderprüfung nicht verfügbar. Keine Freigabe oder Übergabe möglich.';
 if(/CUSTOMER|VEHICLE/.test(text))return 'Kunde, aktuelles Fahrzeug und Halter eindeutig zuordnen.';
 if(/CONSENT/.test(text))return 'Zweck, aktuelle Adresse und Nachweis der Kontaktberechtigung prüfen.';
 if(/ATTESTATION/.test(text))return 'Die konkret angezeigten Angaben ausdrücklich prüfen.';
 if(/CONTACT_DUE/.test(text))return 'Fälligkeit, Datum, Radsatz und Quelle prüfen.';
 if(/CONTACT_DRAFT/.test(text))return 'Text, Kanal, Betreff und offene Platzhalter prüfen.';
 if(/CONTACT_CLOSED/.test(text))return 'Dieser Vorgang ist bereits übergeben oder abgeschlossen. Verlauf prüfen.';
 if(/PGRST202|42883/.test(e?.code))return 'Die lokale Kontaktmigration ist noch nicht eingerichtet.';
 return 'Kontaktprüfung nicht verfügbar. Verbindung und aktuellen Stand prüfen.';
}
function note(text){const n=el('acr-status');if(n)n.textContent=text;}
function reset(){seq++;scope='';options={};state=null;pending=null;resync=false;last=0;error='';busy=false;selected.clear();dirty.clear();editors.clear();editorBases.clear();extras.clear();if(d()?.open)d().close();d()?.replaceChildren();if(el('stat-service-faellig'))el('stat-service-faellig').textContent='–';if(el('stat-service-sub'))el('stat-service-sub').textContent='Gemeinsame Prüfung ausstehend';const n=el('acr-today');if(n){n.hidden=true;n.replaceChildren();}}
const current=token=>can()&&scope===key()&&token===seq;
async function rpc(action,{id=null,rev=null,data={}}={}){
 if(!can()||scope!==key())throw Error('AH_SESSION_CHANGED');
 const token=seq,result=await ahSyncRpc('ah_contact_manage',{p_action:action,p_id:id,p_rev:rev,p_data:data,...(!['read','state','daily'].includes(action)?{p_request:ahSyncUuid()}:{})});
 if(!current(token))throw Error('AH_SESSION_CHANGED');return result;
}
function waiting(p){return ahEmpfangHinweise.requested(p,globalThis.ahAnfragen?.pendingMatches?.()||[]);}
function today(){
 const n=el('acr-today');if(!n)return;
 if(!can()||scope!==key()||!state&&!error){n.hidden=true;n.replaceChildren();return;}
 const problem=error?'Erinnerungen nicht verfügbar · Erneut prüfen':AH_SYNC.conflict||AH_SYNC.outbox.length?'Änderungen zuerst abgleichen · Neu prüfen':'';
 const rows=problem?[]:ahEmpfangHinweise.collect(state,db,ahShared.ready?loadReifenlager():[],globalThis.ahAnfragen?.pendingMatches?.()||[]);
 const bills=!problem&&ahBills.revision>=0&&!ahBills.pending()&&!ahBills.busy&&db.rechnungen.some(r=>!r.geloescht&&r.status!=='storniert'&&rMahnInfo(r).ueberfaellig);
 const token=seq;
 ahEmpfangHinweise.render(n,{rows,problem,bills,go(action,row){
  if(!current(token))return reset();
  if(action==='retry')return void sync(true);
  if(action==='bills')return dashMahnGo('ueberfaellig');
  if(action==='all')return void open();
  if(row.waiting)return void globalThis.ahAnfragen?.open();
  const {id,vehicle,topic,setId}=row;
  void open({title:row.label+' prüfen',ids:id?[id]:[],vehicle,topic,setId,importLegacy:!id});
 }});
}
async function sync(force=false){
 if(!can()){if(scope||state)reset();return null;}if(scope!==key()){reset();scope=key();}if(pending){if(force)resync=true;return pending;}
 if(!force&&Date.now()-last<10000){today();return state;}const token=seq;
 pending=(async()=>{try{
  const next=await rpc('daily');if(!current(token)||resync)return null;
  const changed=JSON.stringify(next)!==JSON.stringify(state);state=next;last=Date.now();error='';
  for(const [id,rev] of selected)if(!next.proposals.some(p=>p.id===id&&p.rev===rev&&p.current!==false))selected.delete(id);
  today();if(changed&&typeof renderServiceKachel==='function')renderServiceKachel();if(d().open&&!busy&&changed){if(dirty.size||editors.size||extras.size){for(const check of d().querySelectorAll('input[id$=reviewed]'))check.checked=false;selected.clear();el('acr-approve').disabled=true;note('Neuer gemeinsamer Stand verfügbar. Ungespeicherte Angaben bleiben erhalten; vor Freigabe neu prüfen.');}else render();}
  if(changed&&el('page-verkauf')?.classList.contains('active'))void ahSales.sync();return state;
 }catch(e){if(current(token)){error=message(e);today();if(d().open)note(error);}return null;}finally{if(current(token)){pending=null;if(resync){resync=false;return await sync(true);}}}})();return pending;
}
function recallFor(customerKey,fid){
 if(!can()||!state||error||scope!==key()||!customerKey.startsWith('a:'))return null;
 const p=state.proposals.find(p=>p.current!==false&&!waiting(p)&&p.purpose==='appointment_invite'&&['service','mfk'].includes(p.topic)&&String(p.customer)===customerKey.slice(2)&&String(p.vehicle)===String(fid)&&['proposal','draft','approved'].includes(p.status));
 return p?{kind:topics[p.topic]||p.topic,when:p.due,due:p.due,dueId:p.dueId,channel:p.channel,reason:(topics[p.topic]||p.topic)+' · '+p.reason,priority:p.due<=state.day?0:1,proposalId:p.id}:null;
}
function clean(p){const out={};for(const k of ['purpose','customer','vehicle','topic','job','setId','dueId','due','channel','text','subject','language'])if(p[k]!=null&&p[k]!=='')out[k]=p[k];out.subject=p.subject||'';return out;}
async function mutate(action,p,data={}){
 if(['claim','approve'].includes(action)&&waiting(state?.proposals.find(x=>x.id===p?.id)||p))throw Error('Offene Terminanfrage zuerst am Empfang prüfen.');
 const r=await rpc(action,{id:p?.id,rev:p?.rev??0,data});if(r.proposal&&state){state.proposals=state.proposals.filter(x=>x.id!==r.proposal.id).concat(r.proposal);selected.delete(r.proposal.id);}if(r.ok===false)throw Error(r.reason||'Prüfung hat sich geändert');return r;
}
async function claimApproved(p){
 if(!can()||scope!==key())throw Error('AH_SESSION_CHANGED');if(AH_SYNC.outbox.length||AH_SYNC.conflict)throw Error('Bitte zuerst offene Änderungen synchronisieren.');
 const r=await mutate('claim',p);if(!r.handoff||r.replayed)throw Error(r.reason||'Übergabe wurde bereits beansprucht. Verlauf prüfen.');return {id:r.proposal.id,rev:r.proposal.rev,claim:r.proposal.claim,...r.handoff};
}
function bookingPlan(a){const base=['kundeId','fahrzeugId','beschreibung','datum','ankunft','abholung','abholDatum','status','mechanikerName','geplantH','geloescht','auftragstyp','mfkDatum','ersatzwagen'].map(key=>a?.[key]??null);return Object.hasOwn(a||{},'reifenPlan')?base.concat([a.reifenPlan]):base;}
function reviewBasis(input,review){
 const k=customer(input.customer),f=vehicle(input.vehicle),a=input.job?db.auftraege.find(a=>String(a.id)===String(input.job)):null;
 const value=(x,key)=>x?.[key]??null;
 const plan=a?bookingPlan(a).concat(['kundenBuchungAm','terminBestaetigtAm','eingetroffenAm','abgeholtAm'].map(key=>value(a,key))):null;
 return {customer:['id','vorname','nachname','firma','email','mobile','status','geloescht'].map(key=>value(k,key)),vehicle:[{id:value(f,'id'),customer:value(f,'kundeId'),vin:value(f,'vin'),history:value(f,'besitzHistory')},...['marke','modell','kennzeichen','status','geloescht'].map(key=>value(f,key))],plan,set:input.setId?review.expectedSet??null:null};
}
async function handoff(input,review={}){
 if(!review.reviewed||!review.expectedDest)throw Error('Empfänger und Inhalt zuerst ausdrücklich prüfen.');if(!can())throw Error('AH_ADMIN_REQUIRED');
 const target=key();if(scope!==target){reset();scope=target;}const token=seq,source=JSON.parse(JSON.stringify(clean(input))),basis=JSON.parse(JSON.stringify(reviewBasis(source,review)));
 const check=()=>{if(!current(token)||key()!==target)throw Error('AH_SESSION_CHANGED');};
 const loaded=await sync(true);check();if(!loaded||error)throw Error('Kontaktprüfung nicht verfügbar. Keine Übergabe.');
 if(AH_SYNC.outbox.length||AH_SYNC.conflict)throw Error('Bitte zuerst offene Änderungen synchronisieren.');
 if(globalThis.ahAnfragen&&waiting(source))throw Error('Offene Terminanfrage zuerst am Empfang prüfen.');
 const existing=source.purpose==='appointment_invite'?state.proposals.find(p=>p.current!==false&&p.purpose===source.purpose&&p.dueId===source.dueId&&p.due===source.due&&String(p.vehicle)===String(source.vehicle)):null;
 if(existing&&['claimed','confirmed','rejected','deferred'].includes(existing.status))throw Error('Dieser Anlass ist bereits übergeben oder zurückgestellt. Verlauf prüfen.');
 if(existing&&existing.status!=='proposal'&&['text','subject','channel'].some(k=>(existing[k]||'')!==(source[k]||'')))throw Error('Der gemeinsame Entwurf wurde bereits bearbeitet. In den Erinnerungen zuerst beide Fassungen prüfen.');
 const r=await mutate('draft',existing,source);check();
 if(r.proposal.destination!==review.expectedDest||!r.proposal.reviewBasis||!ahSyncEqual(r.proposal.reviewBasis,basis))throw Error('Empfänger, Fahrzeug oder Termin geändert. Vorschau erneut prüfen.');
 const approved=await mutate('approve',r.proposal,{reviewed:true});check();const ticket=await claimApproved(approved.proposal);check();return ticket;
}
async function confirm(ticket){const r=await mutate('confirm',ticket,{sent:true,...(ticket.claim?{claim:ticket.claim}:{})});await sync(true);return r;}
function changed(row,p){
 dirty.set(p.id,{base:dirty.get(p.id)?.base||JSON.parse(JSON.stringify(p)),text:row.querySelector('[data-acr-text]').value,subject:row.querySelector('[data-acr-subject]').value,channel:row.querySelector('[data-acr-channel]').value});selected.delete(p.id);row.querySelector('[data-acr-select]').checked=false;el('acr-reviewed').checked=false;el('acr-approve').disabled=true;
 el('acr-discard').hidden=false;const claim=row.querySelector('[data-acr-action=claim]');if(claim)claim.disabled=true;note('Entwurf geändert. Speichern und erneut prüfen; die bisherige Freigabe gilt dafür nicht.');
}
function contactVehicleLabel(p){
 const values=p.reviewBasis?.campaign?.vehicles,ids=[...new Set((Array.isArray(values)?values:[]).map(x=>x.vehicle).filter(id=>Number.isSafeInteger(id)&&id>0))];
 if(ids.length)return ids.map(id=>car(vehicle(id))).join(' / ');
 return p.vehicle?car(vehicle(p.vehicle)):p.purpose==='marketing'?'Personenbezogene Nachricht':'Fahrzeug prüfen';
}
function rowHTML(p){
 const inquiry=waiting(p);
 const edits=dirty.get(p.id),v=edits?{...p,...edits}:p,closed=p.current===false||['claimed','confirmed','rejected','deferred'].includes(p.status),eligible=!inquiry&&['proposal','draft','approved'].includes(p.status)&&!edits&&!closed,conflict=edits?.base&&edits.base.rev!==p.rev;
 return `<article data-acr-id="${esc(p.id)}"><header><label class="acr-check"><input type="checkbox" data-acr-select ${eligible?'':'disabled'} ${selected.get(p.id)===p.rev?'checked':''}>${esc(name(customer(p.customer)))}</label><b>${esc(statuses[p.status]||p.status)}</b></header>
 <p>${esc(contactVehicleLabel(p))} · ${esc(topics[p.topic]||p.topic)}${p.due?' · '+esc(p.due):p.purpose==='appointment_invite'?' · Fälligkeit prüfen':p.purpose==='appointment_reminder'?' · Termin prüfen':''}</p><p>${esc(purposes[p.purpose])}${p.job?' · Auftrag '+esc(String(p.job)):''} · ${esc({de:'Deutsch',fr:'Français',it:'Italiano'}[p.language]||'Sprache prüfen')}</p>${conflict?`<details open><summary>Auf einem anderen Gerät geändert</summary><p>Gemeinsam gespeicherte Fassung: ${esc(p.text)}</p><p>Eigene Korrektur bleibt unten erhalten. Vor dem Abgleichen bei Bedarf kopieren.</p><button type="button" data-acr-action="latest">Eigene Änderung verwerfen und neuere Fassung übernehmen</button></details>`:''}${inquiry?'<p><strong>Offene Terminanfrage zuerst am Empfang prüfen.</strong></p>':''}<p data-acr-reason>${esc(p.reason||'Grund prüfen')}</p><p>Empfänger: <strong>${esc(p.destination||'Adresse fehlt')}</strong></p>
 ${p.basisChanged?'<p>Aktuelle Grundlage geändert. Dies ist die historische Übergabe.</p>':''}
 <label>Kanal<select data-acr-channel ${closed?'disabled':''}><option value="wa" ${v.channel==='wa'?'selected':''}>WhatsApp · manueller Entwurf</option><option value="mail" ${v.channel==='mail'?'selected':''}>E-Mail · manueller Entwurf</option></select></label>
 <label>Betreff<input data-acr-subject maxlength="140" value="${esc(v.subject||'')}" ${closed?'readonly':''}></label><label>Text<textarea data-acr-text rows="4" maxlength="1800" ${closed?'readonly':''}>${esc(v.text||'')}</textarea></label>
 <div class="acr-actions">${!closed?`<button type="button" data-acr-action="save" ${conflict?'disabled':''}>Entwurf speichern</button><button type="button" data-acr-action="claim" ${p.status==='approved'&&!edits&&!inquiry?'':'disabled'}>An App übergeben</button>`:''}
 ${p.status==='claimed'?'<label class="acr-check"><input type="checkbox" data-acr-sent>Ich habe die Nachricht tatsächlich versandt.</label><button type="button" data-acr-action="confirm" disabled>Versand bestätigen</button>':''}</div>
 ${!closed?'<details data-acr-more><summary>Mehr</summary><button type="button" data-acr-action="consent">Kontaktberechtigung prüfen</button><label>Begründung<input data-acr-reason-input maxlength="500"></label><label>Zurückstellen bis<input type="date" data-acr-until></label><button type="button" data-acr-action="defer">Zurückstellen</button><button type="button" data-acr-action="reject">Verwerfen</button></details>':''}
 ${p.status==='claimed'?'<p>Ein geöffneter Entwurf ist kein Kontakt. Bei unklarem App-Status zuerst extern prüfen; keine automatische zweite Übergabe.</p>':''}</article>`;
}
function reviewRows(rows,opts={}){
 if(!Object.hasOwn(opts,'ids'))return rows;
 const ids=new Set((Array.isArray(opts.ids)?opts.ids:[]).filter(id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)).map(id=>id.toLowerCase()));
 return rows.filter(p=>ids.has(String(p.id).toLowerCase()));
}
function render(){
 if(!can()||scope!==key())return reset();
 const expanded=new Set([...d().querySelectorAll('[data-acr-id] [data-acr-more][open]')].map(x=>x.closest('[data-acr-id]').dataset.acrId)),excluded=el('acr-excluded')?.open||false;
 const scroll=el('acr-body')?.scrollTop||0,more=el('acr-more')?.open||false,rows=reviewRows(state?.proposals||[],options),visible=rows.filter(p=>p.current!==false&&!['suppressed','rejected','deferred','confirmed'].includes(p.status)),folded=rows.filter(p=>!visible.includes(p));
 const allowed=new Set(rows.map(p=>p.id));for(const id of selected.keys())if(!allowed.has(id))selected.delete(id);
 d().innerHTML=`<header><h2 id="acr-title">${esc(typeof options.title==='string'?options.title.slice(0,100):Object.hasOwn(options,'ids')?'Kampagnenvorschläge prüfen':'Erinnerungen prüfen')}</h2><button type="button" id="acr-close">Schliessen</button></header><div id="acr-body"><p>Einladung und gebuchter Terminhinweis haben getrennte Freigaben. Nur eine ausdrücklich geprüfte Auswahl darf an eine externe App übergeben werden.</p><p id="acr-status" role="status" aria-live="polite">${esc(error)}</p>
 <div class="acr-toolbar"><button type="button" id="acr-refresh">Neu prüfen</button><span>${visible.length} offen · ${folded.length} zurückgehalten oder abgeschlossen</span></div><section id="acr-proposals">${visible.length?visible.map(rowHTML).join(''):'<p>Keine offenen Vorschläge. Fehlende Fälligkeiten und Kontaktberechtigungen unter «Mehr» prüfen.</p>'}</section>
 <details id="acr-excluded" ${excluded?'open':''}><summary>${folded.length} zurückgehaltene oder abgeschlossene Fälle</summary>${folded.map(rowHTML).join('')}</details><details id="acr-more" ${more||options.importLegacy?'open':''}><summary>Mehr · Fälligkeiten, Kontaktberechtigungen und Einstellungen</summary><div id="acr-due-editor"></div><div id="acr-consent-editor"></div><div id="acr-settings"></div><div id="acr-appointment-editor"></div></details></div>
 <footer><label class="acr-check"><input type="checkbox" id="acr-reviewed">Die konkret ausgewählten Empfänger, Kanäle und Texte sind geprüft.</label><button type="button" id="acr-approve" disabled>Auswahl freigeben</button><button type="button" id="acr-discard" ${dirty.size||editors.size||extras.size?'':'hidden'}>Ungespeichertes verwerfen</button></footer>`;
 el('acr-close').onclick=close;el('acr-discard').onclick=()=>{dirty.clear();editors.clear();editorBases.clear();extras.clear();selected.clear();render();note('Ungespeicherte Angaben verworfen.');};d().oninput=e=>{editorInput(e);extraInput(e);};d().onchange=e=>{editorInput(e);extraInput(e);};el('acr-refresh').onclick=async()=>{if(dirty.size||editors.size||extras.size)return note('Zuerst geänderte Angaben speichern oder bewusst verwerfen.');await sync(true);};
 el('acr-reviewed').onchange=()=>el('acr-approve').disabled=!selected.size||!el('acr-reviewed').checked;
 el('acr-approve').onclick=()=>run(async()=>{if(!el('acr-reviewed').checked||!selected.size)return;const chosen=[...selected].map(([id,rev])=>({id,rev}));selected.clear();el('acr-reviewed').checked=false;for(const p of chosen)await mutate('approve',p,{reviewed:true});});
 for(const row of d().querySelectorAll('[data-acr-id]')){
  const p=rows.find(p=>p.id===row.dataset.acrId);
  if(expanded.has(p.id)&&row.querySelector('[data-acr-more]'))row.querySelector('[data-acr-more]').open=true;
  const extra=extras.get(p.id);if(extra){const reason=row.querySelector('[data-acr-reason-input]'),until=row.querySelector('[data-acr-until]');if(reason){reason.value=extra.reason;until.value=extra.until;}else{const holding=document.createElement('p');holding.textContent='Ungespeicherte Begründung: '+extra.reason+' · '+extra.until;row.append(holding);}}
  row.querySelector('[data-acr-select]').onchange=e=>{if(e.target.checked)selected.set(p.id,p.rev);else selected.delete(p.id);el('acr-reviewed').checked=false;el('acr-approve').disabled=true;};
  for(const field of row.querySelectorAll('[data-acr-text],[data-acr-subject],[data-acr-channel]'))field.oninput=()=>changed(row,p);
  const sent=row.querySelector('[data-acr-sent]');if(sent)sent.onchange=()=>row.querySelector('[data-acr-action=confirm]').disabled=!sent.checked;
  for(const b of row.querySelectorAll('[data-acr-action]'))b.onclick=()=>{
   const action=b.dataset.acrAction;if(action==='latest'){dirty.delete(p.id);selected.delete(p.id);render();note('Neuere Fassung übernommen.');return;}if(action==='consent'){if(editors.has('acr-consent-editor'))return note('Zuerst die ungespeicherte Kontaktberechtigung prüfen.');el('acr-more').open=true;consentEditor(p.customer,p.purpose,p.channel);el('acr-consent-editor').scrollIntoView({block:'start'});return;}if(action==='claim')return launch(p);
   run(async()=>{if(action==='save'){const before=dirty.get(p.id),values=before||{text:row.querySelector('[data-acr-text]').value,subject:row.querySelector('[data-acr-subject]').value,channel:row.querySelector('[data-acr-channel]').value};await mutate('draft',before?.base||p,clean({...p,...values}));if(dirty.get(p.id)===before)dirty.delete(p.id);}
    else if(action==='confirm'){if(!sent.checked)return;await confirm(p);}else{const before=extras.get(p.id);await mutate(action,before?.base||p,{reason:row.querySelector('[data-acr-reason-input]').value,...(action==='defer'?{until:row.querySelector('[data-acr-until]').value}:{})});if(extras.get(p.id)===before)extras.delete(p.id);}});
  };
 }
 dueEditor();consentEditor();settingsEditor();appointmentEditor();restoreEditors();el('acr-body').scrollTop=scroll;
}
async function run(fn,editorId=null){
 if(busy)return;busy=true;const token=seq,savedEditor=editors.get(editorId);let feedback='';
 try{await fn();if(editorId&&editors.get(editorId)===savedEditor){editors.delete(editorId);editorBases.delete(editorId);}feedback='Gespeichert. Aktuellen Stand geprüft.';}catch(e){feedback=/^AH_/.test(e.message)?message(e):e.message;}
 finally{if(current(token)){busy=false;await sync(true);if(d().open){render();note(feedback);}}}
}
async function launch(p){
 if(busy||dirty.has(p.id))return;
 const tab=window.open('about:blank','_blank');if(!tab||tab.closed){note('Bitte Pop-ups für Autohelfer erlauben. Es wurde nichts übergeben.');return;}try{tab.opener=null;}catch{}
 return run(async()=>{try{
  const ticket=await claimApproved(p);if(!tab||tab.closed)throw Error('Die App konnte nicht geöffnet werden. Übergabe beansprucht; zuerst Verlauf prüfen.');
  const url=ticket.channel==='wa'?'https://wa.me/'+ticket.dest.replace(/\D/g,'')+'?text='+encodeURIComponent(ticket.text):'mailto:'+ticket.dest+'?subject='+encodeURIComponent(ticket.subject||'')+'&body='+encodeURIComponent(ticket.text);tab.location.href=url;
 }catch(e){if(tab&&!tab.closed)tab.close();throw e;}});
}
function dueEditor(){
 const cars=db.fahrzeuge.filter(f=>!f.geloescht&&f.status!=='inaktiv'&&customer(f.kundeId));
 el('acr-due-editor').innerHTML=`<h3>Fälligkeit gemeinsam führen</h3><label>Fahrzeug<select id="acr-vehicle"><option value="">Bewusst wählen</option>${cars.map(f=>`<option value="${f.id}">${esc(car(f))} · ${esc(name(customer(f.kundeId)))}</option>`).join('')}</select></label><label>Anlass<select id="acr-topic">${Object.entries(topics).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><label id="acr-due-set-label" hidden>Radsatz<select id="acr-due-set"></select></label><div id="acr-due-fields"></div>`;
 el('acr-vehicle').value=options.vehicle?String(options.vehicle):'';el('acr-topic').value=options.topic||'service';el('acr-vehicle').onchange=dueSets;el('acr-topic').onchange=dueSets;el('acr-due-set').onchange=dueFields;dueSets();
}
function dueSets(){
 const fid=Number(el('acr-vehicle').value),f=vehicle(fid),wheels=el('acr-topic').value==='wheels',select=el('acr-due-set');
 el('acr-due-set-label').hidden=!wheels;
 const rows=typeof loadReifenlager==='function'?loadReifenlager():[],counts=new Map();for(const r of rows)counts.set(r.id,(counts.get(r.id)||0)+1);
 const sets=f?rows.filter(r=>r.status==='eingelagert'&&r.kundeId===f.kundeId&&r.fahrzeugId===fid&&Number.isSafeInteger(r.id)&&r.id>0&&counts.get(r.id)===1):[];
 select.innerHTML=wheels?'<option value="">Bewusst wählen</option><option value="0">Kein bestimmter Satz · Kunde bringt mit</option>'+sets.map(r=>`<option value="${r.id}">${esc([r.einlagerungsNr?'Nr. '+r.einlagerungsNr:'Satz '+r.id,({winter:'Winter',sommer:'Sommer',allwetter:'Ganzjahres'})[r.saison]||'Saison ungeklärt',r.umfang==='komplett'?'mit Felgen':r.umfang==='reifen'?'ohne Felgen':'Umfang ungeklärt'].join(' · '))}</option>`).join(''):'<option value="0">Ohne Satzbezug</option>';
 select.value=wheels?(Number(options.vehicle)===fid&&options.topic==='wheels'&&options.setId!=null?String(options.setId):''):'0';dueFields();
}
function dueFields(){
 const fid=Number(el('acr-vehicle').value),topic=el('acr-topic').value,f=vehicle(fid),host=el('acr-due-fields');if(!f){host.innerHTML='<p>Fehlende Fälligkeit bleibt unbekannt.</p>';return;}
 if(topic==='wheels'&&el('acr-due-set').value===''){host.innerHTML='<p>Den betroffenen Satz oder «Kunde bringt mit» bewusst wählen.</p>';return;}
 const setId=Number(el('acr-due-set').value)||0;
 const old=state?.dues?.find(x=>String(x.vehicle)===String(fid)&&x.topic===topic&&Number(x.setId||0)===setId),legacy=typeof loadFzDetail==='function'?loadFzDetail(fid)||{}:{},field=topic==='service'?'naechsterService':'naechsteMfk';
 el('acr-due-editor').dataset.basis=JSON.stringify({key:fid+':'+topic+':'+setId,id:old?.id||null,rev:old?.rev||0});
 const suggested=topic!=='wheels'&&/^\d{4}-\d{2}-\d{2}$/.test(legacy[field]||'')?legacy[field]:'';
 host.innerHTML=`<p>Gemeinsamer Stand: ${old?esc(old.state==='date'?old.due:old.state==='none'?'Bewusst keine Fälligkeit':'Unbekannt'):'Unbekannt · noch nicht geprüft'}</p>${suggested?`<p>Lokaler Altwert: ${esc(suggested)}${legacy.serviceVorschlag===suggested&&!legacy.serviceManuell?' · rechnerischer Vorschlag, keine Herstellervorgabe':''}. Aktuellen Halter und Quelle prüfen.</p><button type="button" id="acr-legacy">Altwert in Entwurf übernehmen</button>`:''}${legacy.serviceAusgelassenBis?`<p>Lokale Zurückstellung bis ${esc(legacy.serviceAusgelassenBis)} · nicht automatisch übernommen. Betroffenen Vorschlag bewusst mit Grund zurückstellen.</p>`:''}
 <label>Stand<select id="acr-due-state"><option value="unknown">Unbekannt</option><option value="date">Datum bekannt</option><option value="none">Bewusst keine Fälligkeit</option></select></label><label>Fälligkeit<input type="date" id="acr-due-date"></label><label>Quelle<select id="acr-due-source"><option value="manual">Manuell überprüft</option><option value="legacy_reviewed">Altwert nach Prüfung</option></select></label><label class="acr-check"><input type="checkbox" id="acr-due-completed">Bereits erledigte Arbeiten geprüft; dieses Datum gehört zum nächsten Anlass.</label><label class="acr-check"><input type="checkbox" id="acr-due-reviewed">Aktuelles Fahrzeug, Halter und Fälligkeit geprüft.</label><button type="button" id="acr-due-save">Fälligkeit speichern</button>`;
 el('acr-due-state').value=old?.state||'unknown';el('acr-due-date').value=old?.due||'';
 el('acr-legacy')?.addEventListener('click',()=>{el('acr-due-state').value='date';el('acr-due-date').value=suggested;el('acr-due-source').value='legacy_reviewed';el('acr-due-reviewed').checked=false;editorInput({target:el('acr-due-date')});});
 for(const input of host.querySelectorAll('select,input:not([type=checkbox])'))input.oninput=()=>el('acr-due-reviewed').checked=false;
 el('acr-due-save').onclick=()=>run(async()=>{if(!el('acr-due-reviewed').checked)throw Error('Fahrzeug, Halter und Fälligkeit ausdrücklich prüfen.');const status=el('acr-due-state').value,when=el('acr-due-date').value;if(status==='date'&&!when)throw Error('Fälligkeitsdatum fehlt.');await rpc('due',{...editorBase('acr-due-editor',old),data:{customer:f.kundeId,vehicle:f.id,topic,...(setId?{setId}:{}),state:status,...(status==='date'?{due:when}:{}),source:el('acr-due-source').value,attested:true,...(el('acr-due-completed').checked?{completedReviewed:true}:{})}});options={vehicle:fid,topic,setId};},'acr-due-editor');
}
function consentEditor(kid=null,purpose='appointment_invite',channel='wa'){
 el('acr-consent-editor').innerHTML=`<h3>Kontaktberechtigung je Zweck</h3><label>Kunde<select id="acr-consent-customer"><option value="">Bewusst wählen</option>${db.kunden.filter(k=>!k.geloescht&&k.status!=='inaktiv').map(k=>`<option value="${k.id}">${esc(name(k))}</option>`).join('')}</select></label><label>Zweck<select id="acr-consent-purpose">${Object.entries(purposes).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><label>Kanal<select id="acr-consent-channel"><option value="wa">WhatsApp</option><option value="mail">E-Mail</option></select></label><div id="acr-consent-fields"></div>`;
 el('acr-consent-customer').value=kid||'';el('acr-consent-purpose').value=purpose;el('acr-consent-channel').value=channel;for(const id of ['acr-consent-customer','acr-consent-purpose','acr-consent-channel'])el(id).onchange=consentFields;consentFields();
}
function consentFields(){
 const kid=Number(el('acr-consent-customer').value),purpose=el('acr-consent-purpose').value,channel=el('acr-consent-channel').value,k=customer(kid),host=el('acr-consent-fields');if(!k){host.replaceChildren();return;}
 const old=state?.consents?.find(x=>String(x.customer)===String(kid)&&x.purpose===purpose&&x.channel===channel),dest=channel==='mail'?String(k.email||'').trim().toLowerCase():ahSales.contact(k).wa||'';
 el('acr-consent-editor').dataset.basis=JSON.stringify({key:[kid,purpose,channel].join(':'),id:old?.id||null,rev:old?.rev||0});
 host.innerHTML=`<p>Gemeinsamer Stand: ${esc(old?.state||'unknown')} · ${esc(old?.source||'Nachweis fehlt')}</p><label>Aktuelle Adresse<input id="acr-consent-dest" readonly value="${esc(dest)}"></label><p>Reparaturfreigaben und gespeicherte Gruppen sind keine Kontaktberechtigung. Bestehende Abmeldungen bleiben gesperrt.</p><label>Stand<select id="acr-consent-state"><option value="unknown">Unbekannt</option><option value="ok">Für diesen Zweck erlaubt</option><option value="stop">Abgemeldet / gesperrt</option></select></label><label>Nachweis / Quelle<input id="acr-consent-source" maxlength="500" value="${esc(old?.source||'')}"></label><label class="acr-check"><input type="checkbox" id="acr-consent-reviewed">Zweck, Kanal, aktuelle Adresse und Nachweis geprüft.</label><button type="button" id="acr-consent-save">Kontaktberechtigung speichern</button>`;
 el('acr-consent-state').value=old?.state||'unknown';for(const field of host.querySelectorAll('select,input:not([type=checkbox])'))field.oninput=()=>el('acr-consent-reviewed').checked=false;
 el('acr-consent-save').onclick=()=>run(async()=>{if(!el('acr-consent-reviewed').checked)throw Error('Zweck und Nachweis ausdrücklich prüfen.');await rpc('consent',{...editorBase('acr-consent-editor',old),data:{customer:kid,purpose,channel,state:el('acr-consent-state').value,dest,source:el('acr-consent-source').value,attested:true}});},'acr-consent-editor');
}
function schedulerSummary(s){
 const d=s.schedulerDetail;if(!d)return s.scheduler==='cron'?'Der Datenbank-Tageslauf ist eingerichtet.':'Der Tageslauf prüft beim Öffnen und in der aktiven Anwendung. Ein unbeaufsichtigter Lauf braucht den vorgesehenen Datenbank-Zeitplan.';
 const active=s.scheduler==='cron',reason={blocked:'Die Datenbank hat die Einrichtung gesperrt.',unavailable:'Die Datenbank-Erweiterung für den Zeitplan ist nicht verfügbar.',misconfigured:'Der Datenbank-Zeitplan ist nicht korrekt eingerichtet.',unverifiable:'Der Zeitplan konnte nicht verifiziert werden.'};
 const setup=active?'Unbeaufsichtigte Prüfung ab 06.00 Uhr (Europe/Zurich). Nachholversuch bei Unterbruch alle fünf Minuten.':d.legacyActive>0?'Ein alter unbeaufsichtigter Zeitplan ist weiterhin aktiv und hält die neue 06.00-Schranke nicht ein. Umstellung im Datenbankbetrieb prüfen.':d.activeJobs>0?'Ein bestehender unbeaufsichtigter Zeitplan ist aktiv, seine Einrichtung ist nicht verifiziert. Datenbankbetrieb prüfen.':d.reason==='unverifiable'?'Status des unbeaufsichtigten Tageslaufs unbekannt. Zeitplan im Datenbankbetrieb prüfen.':'Kein unbeaufsichtigter Tageslauf. '+(reason[d.reason]||'Die Einrichtung muss im Datenbankbetrieb geprüft werden.')+' Prüfung beim Öffnen bleibt verfügbar.';
 const r=d.lastRun;if(!r)return setup+' Bisher kein unbeaufsichtigter Lauf nachgewiesen.';
 const stamp=new Date(r.finished||r.started),when=Number.isFinite(stamp.getTime())?stamp.toLocaleString('de-CH',{timeZone:'Europe/Zurich'}):'Zeitpunkt unbekannt';
 return setup+' Letzter Lauf: '+when+' · '+(r.status==='done'?'abgeschlossen':r.status==='failed'?'fehlgeschlagen; Datenbankbetrieb prüfen':'noch nicht abgeschlossen')+' · Versuche: '+(Number(r.attempts)||1)+'.';
}
function settingsEditor(){
 const s=state?.settings||{};el('acr-settings').dataset.basis=JSON.stringify({key:'settings',id:null,rev:s.rev||0});el('acr-settings').innerHTML=`<h3>Gebuchte Termine</h3><label class="acr-check"><input type="checkbox" id="acr-booked" ${s.appointmentReminders?'checked':''}>Separate Terminhinweise für bestätigte Buchungen vorbereiten.</label><label>Vorlauf in Tagen<input type="number" min="0" max="30" id="acr-lead" value="${Number(s.reminderLeadDays??1)}"></label><button type="button" id="acr-settings-save">Einstellungen speichern</button><p>Manuelle App-Entwürfe, kein automatischer Versand. ${esc(schedulerSummary(s))}</p>`;
 el('acr-settings-save').onclick=()=>run(()=>rpc('settings',{...editorBase('acr-settings',s),data:{appointmentReminders:el('acr-booked').checked,reminderLeadDays:Number(el('acr-lead').value)}}),'acr-settings');
}
function appointmentEditor(){
 const jobs=db.auftraege.filter(a=>!a.geloescht&&['geplant','offen'].includes(a.status)&&a.auftragstyp!=='intern'&&a.typ!=='intern'&&!a.schnellinfo&&a.datum>=state?.day&&vehicle(a.fahrzeugId)?.kundeId===a.kundeId&&customer(a.kundeId));
 const plans=new Map(jobs.map(a=>[String(a.id),JSON.parse(JSON.stringify(bookingPlan(a)))]));
 el('acr-appointment-editor').innerHTML=`<h3>Manuell bestätigter Termin</h3><p>Nur eine tatsächlich mit dem Kunden bestätigte Planung festhalten. Änderungen am Termin brauchen eine neue Bestätigung. Das erzeugt weder eine Buchung noch eine Nachricht.</p><label>Konkreter Termin<select id="acr-appointment"><option value="">Bewusst wählen</option>${jobs.map(a=>`<option value="${a.id}">${esc([a.datum,a.ankunft,name(customer(a.kundeId)),car(vehicle(a.fahrzeugId)),a.beschreibung,a.mechanikerName].filter(Boolean).join(' · '))}</option>`).join('')}</select></label><label class="acr-check"><input type="checkbox" id="acr-appointment-reviewed">Dieser konkrete Termin ist mit dem Kunden bestätigt.</label><button type="button" id="acr-appointment-save">Bestätigung festhalten</button>`;
 el('acr-appointment').onchange=()=>el('acr-appointment-reviewed').checked=false;
 el('acr-appointment-save').onclick=()=>run(async()=>{const id=el('acr-appointment').value;if(!plans.has(id)||!el('acr-appointment-reviewed').checked)throw Error('Konkreten Termin wählen und tatsächliche Bestätigung prüfen.');if(AH_SYNC.outbox.length||AH_SYNC.conflict)throw Error('Offene Änderungen zuerst synchronisieren.');await rpc('confirm_appointment',{data:{job:Number(id),plan:plans.get(id),reviewed:true}});await ahSyncRefresh();},'acr-appointment-editor');
}
function extraInput(e){
 if(!e.target.matches('[data-acr-reason-input],[data-acr-until]'))return;
 const row=e.target.closest('[data-acr-id]'),id=row.dataset.acrId;
 extras.set(id,{base:extras.get(id)?.base||state.proposals.find(p=>p.id===id),reason:row.querySelector('[data-acr-reason-input]').value,until:row.querySelector('[data-acr-until]').value});
 el('acr-discard').hidden=false;note('Ungespeicherte Begründung. Zurückstellen, verwerfen oder Angaben bewusst verwerfen.');
}
function editorInput(e){
 const host=e.target.closest('#acr-due-editor,#acr-consent-editor,#acr-settings,#acr-appointment-editor');if(!host)return;
 const reviewed={'acr-due-editor':'acr-due-reviewed','acr-consent-editor':'acr-consent-reviewed','acr-appointment-editor':'acr-appointment-reviewed'}[host.id];const reviewField=reviewed?el(reviewed):null;if(reviewField&&e.target.id!==reviewed)reviewField.checked=false;
 const base=JSON.parse(host.dataset.basis||'null');if(base&&editorBases.get(host.id)?.key!==base.key)editorBases.set(host.id,base);
 editors.set(host.id,Object.fromEntries([...host.querySelectorAll('input[id],select[id]')].map(x=>[x.id,x.type==='checkbox'?x.checked:x.value])));
 selected.clear();el('acr-reviewed').checked=false;el('acr-approve').disabled=true;el('acr-discard').hidden=false;
 note('Ungespeicherte Angaben. Speichern oder bewusst verwerfen.');
}
function editorBase(id,fresh){const base=editorBases.get(id);return {id:base?.id||fresh?.id||null,rev:base?.rev??fresh?.rev??0};}
function restoreEditors(){
 for(const [id,values] of editors){
  const set=ids=>{for(const k of ids){const input=el(k);if(input&&Object.hasOwn(values,k)){if(input.type==='checkbox')input.checked=k.endsWith('reviewed')?false:values[k];else input.value=values[k];}}};
  if(id==='acr-due-editor'){set(['acr-vehicle','acr-topic']);dueSets();set(['acr-due-set']);dueFields();}
  if(id==='acr-consent-editor'){set(['acr-consent-customer','acr-consent-purpose','acr-consent-channel']);consentFields();}
  set(Object.keys(values));
  const base=editorBases.get(id),fresh=JSON.parse(el(id).dataset.basis||'null');if(base&&fresh&&base.key===fresh.key&&base.rev!==fresh.rev){const warning=document.createElement('p');warning.textContent='Auf einem anderen Gerät geändert. Die ursprüngliche Revision bleibt geschützt. Eigene Angaben kopieren und bewusst verwerfen, um die neuere Fassung zu prüfen.';el(id).prepend(warning);}
 }
}
async function open(opts={}){
 if(!can()){showToast('Erinnerungen sind nur für den Admin verfügbar.','warning');return false;}
 if(busy){note('Zuerst die laufende Kontaktprüfung abwarten.');return false;}
 if(d().open&&(dirty.size||editors.size||extras.size)){note('Zuerst die ungespeicherten Texte prüfen.');return false;}
 const target=key();selected.clear();options=opts&&typeof opts==='object'?{...opts,...(Object.hasOwn(opts,'ids')?{ids:Array.isArray(opts.ids)?[...opts.ids]:[]}: {})}:{};await sync(true);if(!can()||key()!==target)return false;selected.clear();dirty.clear();render();if(!d().open)d().showModal();d().oncancel=e=>{if(dirty.size||editors.size||extras.size||busy){e.preventDefault();note('Ungespeicherte Texte zuerst speichern.');}};d().onclose=()=>selected.clear();return true;
}
function close(){if(busy)return;if(dirty.size||editors.size||extras.size){note('Ungespeicherte Texte zuerst speichern.');return;}d().close();selected.clear();}
document.addEventListener('ah-anfragen-changed',()=>{
 if(!can()||scope!==key())return;
 today();
 if(!d()?.open||busy)return;
 if(dirty.size||editors.size||extras.size){
  if(state?.proposals.some(waiting)){selected.clear();el('acr-reviewed').checked=false;el('acr-approve').disabled=true;note('Terminanfragen geändert. Angaben speichern und neu prüfen.');}
 }else render();
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void sync(true);});window.addEventListener('online',()=>void sync(true));
setInterval(()=>{if(!document.hidden)void sync();},15000);
setInterval(()=>{if(scope&&(!can()||scope!==key()))reset();},250);
const summary=()=>can()&&scope===key()&&!error&&state?{...state.stats}:null;
return {open,sync,reset,handoff,claimApproved,confirm,recallFor,summary};
})();
