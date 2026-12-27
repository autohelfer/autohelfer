/* Private Fahrzeugakte: keine Speicherung ausser eigenen Sitzungsentwürfen. */
globalThis.ahVehicleHistory=(()=>{
'use strict';
let generation=0,headerGeneration=0,session='',active=null;
const drafts=new Map(),$=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const validId=v=>Number.isSafeInteger(v)&&v>0;
const can=()=>typeof AH_SYNC!=='undefined'&&AH_SYNC.phase==='ready'&&CURRENT_PROFILE?.rolle==='admin'&&CURRENT_PROFILE.aktiv!==false&&AH_SYNC.actor===CURRENT_USER?.id&&AH_SYNC.actor===CURRENT_PROFILE.id&&String(AH_SYNC.garage)===String(CURRENT_PROFILE.garage_id)&&String(AH_SYNC.garage)===String(ahStorage.garage)&&m51.live()===ahStorage.live;
const mode=()=>document.documentElement?.dataset.m51||(ahStorage.live?'live':'standard');
const scope=()=>JSON.stringify([AH_SYNC.epoch,AH_SYNC.garage,AH_SYNC.actor,CURRENT_PROFILE?.rolle,ahStorage.live,mode()]);
const car=fid=>db.fahrzeuge.find(f=>f.id===fid&&!f.geloescht&&f.status!=='inaktiv');
const ownerBasis=f=>JSON.stringify([f?.id,f?.kundeId,f?.vin,f?.besitzHistory,f?.status,f?.geloescht]);
const person=k=>k?.firma||[k?.vorname,k?.nachname].filter(Boolean).join(' ')||'Halter ungeklärt';
const vehicleName=f=>[f?.kennzeichen,f?.marke,f?.modell].filter(Boolean).join(' · ')||'Fahrzeug';
const date=v=>/^\d{4}-\d{2}-\d{2}$/.test(v||'')?new Date(v+'T12:00:00Z').toLocaleDateString('de-CH',{timeZone:'Europe/Zurich'}):'Unbekannt';
const stamp=v=>{const n=typeof v==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/.test(v)?new Date(v):null;return n&&Number.isFinite(+n)?n.toLocaleString('de-CH',{timeZone:'Europe/Zurich',dateStyle:'short',timeStyle:'short'}):'Unbekannt';};
const money=v=>typeof v==='number'&&Number.isFinite(v)?v.toLocaleString('de-CH',{style:'currency',currency:'CHF'}):'Unbekannt';
const warrantyName=v=>({none:'Keine Garantie',quality1:'Quality1',other:'Andere Garantie',unknown:'Garantie ungeklärt'})[v]||'Garantie ungeklärt';
function nativeDialog(){let d=$('avh-dialog');if(d)return d;d=document.createElement('dialog');d.id='avh-dialog';d.setAttribute('aria-labelledby','avh-title');document.body.append(d);d.oncancel=e=>{e.preventDefault();requestClose();};d.onclose=()=>{if(active&&!d.open)finishClose();};return d;}
function errorText(e){const t=e?.message||'';
 if(/CONFLICT/.test(t))return 'Auf einem anderen Gerät geändert. Deine Eingaben bleiben erhalten. Gemeinsamen Stand laden und beide Fassungen prüfen.';
 if(/OWNER_CHANGED/.test(t))return 'Halter inzwischen geändert. Die Zusage darf nicht ungeprüft übertragen werden.';
 if(/ADMIN|DENIED|SESSION|42501/.test(t))return 'Zugriff oder Sitzung geändert. Die private Fahrzeugakte ist gesperrt.';
 if(/INELIGIBLE/.test(t))return 'Fahrzeug, Halter, Auftrag und bisherigen Abschluss prüfen.';
 if(/ARGUMENT|INVALID/.test(t))return 'Datum, Betrag, Käufer und Umfang prüfen.';
 if(/PGRST202|42883/.test(e?.code))return 'Die lokale Fahrzeughistorien-Migration ist noch nicht eingerichtet.';
 return 'Fahrzeugakte nicht verfügbar. Verbindung prüfen; eigene Angaben bleiben erhalten.';}
function reset(){generation++;headerGeneration++;session='';drafts.clear();active=null;const d=$('avh-dialog');if(d?.open)d.close();d?.replaceChildren();const h=$('fzd-private-history');if(h){h.hidden=true;h.replaceChildren();}}
function ready(){if(!can()){reset();return false;}if(session!==scope()){reset();session=scope();}return true;}
const live=s=>!!s&&active===s&&s.generation===generation&&can()&&session===scope()&&s.scope===session;
function verify(s,r){if(!live(s)||!r||String(r.garage)!==String(AH_SYNC.garage)||r.actor!==AH_SYNC.actor||r.vehicle!==s.fid||r.mode!==mode())throw Error('AH_SESSION_CHANGED');return r;}
async function rpc(s,action,{id=null,data={},rev=null,request=null}={}){if(!live(s))throw Error('AH_SESSION_CHANGED');const r=await ahSyncRpc('ah_vehicle_history',{p_action:action,p_vehicle:s.fid,p_id:id,p_rev:rev,p_data:data,...(request?{p_request:request}:{})});if(!live(s))throw Error('AH_SESSION_CHANGED');return r;}
function status(t){if($('avh-status'))$('avh-status').textContent=t;}
function summaryText(v){if(!v)return 'Verkaufsstatus unbekannt';const label={yes:'Von uns verkauft',no:'Nicht von uns verkauft',unknown:'Verkaufsstatus unbekannt'}[v.soldByUs]||'Verkaufsstatus unbekannt',parts=[v.stockState==='owned'?'Im Eigenbestand':label],sale=v.lastSale;if(sale?.date)parts.push(date(sale.date));if(sale?.warrantyLabel)parts.push(['none','quality1','other','unknown'].includes(sale.warrantyLabel)?warrantyName(sale.warrantyLabel):sale.warrantyLabel);if(Number.isSafeInteger(v.openServices)&&v.openServices>0)parts.push(v.openServices+(v.openServices===1?' Gratisservice offen':' Gratisservices offen'));return parts.join(' · ');}
async function mount(fid){const h=$('fzd-private-history');if(!h)return;h.hidden=true;h.replaceChildren();if(!validId(fid)||!ready()||!car(fid))return;const token=++headerGeneration,context=session,basis=ownerBasis(car(fid));try{const r=await ahSyncRpc('ah_vehicle_history',{p_action:'hint',p_vehicle:fid,p_data:{}});if(token!==headerGeneration||!can()||session!==context||scope()!==context||ownerBasis(car(fid))!==basis||String(r?.garage)!==String(AH_SYNC.garage)||r?.actor!==AH_SYNC.actor||r?.vehicle!==fid||r.mode!==mode())return;const p=document.createElement('p');p.textContent=summaryText(r.summary);const b=document.createElement('button');b.type='button';b.className='btn btn-secondary';b.textContent='Interne Fahrzeugakte';b.onclick=()=>void open(fid);h.append(p,b);h.hidden=false;}catch{if(token!==headerGeneration||!can()||session!==context)return;const b=document.createElement('button');b.type='button';b.className='btn btn-secondary';b.textContent='Interne Fahrzeugakte prüfen';b.onclick=()=>void open(fid);h.append(b);h.hidden=false;}}
const field=(id,label,v='',type='text',extra='')=>`<label for="${id}">${label}<input id="${id}" type="${type}" value="${esc(v??'')}" ${extra}></label>`;
const price=(id,label,v)=>field(id,label,v,'number','min="0" step="0.01" placeholder="Unbekannt" inputmode="decimal"');
const area=(id,label,v='',max=2000)=>`<label for="${id}">${label}<textarea id="${id}" maxlength="${max}">${esc(v||'')}</textarea></label>`;
const checked=(id,label,v=false)=>`<label class="avh-check"><input id="${id}" type="checkbox" ${v?'checked':''}>${label}</label>`;
function buyerSelect(v){return '<label for="avh-buyer">Käufer / berechtigter Halter<select id="avh-buyer"><option value="">Bitte bewusst wählen</option>'+db.kunden.filter(k=>!k.geloescht&&k.status!=='inaktiv').map(k=>`<option value="${k.id}" ${k.id===v?'selected':''}>${esc(person(k))}</option>`).join('')+'</select></label>';}
function warrantyFields(w={}){return `<details open><summary>Garantie</summary><label for="avh-warranty-type">Status<select id="avh-warranty-type">${[['unknown','Noch ungeklärt'],['none','Keine'],['quality1','Quality1'],['other','Andere']].map(([v,t])=>`<option value="${v}" ${(w.type||'unknown')===v?'selected':''}>${t}</option>`).join('')}</select></label><div class="avh-pair">${field('avh-warranty-from','Beginn',w.from,'date')}${field('avh-warranty-until','Ende',w.until,'date')}</div>${field('avh-warranty-ref','Referenz (optional)',w.reference,'text','maxlength="140"')}${area('avh-warranty-note','Interne Garantienotiz',w.note)}</details>`;}
function formHTML(d,s){const v=d.values||{},type=d.type;let title='',body='';
 if(type==='acquire'){title='Ankauf erfassen';body=field('avh-purchase-date','Ankaufsdatum',v.date??s.state.day,'date')+price('avh-purchase-price','Einkaufspreis CHF · leer = unbekannt',v.purchaseCHF);}
 else if(type==='sell'){title='Verkauf abschliessen';body=field('avh-sale-date','Verkaufsdatum',v.date??s.state.day,'date')+buyerSelect(v.buyer)+price('avh-sale-price','Effektiver Verkaufspreis CHF · leer = unbekannt',v.saleCHF)+warrantyFields(v.warranty);}
 else if(type==='period_update'){title='Besitzperiode berichtigen';body='<div class="avh-pair">'+field('avh-purchase-date','Ankaufsdatum',v.boughtOn,'date')+price('avh-purchase-price','Einkaufspreis CHF · leer = unbekannt',v.purchaseCHF)+'</div>'+(v.soldOn?field('avh-sale-date','Verkaufsdatum',v.soldOn,'date')+buyerSelect(v.buyer)+price('avh-sale-price','Verkaufspreis CHF · leer = unbekannt',v.saleCHF)+warrantyFields(v.warranty):'')+area('avh-reason','Grund der Berichtigung',v.reason,500);}
 else if(type==='promise'){title='Zugesagte Leistung';body=buyerSelect(v.buyer)+`<label for="avh-promise-kind">Art<select id="avh-promise-kind"><option value="service" ${v.kind==='goodwill'?'':'selected'}>Gratisservice</option><option value="goodwill" ${v.kind==='goodwill'?'selected':''}>Kulanz / andere Leistung</option></select></label>`+area('avh-promise-scope','Interner Umfang',v.text)+area('avh-promise-public','Freigegebener Leistungshinweis für die Werkstatt',v.publicText,500)+field('avh-promise-qty','Zugesagte Menge',v.qty??1,'number','min="1" max="1000" step="1"')+'<div class="avh-pair">'+field('avh-promise-from','Gültig ab (optional)',v.validFrom,'date')+field('avh-promise-until','Gültig bis (optional)',v.validUntil,'date')+'</div>'+checked('avh-promise-released','Leistungshinweis für die berechtigte Werkstatt freigeben',!!v.released)+`<label for="avh-promise-state">Status<select id="avh-promise-state"><option value="active" ${v.state==='cancelled'?'':'selected'}>Aktiv</option><option value="cancelled" ${v.state==='cancelled'?'selected':''}>Aufheben</option></select></label><p>Die Zusage gilt für den bestätigten Halter. Ein Halterwechsel überträgt keine alte Zusage.</p>`;}
 else if(type==='attach_stock'){title='Bestehenden Verkaufsabschluss zuordnen';body='<p>Fahrzeug-ID '+s.fid+' anhand der Unterlagen mit dem bestätigten Abschluss abgleichen. Es erfolgt keine automatische Zuordnung nach Marke oder Kontrollschild.</p><label for="avh-stock-source">Bestätigter Abschluss<select id="avh-stock-source"><option value="">Bewusst auswählen</option>'+(s.stockOptions||d.stockOptions||[]).map(o=>'<option value="'+esc(o.key)+'" '+(o.key===v.key?'selected':'')+'>'+esc([o.data.marke,o.data.modell,o.data.deal.soldOn,o.data.deal.receipt].filter(Boolean).join(' · '))+'</option>').join('')+'</select></label>'+buyerSelect(v.buyer)+'<p>Belegte Kauf- und Verkaufswerte werden unverändert übernommen. Der bisherige Verkaufsradar bleibt erhalten.</p>';}
 else if(type==='note'){title='Geschützte Notiz';body=area('avh-note','Interne Notiz',v.text);}
 else if(type==='review'){title='Verkaufsstatus prüfen';body=`<label for="avh-sold">Von uns verkauft?<select id="avh-sold">${[['unknown','Unbekannt'],['yes','Ja'],['no','Nein']].map(([v,t])=>`<option value="${v}" ${d.values.soldByUs===v?'selected':''}>${t}</option>`).join('')}</select></label><p>Fehlende frühere Verkaufsdaten bedeuten «Unbekannt». Besitzperioden bleiben separat erhalten.</p>`;}
 else if(type==='reverse'){title='Einlösung korrigieren';body=area('avh-reason','Grund der Rücknahme',v.reason,500)+'<p>Die Korrektur bleibt nachvollziehbar. Eine aktive Kundenrechnung muss gegebenenfalls zuerst storniert werden.</p>';}
 return `<form id="avh-form"><h3>${title}</h3>${body}${['note','reverse'].includes(type)?'':checked('avh-reviewed','Zuordnung, Halter und angezeigte Angaben geprüft')}<div class="avh-actions"><button class="avh-primary" type="submit" id="avh-save">${type==='note'?'Notiz speichern':type==='reverse'?'Einlösung korrigieren':'Angaben speichern'}</button><button type="button" id="avh-form-cancel">Entwurf schliessen</button></div></form>`;
}

function periodHTML(p,s){const owned=p.state==='owned',w=p.warranty||{},costs=s.state.documents.filter(d=>d.kind==='internal'&&d.period===p.id&&d.status!=='void'),known=costs.length>0&&costs.every(d=>d.data?.complete&&typeof d.data?.totalCHF==='number'),amount=known?costs.reduce((n,d)=>n+d.data.totalCHF,0):null;
 return `<article class="avh-record"><h3>${owned?'Im Eigenbestand':'Verkauft'} · Ankauf ${esc(date(p.boughtOn))}</h3><p>Einkauf ${esc(money(p.purchaseCHF))} · ${costs.length?'Interne Belege '+esc(money(amount))+(known?'':' · Kosten ungeklärt'):'Keine internen Belege'}</p>${!owned?`<p>Verkauf ${esc(date(p.soldOn))} · ${esc(money(p.saleCHF))} · Käufer ${esc(person(db.kunden.find(k=>k.id===p.buyer)))}</p><p>${esc(warrantyName(w.type))}${w.from?' · ab '+esc(date(w.from)):''}${w.until?' · bis '+esc(date(w.until)):''}</p><details><summary>Garantiedetails</summary><p>Referenz: ${esc(w.reference||'Keine Angabe')}</p><p>${esc(w.note||'Keine interne Notiz')}</p></details>`:''}<div class="avh-actions">${owned?`<button type="button" data-avh-sell="${esc(p.id)}">Verkauf erfassen</button>`:''}<button type="button" data-avh-period="${esc(p.id)}">Angaben berichtigen</button></div></article>`;}
function promiseHTML(p){return `<article class="avh-record"><h3>${p.kind==='service'?'Gratisservice':'Kulanz'} · ${esc(p.remaining)} von ${esc(p.qty)} offen</h3><p>${esc(p.text)}</p><p>Halter: ${esc(person(db.kunden.find(k=>k.id===p.buyer)))}${p.validFrom?' · ab '+esc(date(p.validFrom)):''}${p.validUntil?' · bis '+esc(date(p.validUntil)):''}</p><p>${p.state==='cancelled'?'Aufgehoben':p.eligible?'Für diesen Halter verfügbar':esc(p.reason||'Zuordnung oder Gültigkeit prüfen')}</p><p class="avh-meta">Werkstatthinweis ${p.released?'freigegeben':'nicht freigegeben'}${p.publicText?' · '+esc(p.publicText):''}</p><button type="button" data-avh-promise="${esc(p.id)}" ${p.state==='cancelled'?'disabled':''}>Zusage bearbeiten</button></article>`;}
function recordsHTML(s){const v=s.state,summary=v.summary||{};
 return `<div class="avh-actions"><button type="button" class="avh-primary" id="avh-acquire" ${v.periods.some(p=>p.state==='owned')?'disabled':''}>Ankauf erfassen</button><button type="button" id="avh-promise-new">Leistung zusagen</button></div><p>${esc(summaryText({...summary,lastSale:summary.lastSale?{date:summary.lastSale.date,warrantyLabel:warrantyName(summary.lastSale.warranty?.type)}:null}))}</p><p>Einkauf ${esc(money(summary.purchaseCHF))} · Aufbereitung ${esc(money(summary.internalCHF))} · Total ${esc(money(summary.totalCHF))}${summary.incomplete?' · Ungeklärte Werte':''}</p>
 <details open><summary>Besitz- und Verkaufsperioden (${v.periods.length})</summary>${v.periods.length?[...v.periods].sort((a,b)=>String(b.boughtOn).localeCompare(String(a.boughtOn))).map(p=>periodHTML(p,s)).join(''):'<p>Noch keine bestätigte Besitzperiode.</p>'}<button type="button" id="avh-review">Früheren Verkaufsstatus prüfen</button><button type="button" id="avh-stock-attach">Bestehenden Verkaufsabschluss zuordnen</button></details>
 <details open><summary>Zugesagte Leistungen (${v.promises.length})</summary>${v.promises.map(promiseHTML).join('')||'<p>Keine zugesagte Leistung erfasst.</p>'}</details>
 <details><summary>Einlösungen und Korrekturen (${v.redemptions.length})</summary>${v.redemptions.map(r=>`<article class="avh-record"><p>${esc(stamp(r.at))} · Auftrag ${esc(r.job)} · Menge ${esc(r.qty)} · ${r.status==='reversed'?'Korrigiert':'Eingelöst'}</p>${r.reason?'<p>'+esc(r.reason)+'</p>':''}<div class="avh-actions"><button type="button" data-avh-job="${esc(r.job)}">Auftrag öffnen</button>${r.status==='active'?`<button type="button" data-avh-reverse="${esc(r.id)}">Einlösung korrigieren</button>`:''}</div></article>`).join('')||'<p>Noch keine Einlösung.</p>'}</details>
 <details><summary>Private Belege (${v.documents.length})</summary>${v.documents.map(d=>`<article class="avh-record"><p>${esc(d.number||'Nummer offen')} · ${d.kind==='internal'?'Interne Rechnung':'Gratis-Leistungsnachweis'} · ${esc(({draft:'Entwurf',final:'Abgeschlossen',void:'Storniert'})[d.status]||'Status prüfen')}</p><p>${esc(date(d.data?.date))} · ${esc(money(d.data?.totalCHF))}${d.data?.complete?'':' · Werte ungeklärt'}</p><button type="button" data-avh-document="${esc(d.id)}">Privaten Beleg öffnen</button></article>`).join('')||'<p>Noch keine privaten Belege.</p>'}</details>
 <details><summary>Geschützte Notizen (${v.notes.length})</summary><button type="button" id="avh-note-new">Notiz erfassen</button>${v.notes.map(n=>`<article class="avh-record"><p>${esc(n.text)}</p><p class="avh-meta">${esc(stamp(n.at))} · Bearbeiter ${esc(n.actor)}</p></article>`).join('')}</details>`;
}

function render(s){if(!live(s)||!s.state)return;const d=nativeDialog(),focus=d.contains(document.activeElement)?document.activeElement:null,focusId=focus?.id,selection=focus?.selectionStart,scroll=d.querySelector('.avh-body')?.scrollTop||0,closing=s.draft?.dirty&&$('avh-unsaved')?.hidden===false;
 d.innerHTML=`<header class="avh-header"><div><h2 id="avh-title">Interne Fahrzeugakte</h2><p class="avh-meta">${esc(vehicleName(car(s.fid)))} · Nur für berechtigte Personen</p></div><button type="button" id="avh-close">Schliessen</button></header><div class="avh-body"><p id="avh-status" role="status" aria-live="polite">${esc(s.message||'')}</p><div id="avh-conflict" role="alert" ${s.conflict?'':'hidden'}><p>Dein Entwurf bleibt erhalten. Der bisherige Stand darf nicht überschrieben werden.</p><button type="button" id="avh-refresh">Gemeinsamen Stand laden</button><button type="button" id="avh-rebase" ${s.fresh&&!s.ownerConflict?'':'hidden'}>Neueren Stand und eigene Angaben geprüft</button></div><div id="avh-unsaved" ${closing?'':'hidden'}><p>Ungespeicherte Angaben. Den Entwurf kannst Du in dieser Sitzung behalten.</p><div class="avh-actions"><button type="button" id="avh-keep">Schliessen und merken</button><button type="button" id="avh-continue">Weiter bearbeiten</button><button type="button" id="avh-discard">Entwurf verwerfen</button></div></div><section id="avh-editor">${s.draft?formHTML(s.draft,s):''}</section><section id="avh-records">${recordsHTML(s)}</section></div><footer class="avh-footer"><span class="avh-meta">Geschützte Daten · Kundenbelege bleiben getrennt.</span></footer>`;
 $('avh-close').onclick=requestClose;$('avh-keep').onclick=finishClose;$('avh-continue').onclick=()=>{$('avh-unsaved').hidden=true;};
 $('avh-discard').onclick=()=>{drafts.delete(s.fid);s.draft=null;s.conflict=false;s.fresh=null;s.ownerConflict=false;s.uncertain=false;render(s);};
 $('avh-refresh').onclick=()=>void refresh(s);
 $('avh-rebase').onclick=()=>{if(!live(s)||!s.draft||!s.fresh||s.ownerConflict)return;s.state=s.fresh;s.fresh=null;s.draft.baseRev=s.state.rev;s.draft.ownerRev=s.state.ownerRev;delete s.draft.request;delete s.draft.sent;s.conflict=false;s.uncertain=false;s.message='Beide Fassungen geprüft. Eigene Angaben nochmals prüfen und bewusst speichern.';render(s);};
 $('avh-stock-attach').onclick=()=>void stockForm(s);
 $('avh-acquire').onclick=()=>startForm(s,'acquire',null,{});
 $('avh-promise-new').onclick=()=>startForm(s,'promise',null,{buyer:car(s.fid)?.kundeId,kind:'service',qty:1,period:s.state.summary.currentPeriod});
 $('avh-review').onclick=()=>startForm(s,'review',null,{soldByUs:s.state.summary.soldByUs});$('avh-note-new').onclick=()=>startForm(s,'note',null,{});
 for(const b of d.querySelectorAll('[data-avh-sell]'))b.onclick=()=>startForm(s,'sell',b.dataset.avhSell,{});
 for(const b of d.querySelectorAll('[data-avh-period]'))b.onclick=()=>{const p=s.state.periods.find(p=>p.id===b.dataset.avhPeriod);if(p)startForm(s,'period_update',p.id,{...p});};
 for(const b of d.querySelectorAll('[data-avh-promise]'))b.onclick=()=>{const p=s.state.promises.find(p=>p.id===b.dataset.avhPromise);if(p)startForm(s,'promise',p.id,{...p});};
 for(const b of d.querySelectorAll('[data-avh-reverse]'))b.onclick=()=>startForm(s,'reverse',b.dataset.avhReverse,{});
 for(const b of d.querySelectorAll('[data-avh-job]'))b.onclick=()=>{const id=Number(b.dataset.avhJob);if(validId(id)&&db.auftraege.some(a=>a.id===id&&a.fahrzeugId===s.fid)){finishClose();openModal('auftrag',id);}};
 for(const b of d.querySelectorAll('[data-avh-document]'))b.onclick=()=>{if(!live(s))return;if(globalThis.ahVehicleBilling?.openDocument)void globalThis.ahVehicleBilling.openDocument(s.fid,b.dataset.avhDocument);else status('Privaten Beleg im zugehörigen Auftrag öffnen.');};
 const form=$('avh-form');if(form){form.oninput=e=>{if(e.target.id==='avh-reviewed')return;s.draft.dirty=true;readForm(s);if($('avh-reviewed'))$('avh-reviewed').checked=false;};form.onchange=form.oninput;form.onsubmit=e=>{e.preventDefault();void save(s);};$('avh-form-cancel').onclick=requestClose;}
 if(s.busy){for(const b of d.querySelectorAll('button'))b.disabled=true;form?.setAttribute('inert','');}
 if((s.conflict||s.uncertain)&&$('avh-save'))$('avh-save').disabled=true;
 d.querySelector('.avh-body').scrollTop=scroll;if(focusId){const f=$(focusId);f?.focus({preventScroll:true});if(typeof selection==='number'&&f?.setSelectionRange&&['text','textarea'].includes(f.type))f.setSelectionRange(selection,selection);}
}
function stockAvailable(key,r,garage){return /^a:radar\.stock\.[A-Za-z0-9_-]{1,48}$/.test(key)&&r?.data?.kind==='stock'&&r.data.garageId===garage&&r.data.geloescht!==true&&r.data.geloescht!=='true'&&r.data.status==='sold'&&r.data.deal?.verified===true&&Number.isSafeInteger(r.rev)&&r.rev>0;}
async function stockForm(s){
 if(!live(s)||s.busy)return;if(s.draft?.dirty){status('Zuerst den offenen Entwurf speichern oder bewusst schliessen.');return;}
 s.busy=true;status('Bestätigte Abschlüsse werden geprüft …');
 try{const rows=await ahSyncRpc('ah_sales_read');if(!live(s))return;
   s.stockOptions=Object.entries(rows||{}).filter(([key,r])=>stockAvailable(key,r,AH_SYNC.garage)).map(([key,r])=>({key,rev:r.rev,data:r.data}));
   s.busy=false;if(!s.stockOptions.length){status('Keine bestätigten Abschlüsse im aktuellen Verkaufsradar. Ungeklärte Daten zuerst dort prüfen.');return;}
   startForm(s,'attach_stock',null,{key:'',buyer:null});
 }catch(e){if(live(s))status(errorText(e));}finally{if(live(s))s.busy=false;}
}
function startForm(s,type,id,values){if(!live(s))return;if(s.busy){status('Zuerst den laufenden Vorgang abwarten.');return;}if(s.ownerPending||s.ownerConflict){status('Halterstand zuerst über «Gemeinsamen Stand laden» prüfen.');return;}if(s.draft?.dirty){status('Der offene Entwurf bleibt erhalten. Zuerst speichern oder über «Schliessen» bewusst verwerfen.');$('avh-editor').scrollIntoView({block:'nearest'});return;}s.draft={type,id,values,baseRev:s.state.rev,ownerRev:s.state.ownerRev,dirty:false};if(type==='attach_stock')s.draft.stockOptions=(s.stockOptions||[]).map(o=>({key:o.key,rev:o.rev,data:{marke:o.data.marke,modell:o.data.modell,deal:{soldOn:o.data.deal.soldOn,receipt:o.data.deal.receipt}}}));s.message='';s.conflict=false;s.fresh=null;render(s);$('avh-editor').scrollIntoView({block:'start'});$('avh-form')?.querySelector('input,select,textarea')?.focus();}
const value=id=>$(id)?.value?.trim()??'';
const amount=id=>{const v=value(id);return v===''?null:/^\d+(?:[.,]\d{1,2})?$/.test(v)?Number(v.replace(',','.')):NaN;};
function readForm(s){if(!s.draft)return;const d=s.draft,t=d.type,old=d.values,warranty=()=>({type:value('avh-warranty-type'),from:value('avh-warranty-from')||null,until:value('avh-warranty-until')||null,reference:value('avh-warranty-ref'),note:value('avh-warranty-note')});
 if(t==='acquire')d.values={date:value('avh-purchase-date'),purchaseCHF:amount('avh-purchase-price')};
 if(t==='sell')d.values={date:value('avh-sale-date'),buyer:Number(value('avh-buyer'))||null,saleCHF:amount('avh-sale-price'),warranty:warranty()};
 if(t==='period_update')d.values={boughtOn:value('avh-purchase-date'),purchaseCHF:amount('avh-purchase-price'),soldOn:old.soldOn?value('avh-sale-date'):null,buyer:old.soldOn?Number(value('avh-buyer'))||null:null,saleCHF:old.soldOn?amount('avh-sale-price'):null,warranty:old.soldOn?warranty():old.warranty,reason:value('avh-reason')};
 if(t==='promise')d.values={buyer:Number(value('avh-buyer'))||null,period:old.period??null,kind:value('avh-promise-kind'),text:value('avh-promise-scope'),publicText:value('avh-promise-public'),qty:Number(value('avh-promise-qty')),validFrom:value('avh-promise-from')||null,validUntil:value('avh-promise-until')||null,released:!!$('avh-promise-released')?.checked,state:value('avh-promise-state')};
 if(t==='attach_stock'){const key=value('avh-stock-source'),stock=(s.stockOptions||d.stockOptions||[]).find(o=>o.key===key);d.values={key,stockRev:stock?.rev||null,buyer:Number(value('avh-buyer'))||null};}
 if(t==='note')d.values={text:value('avh-note')};if(t==='review')d.values={soldByUs:value('avh-sold')};if(t==='reverse')d.values={reason:value('avh-reason')};if(d.dirty)drafts.set(s.fid,d);
}

function stateValid(r,s){verify(s,r);if(!Number.isSafeInteger(r.rev)||r.rev<0||!Number.isSafeInteger(r.ownerRev)||r.ownerRev<0||!r.summary||!['periods','promises','notes','documents','redemptions'].every(k=>Array.isArray(r[k])))throw Error('AH_VEHICLE_ARGUMENTS');return r;}
async function refresh(s){
 if(!live(s)||s.busy)return;
 s.busy=true;status('Gemeinsamen Stand laden …');
 try{
  const anchor=stateValid(await rpc(s,'read'),s);
  let next=anchor;
  if(s.ownerPending||s.ownerConflict){const aligned=await alignedOwner(s,anchor);next=aligned.state;s.owner=aligned.owner;}
  else s.owner=ownerBasis(car(s.fid));
  if(!live(s))return;
  if(s.draft?.dirty){
   s.fresh=next;s.ownerConflict=s.draft.ownerRev!==next.ownerRev;s.conflict=true;
   s.message=s.ownerConflict?'Halterzuordnung geändert. Alten Zusageentwurf verwerfen und den aktuellen Halter neu prüfen.':'Neueren Stand geladen. Gespeicherte Angaben unten mit Deinem Entwurf vergleichen.';
   s.state=next;
  }else{
   s.state=next;s.fresh=null;s.conflict=false;s.ownerConflict=false;s.ownerPending=false;s.uncertain=false;
   s.message='Gemeinsamer Stand geladen.';
  }
 }catch(e){if(live(s))s.message=errorText(e);}
 finally{if(live(s)){s.busy=false;render(s);}}
}
function validateDraft(s){const d=s.draft,v=d.values;if(ownerBasis(car(s.fid))!==s.owner)throw Error('AH_VEHICLE_OWNER_CHANGED');if(AH_SYNC.outbox?.length||AH_SYNC.fetching||AH_SYNC.conflict||AH_SYNC.error)throw Error('Zuerst die offenen Änderungen vollständig abgleichen.');if(d.ownerRev!==s.state.ownerRev||s.ownerConflict)throw Error('AH_VEHICLE_OWNER_CHANGED');if(d.baseRev!==s.state.rev||s.conflict||s.uncertain)throw Error('AH_VEHICLE_CONFLICT');for(const k of ['purchaseCHF','saleCHF'])if(v[k]!==undefined&&v[k]!==null&&(!Number.isFinite(v[k])||v[k]<0))throw Error('AH_VEHICLE_ARGUMENTS');if(!['note','reverse'].includes(d.type)&&!$('avh-reviewed')?.checked)throw Error('Angaben und Halter zuerst ausdrücklich prüfen.');if(d.type==='promise'&&(!v.text||!validId(v.buyer)||!Number.isSafeInteger(v.qty)||v.qty<1))throw Error('AH_VEHICLE_ARGUMENTS');if(d.type==='attach_stock'&&(!v.key||!validId(v.stockRev)||!validId(v.buyer)))throw Error('AH_VEHICLE_ARGUMENTS');if(d.type==='note'&&!v.text||d.type==='reverse'&&!v.reason)throw Error('AH_VEHICLE_ARGUMENTS');}

// Die bestätigte private Halterrevision umschliesst den frischen Workshopstand.
// Ein eigener Verkauf darf nicht nachträglich wie eine fremde Änderung wirken.
async function alignedOwner(s,anchor,expectedKid){
 await ahSyncRefresh();
 if(!live(s))throw Error('AH_SESSION_CHANGED');
 if(AH_SYNC.error||AH_SYNC.conflict||AH_SYNC.outbox?.length||AH_SYNC.fetching)throw Error('AH_VEHICLE_OWNER_SYNC');
 const f=car(s.fid),basis=ownerBasis(f);
 if(!f||expectedKid!==undefined&&(f.kundeId??null)!==expectedKid)throw Error('AH_VEHICLE_OWNER_CHANGED');
 const next=stateValid(await rpc(s,'read'),s);
 if(next.ownerRev!==anchor.ownerRev||ownerBasis(car(s.fid))!==basis)throw Error('AH_VEHICLE_OWNER_CHANGED');
 return {state:next,owner:basis};
}
async function save(s){
 if(!live(s)||s.busy||!s.draft)return;
 readForm(s);
 try{validateDraft(s);}catch(e){status(e.message.startsWith('AH_')?errorText(e):e.message);return;}
 const d=s.draft,data=JSON.parse(JSON.stringify(d.values));
 if(!['note','reverse'].includes(d.type))data.reviewed=true;
 const serialized=JSON.stringify(data);
 if(d.sent!==serialized){d.request=ahSyncUuid();d.sent=serialized;}
 let confirmed=null;
 s.busy=true;render(s);
 try{
  const r=await rpc(s,d.type,{id:d.id,rev:d.baseRev,data,request:d.request});
  if(!live(s))return;
  if(r?.ok!==true)throw Error('AH_VEHICLE_ARGUMENTS');
  confirmed=stateValid(r.state,s);
  if(confirmed.ownerRev!==s.state.ownerRev){
   status('Gespeichert. Aktuellen Halterstand abgleichen …');
   const next=await alignedOwner(s,confirmed,d.type==='sell'?data.buyer:['acquire','attach_stock'].includes(d.type)?null:undefined);
   s.state=next.state;s.owner=next.owner;
  }else{s.state=confirmed;s.owner=ownerBasis(car(s.fid));}
  s.draft=null;s.fresh=null;s.conflict=false;s.ownerConflict=false;s.ownerPending=false;s.uncertain=false;drafts.delete(s.fid);
  s.message='Gespeichert. Gemeinsamen Stand prüfen.';void mount(s.fid);
 }catch(e){if(live(s)){
  if(confirmed){
   s.state=confirmed;s.owner=ownerBasis(car(s.fid));s.draft=null;s.fresh=null;drafts.delete(s.fid);
   s.conflict=true;s.ownerConflict=true;s.ownerPending=true;s.uncertain=false;
   s.message='Änderung gespeichert. Halterstand noch nicht bestätigt. Gemeinsamen Stand laden; den Vorgang nicht erneut anlegen.';
  }else{
   s.message=errorText(e);
   if(/CONFLICT|OWNER_CHANGED/.test(e?.message||'')){s.conflict=true;s.ownerConflict=/OWNER_CHANGED/.test(e.message);}
   else if(!/AH_VEHICLE_ARGUMENT|AH_VEHICLE_INVALID|AH_VEHICLE_INELIGIBLE/.test(e?.message||'')){s.uncertain=true;s.conflict=true;}
  }
 }}finally{if(live(s)){s.busy=false;render(s);}}
}
function finishClose(){const s=active;if(!s)return;if(s.draft?.dirty){readForm(s);drafts.set(s.fid,s.draft);}else drafts.delete(s.fid);active=null;generation++;const d=$('avh-dialog');if(d?.open)d.close();d?.replaceChildren();}
function requestClose(){const s=active;if(!live(s))return reset();if(s.busy)return;if(s.draft?.dirty){readForm(s);$('avh-unsaved').hidden=false;$('avh-unsaved').scrollIntoView({block:'nearest'});$('avh-continue').focus();return;}finishClose();}

async function open(fid){if(!validId(fid)||!ready()||!car(fid))return;if(active){if(active.fid===fid){if(active.loading)await active.loading.catch(()=>{});if(active?.fid===fid)nativeDialog().focus();return;}if(active.draft?.dirty){status('Zuerst den offenen Fahrzeugentwurf speichern oder bewusst schliessen.');return;}finishClose();}const s=active={fid,scope:session,generation,owner:ownerBasis(car(fid)),state:null,draft:null,busy:true,message:''};const d=nativeDialog();d.innerHTML='<div class="avh-body"><h2 id="avh-title">Interne Fahrzeugakte</h2><p role="status">Geschützte Angaben laden …</p><button type="button" id="avh-close">Schliessen</button></div>';$('avh-close').onclick=finishClose;d.showModal();try{s.loading=rpc(s,'read');const next=stateValid(await s.loading,s);if(!live(s))return;if(ownerBasis(car(fid))!==s.owner)throw Error('AH_VEHICLE_OWNER_CHANGED');s.state=next;const draft=drafts.get(fid);if(draft){s.draft=draft;s.conflict=draft.baseRev!==next.rev;s.ownerConflict=draft.ownerRev!==next.ownerRev;if(s.conflict||s.ownerConflict){s.conflict=true;s.message='Gemerkter Entwurf trifft auf einen geänderten Stand. Vor einer Übernahme erneut prüfen.';}}s.busy=false;render(s);$('avh-close').focus();}catch(e){if(live(s)){s.busy=false;d.innerHTML='<div class="avh-body"><h2 id="avh-title">Interne Fahrzeugakte</h2><p role="alert">'+esc(errorText(e))+'</p><button type="button" id="avh-close">Schliessen</button></div>';$('avh-close').onclick=finishClose;}}}
async function preparePromise(draft){if(!draft||!validId(draft.fid)||!validId(draft.kid)||!ready()||draft.actor!==AH_SYNC.actor||String(draft.garage)!==String(AH_SYNC.garage)||draft.epoch!==AH_SYNC.epoch||car(draft.fid)?.kundeId!==draft.kid||typeof draft.text!=='string'||!draft.text.trim())return;await open(draft.fid);const s=active;if(!live(s)||s.fid!==draft.fid||!s.state||car(draft.fid)?.kundeId!==draft.kid||draft.epoch!==AH_SYNC.epoch)return;if(s.busy){status('Zuerst den laufenden Vorgang abwarten.');return;}if(s.draft?.dirty){status('Ein eigener Zusageentwurf ist bereits offen. Zuerst speichern oder bewusst verwerfen.');return;}startForm(s,'promise',null,{buyer:draft.kid,period:s.state.summary.currentPeriod,kind:'service',text:draft.text.trim(),qty:1,publicText:'',released:false});s.draft.dirty=true;drafts.set(s.fid,s.draft);status('Sprachentwurf vorbereitet. Umfang und aktuellen Halter prüfen; noch nichts gespeichert.');}
// Geschützte Einträge direkt in der autorisierten, aktuell ausgewählten Ansicht darstellen.
// Keine Vollzustände oder Notizdaten über die öffentliche UI-Schnittstelle zurückgeben.
let memoryGeneration=0;
async function renderMemory(fid,kid,query=''){
 const area=$('gm-private-results'),token=++memoryGeneration,sessionAt=can()?scope():'',basis=can()?ownerBasis(car(fid)):'';
 const current=()=>{const c=typeof ixHub!=='undefined'?ixHub.voiceContext():null;return !!area&&area.isConnected&&can()&&scope()===sessionAt&&ownerBasis(car(fid))===basis&&car(fid)?.kundeId===kid&&token===memoryGeneration&&$('aa-panel')?.dataset.ixView==='memory'&&c?.fid===fid&&c?.kid===kid;};
 if(!validId(fid)||!validId(kid)||!current())return;
 area.textContent='Geschützte Fahrzeugakte wird geladen …';
 try{
  const r=await ahSyncRpc('ah_vehicle_history',{p_action:'read',p_vehicle:fid,p_data:{}});
  if(!current())return;
  if(String(r?.garage)!==String(AH_SYNC.garage)||r.actor!==AH_SYNC.actor||r.vehicle!==fid||r.mode!==mode()||!Array.isArray(r.notes)||!Array.isArray(r.promises))throw Error('AH_SESSION_CHANGED');
  const terms=globalThis.ahGarageMemoryCore.tokens(query),matches=t=>terms.every(w=>String(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().includes(w));
  const notes=r.notes.filter(n=>typeof n.text==='string'&&matches(n.text)).slice(0,10),
    promises=r.promises.filter(p=>p.buyer===kid&&p.eligible===true&&p.remaining>0&&typeof p.text==='string'&&matches(p.text));
  area.innerHTML='<h3>Geschützte Fahrzeugakte</h3>'+notes.map(n=>`<article><strong>Interne historische Notiz</strong><p style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(n.text)}</p><small>${esc(stamp(n.at))}</small></article>`).join('')+
    promises.map(p=>`<article><strong>Erfasste Zusage · ${esc(p.remaining)} offen</strong><p>${esc(p.text)}</p><small>${esc([p.validFrom,p.validUntil].filter(Boolean).join(' – ')||'Gültigkeit in der Fahrzeugakte prüfen')}</small></article>`).join('')+
    (!notes.length&&!promises.length?'<p>Keine passenden Notizen oder offenen Zusagen.</p>':'')+
    '<button type="button" data-ix="gm-private" class="ix-link">Original in Fahrzeugakte prüfen</button>';
 }catch{if(current())area.textContent='Geschützte Fahrzeugakte nicht verfügbar. Bitte später neu laden.';}
}
// Sprachentwurf: dieselbe geschützte Fahrzeugakte, kein zusätzlicher Speicher.
async function prepareNote(draft){
 if(!draft||!validId(draft.fid)||!validId(draft.kid)||!ready()||draft.actor!==AH_SYNC.actor||draft.garage!==AH_SYNC.garage||draft.epoch!==AH_SYNC.epoch||car(draft.fid)?.kundeId!==draft.kid||typeof draft.text!=='string'||!draft.text.trim()||draft.text.length>2000)return;
 await open(draft.fid);const s=active;
 if(!live(s)||s.fid!==draft.fid||!s.state||car(draft.fid)?.kundeId!==draft.kid||draft.epoch!==AH_SYNC.epoch)return;
 if(s.busy||s.draft?.dirty||s.conflict||s.ownerPending||s.ownerConflict){status('Offenen Entwurf oder Halterstand zuerst prüfen.');return;}
 if(s.state.notes.some(n=>String(n.text||'').trim()===draft.text.trim())){status('Diese Notiz besteht bereits.');return;}
 startForm(s,'note',null,{text:draft.text.trim()});
 if(s.draft?.type==='note'){s.draft.dirty=true;drafts.set(s.fid,s.draft);status('Entwurf vorbereitet. Bitte prüfen und bewusst speichern.');}
}
setInterval(()=>{if(session&&(!can()||scope()!==session)){reset();return;}if(active&&ownerBasis(car(active.fid))!==active.owner){const s=active;if(s.busy)return;s.owner=ownerBasis(car(s.fid));s.ownerConflict=true;s.conflict=true;s.message='Fahrzeug- oder Halterzuordnung geändert. Gemeinsamen Stand laden; keine ungeprüfte Übertragung.';render(s);}},250);
setInterval(()=>{if(!can()||document.hidden)return;const s=active;if(s&&!s.busy&&!s.draft)void refresh(s);if(!s&&$('page-fahrzeug-detail')?.classList.contains('active')&&typeof _currentFzId!=='undefined'&&validId(_currentFzId))void mount(_currentFzId);},15000);
window.addEventListener('beforeunload',e=>{if(can()&&[...drafts.values()].some(d=>d.dirty)){e.preventDefault();e.returnValue='';}});
window.addEventListener('pagehide',reset);

return Object.freeze({mount,open,preparePromise,prepareNote,renderMemory,reset});
})();
