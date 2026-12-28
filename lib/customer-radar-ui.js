/* One scoped overview; contact and booking continue in their existing CRM workflows. */
(function(){
'use strict';
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const core=globalThis.ahCustomerRadarCore;
const money=n=>n==null?'Nicht abgeglichen':Number(n).toLocaleString('de-CH',{style:'currency',currency:'CHF'});
const fmt=d=>d?d.split('-').reverse().join('.'):'–';
const clock=()=>garageClock(new Date(ahSyncNow()));
const allowed=()=>{try{return ahSales.allowed()&&ahSettings.manager()&&CURRENT_PROFILE?.aktiv!==false&&ahStorage.garage===AH_SYNC.garage&&!_mechMode;}catch{return false;}};
const scope=()=>allowed()?JSON.stringify([AH_SYNC.epoch,AH_SYNC.actor,AH_SYNC.garage,ahStorage.live]):'';
const ready=()=>allowed()&&!AH_SYNC.error&&!AH_SYNC.conflict&&!AH_SYNC.storageError&&!AH_SYNC.outbox.length&&navigator.onLine!==false;
const billsReady=()=>ahBills.revision>=0&&!ahBills.pending()&&!ahBills.busy;
const tireRows=()=>rlTodayReady()?loadReifenlager():[];
const build=(profiles,contacts)=>core.build({db,garage:AH_SYNC.garage,admin:ready(),today:clock().day,profiles,contacts,tires:tireRows(),billsReady:billsReady()});
const phoneOf=k=>{let n=String(k?.mobile||k?.telefon||'').replace(/[ .()\-]/g,'').replace(/^00/,'+');if(/^0[1-9]\d{8}$/.test(n))n='+41'+n.slice(1);return /^\+[1-9]\d{7,14}$/.test(n)?n:'';};
function phoneAllowed(row,profiles,contacts){
 const k=db.kunden.find(k=>k.id===row.kid&&!k.geloescht&&k.status!=='inaktiv'),phone=phoneOf(k);
 if(!phone||!row.wa||!row.mail||db.kunden.some(x=>x.id!==row.kid&&!x.geloescht&&x.status!=='inaktiv'&&
   [x.mobile,x.telefon].some(n=>phoneOf({mobile:n})===phone)))return '';
 const p=profiles['a:'+row.kid]?.data||{};
 if(['wa','mail'].some(c=>p[c]?.state==='stop')||contacts?.consents?.some(c=>c.customer===row.kid&&c.state==='stop'))return '';
 return phone;
}
const btn=(action,label,extra='')=>'<button type="button" data-cr="'+action+'" '+extra+'>'+esc(label)+'</button>';
let generation=0,session='',state=null,last=0,dialog=null,loading=false;
const current=token=>token===generation&&session===scope()&&ready();
// A concurrent read-only refresh is not a failed write. Wait for its confirmed snapshot,
// then check scope/revision again before using data or starting a side effect.
async function settled(token){
 for(let i=0;i<4&&AH_SYNC.fetching;i++){await AH_SYNC.fetching;if(!current(token))throw Error('Abgleich nicht verfügbar.');}
 if(!current(token)||AH_SYNC.fetching)throw Error('Bitte zuerst den Werkstattbestand abgleichen.');
}
function hideTile(){const box=$('cr-tile');if(box){box.hidden=true;box.replaceChildren();}if($('cr-access'))$('cr-access').hidden=!allowed();}
function reset(){generation++;session='';state=null;last=0;loading=false;if(dialog?.open)dialog.close();dialog?.remove();dialog=null;hideTile();}
function context(){const next=scope();if(!next){reset();return false;}if(session!==next){reset();session=next;}if($('cr-access'))$('cr-access').hidden=false;return true;}
function untilStable(rows,old){return rows.find(r=>r.kid===old.kid&&r.fid===old.fid&&r.baseline===old.baseline&&r.expected===old.expected&&r.source===old.source&&r.name===old.name&&r.car===old.car);}
function eligible(old,profiles){if(!old||!ready()||AH_SYNC.fetching||!state||session!==scope()||state.rev!==AH_SYNC.revision||state.today!==clock().day)return false;return !!untilStable(build(profiles,state.contacts).rows,old);}
function tile(){
 const node=$('cr-tile');if(!node||!state||!ready())return hideTile();
 const d=state.result,n=d.rows.length;
 node.hidden=!n;if(!n){node.replaceChildren();return;}
 node.innerHTML='<button type="button"><span><b>Kundenradar</b><small>'+d.early+' frühzeitig · '+(d.high+d.overdue)+' auffällig</small></span><span>'+Math.min(5,n)+' Vorschläge ›</span></button>';
 node.querySelector('button').onclick=()=>void open();
}
async function read(token,force=false){
 if(force)await ahSyncRefresh();
 await settled(token);
 const rev=AH_SYNC.revision,today=clock().day;
 const [profiles,initial]=await Promise.all([ahSyncRpc('ah_sales_read'),ahContact.sync(force)]);
 let contacts=initial;
 for(let i=0;i<3&&!contacts&&current(token);i++)contacts=await ahContact.sync(false);
 await settled(token);
 if(!current(token)||rev!==AH_SYNC.revision||today!==clock().day||!profiles||!Array.isArray(contacts?.proposals)||!Array.isArray(contacts?.dues))throw Error('Kunden- oder Kontaktstand nicht aktuell. Bitte erneut prüfen.');
 const result=build(profiles,contacts);
 let gaps=[];
 if(force&&globalThis.ahGaps?.allowed()&&globalThis.ahGapSlots&&globalThis.ahGapMatches){
  try{
   const q=await ahSyncRpc('ah_quote_followups',{p_garage:AH_SYNC.garage,p_actor:AH_SYNC.actor,p_action:'list',p_data:{}});
   if(current(token)&&rev===AH_SYNC.revision&&Array.isArray(q.items)&&q.garage===AH_SYNC.garage){
    const all=ahGapMatches.collect(today,{profiles,contacts,quotes:q}),slots=ahGapSlots.list(clock()),fits=ahGapSlots.matcher(clock());
    for(const row of result.rows){
      const candidates=all.filter(c=>c.customerId===row.kid&&c.vehicleId===row.fid&&['service','mfk','tire'].includes(c.kind));
      const slot=slots.find(s=>candidates.some(c=>fits(s,c)));
      if(slot)gaps.push({kid:row.kid,slot});
    }
   }
  }catch{/* No capacity estimate is shown if its original workflow is unavailable. */}
 }
 await settled(token);
 if(!current(token)||rev!==AH_SYNC.revision||today!==clock().day)throw Error('Stand geändert. Bitte erneut prüfen.');
 return {profiles,contacts,result,gaps,rev,today};
}
async function sync(force=false){
 if(!context()||dialog?.open||document.hidden)return;
 if(!ready()){state=null;hideTile();last=0;return;}
 if(loading||!force&&last&&Date.now()-last<55000)return;
 const token=++generation;loading=true;
 try{const data=await read(token,force);if(current(token)){state=data;last=Date.now();tile();}}
 catch{if(current(token)){state=null;last=0;hideTile();}}
 finally{if(token===generation)loading=false;}
}
const level={early:'Früherkennung',overdue:'Auffällig',high:'Stark auffällig'};
function rowHTML(r,i){
 const gap=state.gaps.find(x=>x.kid===r.kid)?.slot;
 const k=db.kunden.find(x=>x.id===r.kid),contact=ahSales.contact(k||{});
 const timing=r.late<0?'Erwarteter Besuch in '+(-r.late)+' Tagen':r.late===0?'Erwarteter Besuch heute':r.late+' Tage nach erwartetem Besuch';
 return '<article data-cr-row="'+i+'"><div class="cr-line"><strong>'+esc(r.name)+'</strong><span class="cr-level" data-level="'+r.level+'">'+level[r.level]+'</span></div>'+
  '<p>'+esc(r.car)+'</p><p><b>'+esc(timing)+'</b><br>'+esc(r.reason)+' · '+r.interval+' Tage Richtwert</p>'+
  '<small>Letzter Besuch '+esc(fmt(r.last))+' · Erwartet '+esc(fmt(r.expected))+' · '+r.visits+' dokumentierte Besuche</small>'+
  '<small>Fakturierte 12 Monate vor letztem Besuch: '+esc(money(r.historical))+' (kein prognostizierter Umsatz)</small>'+
  (gap?'<div class="cr-gap">Passender freier Zeitraum: '+esc(fmt(gap.day)+' · '+gap.start+' · '+gap.staff)+' '+btn('gap','Werkstatt füllen')+'</div>':'')+
  '<div class="cr-actions">'+btn('profile','Kundenprofil')+(phoneAllowed(r,state.profiles,state.contacts)?btn('call','Anrufen'):'')+(contact.wa&&r.wa?btn('wa','WhatsApp vorbereiten'):'')+(contact.mail&&r.mail?btn('mail','E-Mail vorbereiten'):'')+btn('result','Rückmeldung')+'</div></article>';
}
let showAll=false,tireOnly=false,showRecovered=false;
function render(){
 if(!dialog?.open||!state||!ready())return;
 const d=state.result,rows=d.rows.filter(r=>!tireOnly||r.tireStored);
 const selected=showAll?rows:rows.slice(0,5);
 dialog.querySelector('#cr-content').innerHTML='<div class="cr-stats"><div><b>'+d.early+'</b><small>Früherkennung</small></div><div><b>'+d.overdue+'</b><small>Auffällig</small></div><div><b>'+d.high+'</b><small>Stark auffällig</small></div></div>'+
 '<p>Besuchsprognosen aus belegten Aufträgen. Keine Aussage darüber, ob ein Kunde definitiv verloren ist.</p>'+
 '<p>Dokumentierter Umsatz vor dem letzten Besuch: <b>'+esc(money(d.riskRevenue))+'</b></p>'+
 '<div class="cr-actions">'+btn('filter',tireOnly?'Alle Fahrzeuge':'Nur eingelagerte Räder')+btn('all',showAll?'Priorisierte fünf':'Alle '+rows.length+' anzeigen')+btn('recovered',showRecovered?'Vorschläge anzeigen':'Rückkehr nach Kontakt ('+d.recovered.length+')')+'</div>'+
 (showRecovered?'<h3>Dokumentierte Rückkehr nach Kontakt · 90 Tage</h3><p>Fakturierte Arbeiten nach Kontakt: <b>'+esc(money(d.revenue))+'</b> · Keine gesicherte Umsatzursache.</p>'+
   d.recovered.map(r=>'<article><b>'+esc(r.name)+'</b><p>Kontakt '+esc(fmt(r.contact))+' · Besuch '+esc(fmt(r.visit))+'</p><p>'+esc(money(r.revenue))+'</p></article>').join(''):
   (selected.length?selected.map(r=>rowHTML(r,d.rows.indexOf(r))).join(''):'<p>Keine passenden Kunden. Bei '+d.insufficient+' Kunden reichen die Besuchsdaten nicht für ein regelmässiges Intervall.</p>'));
}
function discardAllowed(){return !dialog?.querySelector('.cr-outcome')||confirm('Offene Rückmeldung verwerfen?');}
function close(){if(!dialog)return;generation++;loading=false;dialog.close();dialog.remove();dialog=null;last=0;}
function feedback(msg){if(dialog?.open)dialog.querySelector('#cr-status').textContent=msg;}
async function open(options={}){
 if(!context()||!allowed())return false;
 if(dialog?.open){dialog.focus();return true;}
 // Never abandon existing open form or selection.
 if(document.querySelector('dialog[open]')||$('modal-auftrag')?.classList.contains('open')||$('schnelltermin-overlay')?.classList.contains('open')){showToast('Bitte zuerst den offenen Vorgang abschliessen.','warning');return false;}
 showAll=false;tireOnly=!!options.tyres;showRecovered=!!options.recovered;
 dialog=document.createElement('dialog');dialog.id='cr-dialog';dialog.setAttribute('aria-labelledby','cr-title');
 dialog.innerHTML='<header><h2 id="cr-title">Kundenradar</h2><button type="button" data-cr="close" aria-label="Schliessen">×</button></header><p id="cr-status" role="status">Kundenbesuche und Kontaktstand prüfen …</p><div id="cr-content"></div>';
 document.body.append(dialog);dialog.onclick=e=>{const b=e.target.closest('[data-cr]');if(b)void click(b);};dialog.oncancel=e=>{e.preventDefault();if(!loading&&discardAllowed())close();};dialog.showModal();
 const token=++generation;loading=true;
 try{state=await read(token,true);if(current(token)&&dialog?.open){feedback('Wochenvorschläge · Stand '+fmt(state.today));tile();render();}}
 catch(e){if(dialog?.open&&token===generation)feedback(e.message||'Verbindung prüfen.');}
 finally{if(token===generation)loading=false;}
 return true;
}
function resultForm(r,i){
 const node=dialog.querySelector('[data-cr-row="'+i+'"]');
 if(!node)return;
 const previous=dialog.querySelector('.cr-outcome');if(previous)previous.remove();
 const form=document.createElement('div');form.className='cr-outcome';
 form.innerHTML='<label>Rückmeldung <select name="cr-outcome"><option value="">Bitte wählen</option>'+Object.entries(core.outcomeNames).map(([v,l])=>'<option value="'+v+'">'+esc(l)+'</option>').join('')+'</select></label>'+
 '<label>Wiedervorlage <select name="cr-days"><option value="7">In einer Woche</option><option value="30" selected>In einem Monat</option><option value="90">In drei Monaten</option></select></label>'+
 '<label><input type="checkbox" name="cr-confirm"> Rückmeldung bestätigt (kein Termin und keine Nachricht werden erstellt).</label>'+btn('save','Speichern')+btn('cancel','Abbrechen');
 node.append(form);
}
async function click(b){
 if(!dialog?.open||loading)return;
 const a=b.dataset.cr;
 if(a==='close'){if(discardAllowed())close();return;}
 if(!state||!ready())return feedback('Abgleich ausstehend. Bitte neu öffnen.');
 if(['filter','all','recovered'].includes(a)){
   if(!discardAllowed())return;
   if(a==='filter')tireOnly=!tireOnly;if(a==='all')showAll=!showAll;if(a==='recovered')showRecovered=!showRecovered;
   return render();
 }
 const node=b.closest('[data-cr-row]'),r=node&&state.result.rows[Number(node.dataset.crRow)];
 if(!r)return;
 if(a==='result'){
   if(node.querySelector('.cr-outcome')||!discardAllowed())return;
   return resultForm(r,Number(node.dataset.crRow));
 }
 if(a==='cancel')return node.querySelector('.cr-outcome')?.remove();
 const form=node.querySelector('.cr-outcome');
 if(a==='save'&&(!form?.querySelector('[name=cr-confirm]')?.checked||!form.querySelector('[name=cr-outcome]').value))return feedback('Bitte Rückmeldung auswählen und ausdrücklich bestätigen.');
 if(a!=='save'&&!discardAllowed())return;
 const requested=a==='save'?{status:form.querySelector('[name=cr-outcome]').value,days:Number(form.querySelector('[name=cr-days]').value)}:null;
 const token=++generation;loading=true;
 try{
   const fresh=await read(token,true),match=untilStable(fresh.result.rows,r);
   if(!current(token)||AH_SYNC.fetching||!dialog?.open||!match)throw Error('Der Kundenstand hat sich geändert. Bitte neu prüfen.');
   // Data may have been reordered. Keep the visible rows bound to the displayed snapshot.
   const profileKey='a:'+match.kid;
   if(state.today!==fresh.today||(state.profiles[profileKey]?.rev??0)!==(fresh.profiles[profileKey]?.rev??0))
     throw Error('Das Kundenprofil oder der Tag hat sich geändert. Bitte neu prüfen.');
   if(a==='call'){
     const phone=phoneAllowed(match,fresh.profiles,fresh.contacts);
     if(!phone||!confirm('Telefonische Kontaktberechtigung für '+phone+' geprüft?'))return;
     if(!current(token)||AH_SYNC.fetching||fresh.rev!==AH_SYNC.revision||phoneAllowed(match,fresh.profiles,fresh.contacts)!==phone)return;
     window.location.href='tel:'+phone;feedback('Nummer geöffnet. Nur ein tatsächliches Gespräch als Rückmeldung bestätigen.');return;
   }
   if(a==='profile'){close();return ahSales.focusProfile('a:'+match.kid,'v:'+match.fid);}
   if(a==='wa'||a==='mail'){
     if(!match[a])throw Error('Die Kontaktberechtigung hat sich geändert. Bitte neu prüfen.');
     close();state=fresh;return ahSales.radarContact(match,a);
   }
   if(a==='gap'){const slot=fresh.gaps.find(x=>x.kid===match.kid)?.slot;if(!slot)throw Error('Zeitfenster nicht mehr verfügbar.');close();return await ahGaps.open(slot);}
   if(a==='save'){
     const key='a:'+match.kid,old=fresh.profiles[key]||{rev:0,data:{}},value=core.outcome(old.data.customerRadar,match,requested.status,clock().day,AH_SYNC.actor,requested.days);
     if(!value)throw Error('Rückmeldung nicht gültig oder alter Stand unklar.');
     const doc={...old.data,customerRadar:value};
     // Use the existing shared contact history for confirmed phone conversations.
     if(requested.status==='reached'){if(doc.log&&!Array.isArray(doc.log))throw Error('Kontaktverlauf zuerst prüfen.');doc.log=[{at:new Date(ahSyncNow()).toISOString(),ch:'phone',topic:'Kundenradar',purpose:'marketing',vehicle:match.fid},...(doc.log||[])].slice(0,30);}
     if(requested.status==='stop'){/* Radar opt-out only. Other consent changes use the existing contact review. */}
     const saved=await ahSyncRpc('ah_sales_save',{p_key:key,p_rev:old.rev,p_data:doc});
     if(!current(token)||saved?.rev!==old.rev+1)throw Error('Speicherung nicht bestätigt. Bitte aktualisieren.');
     const next=await read(token,true);if(!current(token))return;
     const confirmed=next.profiles[key];
     if(confirmed?.rev!==saved.rev||!Object.keys(value).every(k=>confirmed.data?.customerRadar?.[k]===value[k]))throw Error('Rückmeldung nicht im aktuellen Profil bestätigt. Bitte neu prüfen.');
     state=next;feedback('Rückmeldung gespeichert.');render();tile();
   }
 }catch(e){if(dialog?.open&&token===generation)feedback(e.message||'Vorgang nicht bestätigt.');}
 finally{if(token===generation)loading=false;}
}
function answer(t){
 if(!core.intent(t))return null;
 if(!allowed())return {text:'Das Kundenradar steht nur der Geschäftsleitung zur Verfügung.'};
 const tyres=/reifen|räder|rader|pneu|herbst/.test(t),recovered=/umsatz|zuruckgewonnen|ruckkehr/.test(t);
 const d=state?.result;
 return {text:d&&ready()?d.early+' frühzeitige und '+(d.overdue+d.high)+' auffällige Kunden. Prüfe die dokumentierten Vorschläge im Kundenradar.':'Ich prüfe die Besuche im Kundenradar. Es wird keine Nachricht automatisch versendet.',options:{tyres,recovered}};
}
globalThis.ahCustomerRadar=Object.freeze({open,sync,reset,answer,eligible});
setInterval(()=>{if(session&&scope()!==session)reset();else if(dialog?.open&&!ready()&&!loading){
 if(dialog.querySelector('.cr-outcome')){feedback('Abgleich ausstehend. Deine Eingabe bleibt erhalten.');return;}
 state=null;dialog.querySelector('#cr-content').replaceChildren();feedback('Abgleich geändert. Bitte neu öffnen.');
}},250);
setInterval(()=>void sync(),60000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void sync(true);});
document.addEventListener('click',e=>{if(e.target.closest('#cr-access'))void open();});
})();
