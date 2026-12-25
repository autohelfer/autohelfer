/* Gemeinsame Kontaktprüfung: kein automatischer Versand. */
const ahContact=(()=>{
const purposes={appointment_invite:'Einladung zur Terminvereinbarung',appointment_reminder:'Gebuchter Terminhinweis',marketing:'Marketing',job_message:'Vereinbarte Auftragsnachricht'};
const topics={service:'Service',mfk:'MFK',wheels:'Saisonwechsel'};
const statuses={proposal:'Vorschlag prüfen',draft:'Entwurf prüfen',approved:'Admin-Freigabe erteilt',review:'Zuordnung prüfen',suppressed:'Passender Termin vorhanden',invalidated:'Grundlage geändert – erneut prüfen',claimed:'Übergabe offen – Versand prüfen',confirmed:'Kontakt bestätigt',deferred:'Zurückgestellt',rejected:'Verworfen'};
let state=null,scope='',pending=null,last=0,seq=0,error='',busy=false,options={},selected=new Map(),dirty=new Map();
const d=()=>el('acr-dialog');
const can=()=>typeof AH_SYNC!=='undefined'&&ahSales.allowed()&&AH_SYNC.phase==='ready'&&CURRENT_PROFILE?.aktiv!==false&&AH_SYNC.actor===CURRENT_USER?.id&&AH_SYNC.garage===String(CURRENT_PROFILE?.garage_id);
const key=()=>[AH_SYNC.epoch,AH_SYNC.garage,AH_SYNC.actor,CURRENT_PROFILE?.rolle,ahStorage.live].join(':');
const name=k=>k?.firma||[k?.vorname,k?.nachname].filter(Boolean).join(' ')||'Kunde prüfen';
const car=f=>[f?.kennzeichen,f?.marke,f?.modell].filter(Boolean).join(' · ')||'Fahrzeug prüfen';
const customer=id=>db.kunden.find(k=>String(k.id)===String(id)&&!k.geloescht);
const vehicle=id=>db.fahrzeuge.find(f=>String(f.id)===String(id)&&!f.geloescht);
const message=e=>/CONFLICT/.test(e?.message)?'Auf einem anderen Gerät geändert. Neu laden und Auswahl erneut prüfen.':/ADMIN|42501|SESSION/.test(e?.message)?'Zugriff geändert. Keine Übergabe möglich.':/PGRST202|42883/.test(e?.code)?'Die lokale Kontaktmigration ist noch nicht eingerichtet.':'Kontaktprüfung nicht verfügbar. Verbindung und aktuellen Stand prüfen.';
function note(text){const n=el('acr-status');if(n)n.textContent=text;}
function reset(){seq++;scope='';state=null;pending=null;last=0;error='';busy=false;selected.clear();dirty.clear();if(d()?.open)d().close();d()?.replaceChildren();const n=el('acr-today');if(n){n.hidden=true;n.replaceChildren();}}
const current=token=>can()&&scope===key()&&token===seq;
async function rpc(action,{id=null,rev=null,data={}}={}){
 if(!can()||scope!==key())throw Error('AH_SESSION_CHANGED');
 const token=seq,result=await ahSyncRpc('ah_contact_manage',{p_action:action,p_id:id,p_rev:rev,p_data:data,...(!['read','state','daily'].includes(action)?{p_request:ahSyncUuid()}:{})});
 if(!current(token))throw Error('AH_SESSION_CHANGED');return result;
}
function today(){
 const n=el('acr-today');if(!n)return;
 if(!can()||!state&&!error){n.hidden=true;return;}
 const s=state?.stats||{},count=Number(s.due)||0;n.hidden=!error&&!count;if(n.hidden)return;
 n.innerHTML=`<button type="button">${esc(error?'Erinnerungen: Prüfung nicht verfügbar.':`Hallo Admin, heute sind ${count} Erinnerungen fällig. ${Number(s.suppressed)||0} sind durch passende Termine zurückgehalten. ${Number(s.review)||0} Vorschläge prüfen.`)}</button>`;n.querySelector('button').onclick=()=>open();
}
async function sync(force=false){
 if(!can()){if(scope||state)reset();return null;}if(scope!==key()){reset();scope=key();}if(pending)return pending;
 if(!force&&Date.now()-last<10000){today();return state;}const token=seq;
 pending=(async()=>{try{
  const next=await rpc('daily');if(!current(token))return null;
  const changed=JSON.stringify(next)!==JSON.stringify(state);state=next;last=Date.now();error='';
  for(const [id,rev] of selected)if(!next.proposals.some(p=>p.id===id&&p.rev===rev&&p.current!==false))selected.delete(id);
  today();if(d().open&&!busy&&changed){if(dirty.size)note('Neuer gemeinsamer Stand verfügbar. Ungespeicherte Texte bleiben erhalten; vor Freigabe neu prüfen.');else render();}
  if(changed&&el('page-verkauf')?.classList.contains('active'))void ahSales.sync();return state;
 }catch(e){if(current(token)){error=message(e);today();if(d().open)note(error);}return null;}finally{if(current(token))pending=null;}})();return pending;
}
function recallFor(customerKey,fid){
 if(!can()||!state||error||scope!==key()||!customerKey.startsWith('a:'))return null;
 const p=state.proposals.find(p=>p.current!==false&&p.purpose==='appointment_invite'&&String(p.customer)===customerKey.slice(2)&&String(p.vehicle)===String(fid)&&['proposal','draft','approved'].includes(p.status));
 return p?{kind:topics[p.topic]||p.topic,when:p.due,due:p.due,dueId:p.dueId,channel:p.channel,reason:(topics[p.topic]||p.topic)+' · '+p.reason,priority:p.due<=state.day?0:1,proposalId:p.id}:null;
}
function clean(p){const out={};for(const k of ['purpose','customer','vehicle','topic','job','setId','dueId','due','channel','text','subject','language'])if(p[k]!=null&&p[k]!=='')out[k]=p[k];out.subject=p.subject||'';return out;}
async function mutate(action,p,data={}){
 const r=await rpc(action,{id:p?.id,rev:p?.rev??0,data});if(r.proposal&&state){state.proposals=state.proposals.filter(x=>x.id!==r.proposal.id).concat(r.proposal);selected.delete(r.proposal.id);}if(r.ok===false)throw Error(r.reason||'Prüfung hat sich geändert');return r;
}
async function claimApproved(p){
 if(!can()||scope!==key())throw Error('AH_SESSION_CHANGED');if(AH_SYNC.outbox.length||AH_SYNC.conflict)throw Error('Bitte zuerst offene Änderungen synchronisieren.');
 const r=await mutate('claim',p);if(!r.handoff||r.replayed)throw Error(r.reason||'Übergabe wurde bereits beansprucht. Verlauf prüfen.');return {id:r.proposal.id,rev:r.proposal.rev,claim:r.proposal.claim,...r.handoff};
}
async function handoff(input,review={}){
 if(!review.reviewed)throw Error('Empfänger und Inhalt zuerst ausdrücklich prüfen.');if(!can())throw Error('AH_ADMIN_REQUIRED');await sync(true);
 if(AH_SYNC.outbox.length||AH_SYNC.conflict)throw Error('Bitte zuerst offene Änderungen synchronisieren.');
 const r=await mutate('draft',null,clean(input)),approved=await mutate('approve',r.proposal,{reviewed:true});return claimApproved(approved.proposal);
}
async function confirm(ticket){const r=await mutate('confirm',ticket,{sent:true,...(ticket.claim?{claim:ticket.claim}:{})});await sync(true);return r;}
function changed(row,p){
 dirty.set(p.id,{text:row.querySelector('[data-acr-text]').value,subject:row.querySelector('[data-acr-subject]').value,channel:row.querySelector('[data-acr-channel]').value});selected.delete(p.id);row.querySelector('[data-acr-select]').checked=false;el('acr-reviewed').checked=false;el('acr-approve').disabled=true;
 const claim=row.querySelector('[data-acr-action=claim]');if(claim)claim.disabled=true;note('Entwurf geändert. Speichern und erneut prüfen; die bisherige Freigabe gilt dafür nicht.');
}
function rowHTML(p){
 const edits=dirty.get(p.id),v=edits?{...p,...edits}:p,closed=p.current===false||['claimed','confirmed','rejected','deferred'].includes(p.status),eligible=['proposal','draft','approved'].includes(p.status)&&!edits&&!closed;
 return `<article data-acr-id="${esc(p.id)}"><header><label class="acr-check"><input type="checkbox" data-acr-select ${eligible?'':'disabled'} ${selected.get(p.id)===p.rev?'checked':''}>${esc(name(customer(p.customer)))}</label><b>${esc(statuses[p.status]||p.status)}</b></header>
 <p>${esc(car(vehicle(p.vehicle)))} · ${esc(topics[p.topic]||p.topic)} · ${esc(p.due||'Fälligkeit prüfen')}</p><p>${esc(purposes[p.purpose])}${p.job?' · Auftrag '+esc(String(p.job)):''}</p><p data-acr-reason>${esc(p.reason||'Grund prüfen')}</p><p>Empfänger: <strong>${esc(p.destination||'Adresse fehlt')}</strong></p>
 ${p.basisChanged?'<p>Aktuelle Grundlage geändert. Dies ist die historische Übergabe.</p>':''}
 <label>Kanal<select data-acr-channel ${closed?'disabled':''}><option value="wa" ${v.channel==='wa'?'selected':''}>WhatsApp · manueller Entwurf</option><option value="mail" ${v.channel==='mail'?'selected':''}>E-Mail · manueller Entwurf</option></select></label>
 <label>Betreff<input data-acr-subject maxlength="140" value="${esc(v.subject||'')}" ${closed?'readonly':''}></label><label>Text<textarea data-acr-text rows="4" maxlength="1800" ${closed?'readonly':''}>${esc(v.text||'')}</textarea></label>
 <div class="acr-actions">${!closed?`<button type="button" data-acr-action="save">Entwurf speichern</button><button type="button" data-acr-action="claim" ${p.status==='approved'&&!edits?'':'disabled'}>An App übergeben</button>`:''}
 ${p.status==='claimed'?'<label class="acr-check"><input type="checkbox" data-acr-sent>Ich habe die Nachricht tatsächlich versandt.</label><button type="button" data-acr-action="confirm" disabled>Versand bestätigen</button>':''}</div>
 ${!closed?'<details><summary>Mehr</summary><button type="button" data-acr-action="consent">Kontaktberechtigung prüfen</button><label>Begründung<input data-acr-reason-input maxlength="500"></label><label>Zurückstellen bis<input type="date" data-acr-until></label><button type="button" data-acr-action="defer">Zurückstellen</button><button type="button" data-acr-action="reject">Verwerfen</button></details>':''}
 ${p.status==='claimed'?'<p>Ein geöffneter Entwurf ist kein Kontakt. Bei unklarem App-Status zuerst extern prüfen; keine automatische zweite Übergabe.</p>':''}</article>`;
}
function render(){
 if(!can()||scope!==key())return reset();
 const scroll=el('acr-body')?.scrollTop||0,more=el('acr-more')?.open||false,rows=state?.proposals||[],visible=rows.filter(p=>p.current!==false&&!['suppressed','rejected','deferred','confirmed'].includes(p.status)),folded=rows.filter(p=>!visible.includes(p));
 d().innerHTML=`<header><h2 id="acr-title">Erinnerungen prüfen</h2><button type="button" id="acr-close">Schliessen</button></header><div id="acr-body"><p>Einladung und gebuchter Terminhinweis haben getrennte Freigaben. Nur eine ausdrücklich geprüfte Auswahl darf an eine externe App übergeben werden.</p><p id="acr-status" role="status" aria-live="polite">${esc(error)}</p>
 <div class="acr-toolbar"><button type="button" id="acr-refresh">Neu prüfen</button><span>${visible.length} offen · ${folded.length} zurückgehalten oder abgeschlossen</span></div><section id="acr-proposals">${visible.length?visible.map(rowHTML).join(''):'<p>Keine offenen Vorschläge. Fehlende Fälligkeiten und Kontaktberechtigungen unter «Mehr» prüfen.</p>'}</section>
 <details id="acr-excluded"><summary>${folded.length} zurückgehaltene oder abgeschlossene Fälle</summary>${folded.map(rowHTML).join('')}</details><details id="acr-more" ${more||options.importLegacy?'open':''}><summary>Mehr · Fälligkeiten, Kontaktberechtigungen und Einstellungen</summary><div id="acr-due-editor"></div><div id="acr-consent-editor"></div><div id="acr-settings"></div></details></div>
 <footer><label class="acr-check"><input type="checkbox" id="acr-reviewed">Die konkret ausgewählten Empfänger, Kanäle und Texte sind geprüft.</label><button type="button" id="acr-approve" disabled>Auswahl freigeben</button></footer>`;
 el('acr-close').onclick=close;el('acr-refresh').onclick=async()=>{if(dirty.size)return note('Zuerst geänderte Entwürfe speichern.');await sync(true);};
 el('acr-reviewed').onchange=()=>el('acr-approve').disabled=!selected.size||!el('acr-reviewed').checked;
 el('acr-approve').onclick=()=>run(async()=>{if(!el('acr-reviewed').checked||!selected.size)return;const chosen=[...selected].map(([id,rev])=>({id,rev}));selected.clear();el('acr-reviewed').checked=false;for(const p of chosen)await mutate('approve',p,{reviewed:true});});
 for(const row of d().querySelectorAll('[data-acr-id]')){
  const p=rows.find(p=>p.id===row.dataset.acrId);
  row.querySelector('[data-acr-select]').onchange=e=>{if(e.target.checked)selected.set(p.id,p.rev);else selected.delete(p.id);el('acr-reviewed').checked=false;el('acr-approve').disabled=true;};
  for(const field of row.querySelectorAll('[data-acr-text],[data-acr-subject],[data-acr-channel]'))field.oninput=()=>changed(row,p);
  const sent=row.querySelector('[data-acr-sent]');if(sent)sent.onchange=()=>row.querySelector('[data-acr-action=confirm]').disabled=!sent.checked;
  for(const b of row.querySelectorAll('[data-acr-action]'))b.onclick=()=>{
   const action=b.dataset.acrAction;if(action==='consent'){el('acr-more').open=true;consentEditor(p.customer,p.purpose,p.channel);el('acr-consent-editor').scrollIntoView({block:'start'});return;}if(action==='claim')return launch(p);
   run(async()=>{if(action==='save'){const values=dirty.get(p.id)||{text:row.querySelector('[data-acr-text]').value,subject:row.querySelector('[data-acr-subject]').value,channel:row.querySelector('[data-acr-channel]').value};await mutate('draft',p,clean({...p,...values}));dirty.delete(p.id);}
    else if(action==='confirm'){if(!sent.checked)return;await confirm(p);}else await mutate(action,p,{reason:row.querySelector('[data-acr-reason-input]').value,...(action==='defer'?{until:row.querySelector('[data-acr-until]').value}:{})});});
  };
 }
 dueEditor();consentEditor();settingsEditor();el('acr-body').scrollTop=scroll;
}
async function run(fn){
 if(busy)return;busy=true;const token=seq;let feedback='';
 try{await fn();feedback='Gespeichert. Aktuellen Stand geprüft.';}catch(e){feedback=/^AH_/.test(e.message)?message(e):e.message;}
 finally{if(current(token)){busy=false;await sync(true);if(d().open){render();note(feedback);}}}
}
async function launch(p){
 if(busy||dirty.has(p.id))return;
 const tab=window.open('about:blank','_blank');if(tab)try{tab.opener=null;}catch{}
 return run(async()=>{try{
  const ticket=await claimApproved(p);if(!tab||tab.closed)throw Error('Die App konnte nicht geöffnet werden. Übergabe beansprucht; zuerst Verlauf prüfen.');
  const url=ticket.channel==='wa'?'https://wa.me/'+ticket.dest.replace(/\D/g,'')+'?text='+encodeURIComponent(ticket.text):'mailto:'+ticket.dest+'?subject='+encodeURIComponent(ticket.subject||'')+'&body='+encodeURIComponent(ticket.text);tab.location.href=url;
 }catch(e){if(tab&&!tab.closed)tab.close();throw e;}});
}
function dueEditor(){
 const cars=db.fahrzeuge.filter(f=>!f.geloescht&&f.status!=='inaktiv'&&customer(f.kundeId));
 el('acr-due-editor').innerHTML=`<h3>Fälligkeit gemeinsam führen</h3><label>Fahrzeug<select id="acr-vehicle"><option value="">Bewusst wählen</option>${cars.map(f=>`<option value="${f.id}">${esc(car(f))} · ${esc(name(customer(f.kundeId)))}</option>`).join('')}</select></label><label>Anlass<select id="acr-topic">${Object.entries(topics).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><div id="acr-due-fields"></div>`;
 el('acr-vehicle').value=options.vehicle?String(options.vehicle):'';el('acr-topic').value=options.topic||'service';el('acr-vehicle').onchange=dueFields;el('acr-topic').onchange=dueFields;dueFields();
}
function dueFields(){
 const fid=Number(el('acr-vehicle').value),topic=el('acr-topic').value,f=vehicle(fid),host=el('acr-due-fields');if(!f){host.innerHTML='<p>Fehlende Fälligkeit bleibt unbekannt.</p>';return;}
 const old=state?.dues?.find(x=>String(x.vehicle)===String(fid)&&x.topic===topic&&!x.setId),legacy=typeof loadFzDetail==='function'?loadFzDetail(fid)||{}:{},field=topic==='service'?'naechsterService':'naechsteMfk';
 const suggested=topic!=='wheels'&&/^\d{4}-\d{2}-\d{2}$/.test(legacy[field]||'')?legacy[field]:'';
 host.innerHTML=`<p>Gemeinsamer Stand: ${old?esc(old.state==='date'?old.due:old.state==='none'?'Bewusst keine Fälligkeit':'Unbekannt'):'Unbekannt · noch nicht geprüft'}</p>${suggested?`<p>Lokaler Altwert: ${esc(suggested)}${legacy.serviceVorschlag===suggested&&!legacy.serviceManuell?' · rechnerischer Vorschlag, keine Herstellervorgabe':''}. Aktuellen Halter und Quelle prüfen.</p><button type="button" id="acr-legacy">Altwert in Entwurf übernehmen</button>`:''}${legacy.serviceAusgelassenBis?`<p>Lokale Zurückstellung bis ${esc(legacy.serviceAusgelassenBis)} · nicht automatisch übernommen. Betroffenen Vorschlag bewusst mit Grund zurückstellen.</p>`:''}
 <label>Stand<select id="acr-due-state"><option value="unknown">Unbekannt</option><option value="date">Datum bekannt</option><option value="none">Bewusst keine Fälligkeit</option></select></label><label>Fälligkeit<input type="date" id="acr-due-date"></label><label>Quelle<select id="acr-due-source"><option value="manual">Manuell überprüft</option><option value="legacy_reviewed">Altwert nach Prüfung</option></select></label><label class="acr-check"><input type="checkbox" id="acr-due-reviewed">Aktuelles Fahrzeug, Halter und Fälligkeit geprüft.</label><button type="button" id="acr-due-save">Fälligkeit speichern</button>`;
 el('acr-due-state').value=old?.state||'unknown';el('acr-due-date').value=old?.due||'';
 el('acr-legacy')?.addEventListener('click',()=>{el('acr-due-state').value='date';el('acr-due-date').value=suggested;el('acr-due-source').value='legacy_reviewed';el('acr-due-reviewed').checked=false;});
 for(const input of host.querySelectorAll('select,input:not([type=checkbox])'))input.oninput=()=>el('acr-due-reviewed').checked=false;
 el('acr-due-save').onclick=()=>run(async()=>{if(!el('acr-due-reviewed').checked)throw Error('Fahrzeug, Halter und Fälligkeit ausdrücklich prüfen.');const status=el('acr-due-state').value,when=el('acr-due-date').value;if(status==='date'&&!when)throw Error('Fälligkeitsdatum fehlt.');await rpc('due',{id:old?.id,rev:old?.rev||0,data:{customer:f.kundeId,vehicle:f.id,topic,state:status,...(status==='date'?{due:when}:{}),source:el('acr-due-source').value,attested:true}});options={vehicle:fid,topic};});
}
function consentEditor(kid=null,purpose='appointment_invite',channel='wa'){
 el('acr-consent-editor').innerHTML=`<h3>Kontaktberechtigung je Zweck</h3><label>Kunde<select id="acr-consent-customer"><option value="">Bewusst wählen</option>${db.kunden.filter(k=>!k.geloescht&&k.status!=='inaktiv').map(k=>`<option value="${k.id}">${esc(name(k))}</option>`).join('')}</select></label><label>Zweck<select id="acr-consent-purpose">${Object.entries(purposes).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><label>Kanal<select id="acr-consent-channel"><option value="wa">WhatsApp</option><option value="mail">E-Mail</option></select></label><div id="acr-consent-fields"></div>`;
 el('acr-consent-customer').value=kid||'';el('acr-consent-purpose').value=purpose;el('acr-consent-channel').value=channel;for(const id of ['acr-consent-customer','acr-consent-purpose','acr-consent-channel'])el(id).onchange=consentFields;consentFields();
}
function consentFields(){
 const kid=Number(el('acr-consent-customer').value),purpose=el('acr-consent-purpose').value,channel=el('acr-consent-channel').value,k=customer(kid),host=el('acr-consent-fields');if(!k){host.replaceChildren();return;}
 const old=state?.consents?.find(x=>String(x.customer)===String(kid)&&x.purpose===purpose&&x.channel===channel),dest=channel==='mail'?String(k.email||'').trim().toLowerCase():ahSales.contact(k).wa||'';
 host.innerHTML=`<label>Aktuelle Adresse<input id="acr-consent-dest" readonly value="${esc(dest)}"></label><p>Reparaturfreigaben und gespeicherte Gruppen sind keine Kontaktberechtigung. Bestehende Abmeldungen bleiben gesperrt.</p><label>Stand<select id="acr-consent-state"><option value="unknown">Unbekannt</option><option value="ok">Für diesen Zweck erlaubt</option><option value="stop">Abgemeldet / gesperrt</option></select></label><label>Nachweis / Quelle<input id="acr-consent-source" maxlength="500" value="${esc(old?.source||'')}"></label><label class="acr-check"><input type="checkbox" id="acr-consent-reviewed">Zweck, Kanal, aktuelle Adresse und Nachweis geprüft.</label><button type="button" id="acr-consent-save">Kontaktberechtigung speichern</button>`;
 el('acr-consent-state').value=old?.state||'unknown';for(const field of host.querySelectorAll('select,input:not([type=checkbox])'))field.oninput=()=>el('acr-consent-reviewed').checked=false;
 el('acr-consent-save').onclick=()=>run(async()=>{if(!el('acr-consent-reviewed').checked)throw Error('Zweck und Nachweis ausdrücklich prüfen.');await rpc('consent',{id:old?.id,rev:old?.rev||0,data:{customer:kid,purpose,channel,state:el('acr-consent-state').value,dest,source:el('acr-consent-source').value,attested:true}});});
}
function settingsEditor(){
 const s=state?.settings||{};el('acr-settings').innerHTML=`<h3>Gebuchte Termine</h3><label class="acr-check"><input type="checkbox" id="acr-booked" ${s.appointmentReminders?'checked':''}>Separate Terminhinweise für bestätigte Buchungen vorbereiten.</label><label>Vorlauf in Tagen<input type="number" min="0" max="30" id="acr-lead" value="${Number(s.reminderLeadDays??1)}"></label><button type="button" id="acr-settings-save">Einstellungen speichern</button><p>Manuelle App-Entwürfe, kein automatischer Versand. ${s.scheduler==='cron'?'Der Datenbank-Tageslauf ist eingerichtet.':'Der Tageslauf prüft beim Öffnen und in der aktiven Anwendung. Ein unbeaufsichtigter Lauf braucht den vorgesehenen Datenbank-Zeitplan.'}</p>`;
 el('acr-settings-save').onclick=()=>run(()=>rpc('settings',{rev:s.rev||0,data:{appointmentReminders:el('acr-booked').checked,reminderLeadDays:Number(el('acr-lead').value)}}));
}
async function open(opts={}){
 if(!can()){showToast('Erinnerungen sind nur für den Admin verfügbar.','warning');return;}
 if(d().open&&dirty.size){note('Zuerst die ungespeicherten Texte prüfen.');return;}
 options=opts;await sync(true);if(!can())return;selected.clear();dirty.clear();render();if(!d().open)d().showModal();d().oncancel=e=>{if(dirty.size||busy){e.preventDefault();note('Ungespeicherte Texte zuerst speichern.');}};d().onclose=()=>selected.clear();
}
function close(){if(busy)return;if(dirty.size){note('Ungespeicherte Texte zuerst speichern.');return;}d().close();selected.clear();}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void sync(true);});window.addEventListener('online',()=>void sync(true));
setInterval(()=>{if(!document.hidden)void sync();},15000);
setInterval(()=>{if(scope&&(!can()||scope!==key()))reset();},250);
return {open,sync,reset,handoff,claimApproved,confirm,recallFor};
})();
