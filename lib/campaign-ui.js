/* Gespeicherte Zielgruppen im bestehenden Verkauf. Keine Versandfreigabe durch dieses Modul. */
globalThis.ahCampaign=(()=>{
'use strict';
let scope='',serial=0,renderGeneration=0,busy=false,loaded=false,groups=[],fields=[],draft=null,dirty=false,textDirty=false,evaluation=null,selected=new Set(),personal=new Map(),message='',conflict=false,guard=null,mounted=null,renderedGroup=null,proposals=[],pendingRequest=null;
const $=id=>document.getElementById(id),root=()=>$('acu-root');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const copy=v=>JSON.parse(JSON.stringify(v));
const stable=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const mode=()=>document.documentElement?.dataset.m51||(ahStorage.live?'live':'standard');
const can=()=>typeof AH_SYNC!=='undefined'&&AH_SYNC.phase==='ready'&&CURRENT_PROFILE?.rolle==='admin'&&CURRENT_PROFILE.aktiv!==false&&AH_SYNC.actor===CURRENT_USER?.id&&AH_SYNC.actor===CURRENT_PROFILE.id&&String(AH_SYNC.garage)===String(CURRENT_PROFILE.garage_id)&&String(AH_SYNC.garage)===String(ahStorage.garage)&&m51.live()===ahStorage.live;
const key=()=>[AH_SYNC.epoch,AH_SYNC.garage,AH_SYNC.actor,CURRENT_PROFILE?.rolle,ahStorage.live,mode()].join(':');
const live=token=>can()&&scope===key()&&token===serial&&mounted===root()&&mounted?.isConnected!==false;
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const labels={'customer.city':'Ort','customer.postcode':'PLZ','customer.language':'Kundensprache','customer.channel':'Kontaktkanal','customer.lastContact':'Letzter bestätigter Kontakt','customer.lastVisit':'Letzter Besuch','customer.revenueCHF':'Kundenumsatz CHF','customer.visits':'Kundenaktivität / Besuche','customer.bookedWork':'Künftiger Werkstatttermin','vehicle.brand':'Marke','vehicle.model':'Modell','vehicle.purchasedOn':'Kaufdatum','vehicle.soldOn':'Verkaufsdatum','vehicle.warrantyUntil':'Garantieablauf','vehicle.serviceDue':'Servicefälligkeit','vehicle.mfkDue':'MFK-Fälligkeit','vehicle.ageYears':'Fahrzeugalter in Jahren','vehicle.km':'Kilometerstand','vehicle.openBenefits':'Offene Gratisleistungen','vehicle.soldByUs':'Von uns verkauft','vehicle.topicContacted':'Passender bestätigter Kontakt erfasst','vehicle.lastTopicContact':'Letzter bestätigter Kontakt zum Anlass','vehicle.bookedWork':'Fahrzeug: Arbeit gebucht','vehicle.bookedService':'Service gebucht','vehicle.bookedMfk':'MFK gebucht','vehicle.bookedWheels':'Radwechsel gebucht','set.season':'Saison des Radsatzes','set.condition':'Reifenzustand','set.stored':'Satz eingelagert','set.replacementNeed':'Dokumentierter Ersatzbedarf'};
const ops={eq:'Ist gleich',ne:'Ist nicht gleich',in:'Einer dieser Werte',contains:'Enthält',gte:'Ab / mindestens',lte:'Bis / höchstens',between:'Zwischen',within_days:'Fällig innerhalb Tagen',older_months:'Vor mindestens Monaten',is_unknown:'Ist unbekannt'};
const buckets={all:'Alle Bedingungen',any:'Mindestens eine Bedingung',exclude:'Ausschliessen'};
const topics={campaign:'Allgemeine Kampagne',warranty_expiry:'Garantieablauf',reactivation:'Wiederkontakt nach Pause',service:'Service',mfk:'MFK',wheels:'Saisonwechsel'};
const allowedTokens=['Anrede','Vorname','Name','Fahrzeuge','Fahrzeug','Kontrollschild','Garage'];
let channel='wa',templates={};
function defaults(purpose='marketing',topic='campaign'){
 const work={service:['Service','service','servizio'],mfk:['MFK','contrôle technique','collaudo'],wheels:['Radwechsel','changement de roues','cambio delle ruote']}[topic]||['Werkstatttermin','rendez-vous','appuntamento'];
 return {de:{text:'{Anrede}\n\n'+(purpose==='appointment_invite'?'Bitte vereinbaren Sie einen Termin für '+work[0]+' an {Fahrzeuge}.':'Gerne beraten wir Sie zu {Fahrzeuge}. Bei Interesse melden Sie sich bei uns.')+'\n\n{Garage}',subject:'Information zu {Fahrzeuge}'},fr:{text:'{Anrede}\n\n'+(purpose==='appointment_invite'?'Veuillez convenir d’un rendez-vous pour le '+work[1]+' de {Fahrzeuge}.':'Nous vous conseillons volontiers pour {Fahrzeuge}. Contactez-nous en cas d’intérêt.')+'\n\n{Garage}',subject:'Information concernant {Fahrzeuge}'},it:{text:'{Anrede}\n\n'+(purpose==='appointment_invite'?'La invitiamo a fissare un appuntamento per '+work[2]+' di {Fahrzeuge}.':'Siamo a disposizione per una consulenza su {Fahrzeuge}. Ci contatti se interessato.')+'\n\n{Garage}',subject:'Informazioni su {Fahrzeuge}'}};
}
function blank(){return {id:null,rev:0,data:{version:1,name:'',purpose:'marketing',topic:'campaign',rules:{all:[],any:[],exclude:[]},sort:{field:'customer.name',dir:'asc'},archived:false}};}
function record(g){const raw=g?.data||g?.definition||g,data=Object.fromEntries(['version','name','purpose','topic','rules','sort','archived'].filter(k=>Object.hasOwn(raw||{},k)).map(k=>[k,raw[k]]));if(!uuid(g?.id)||!Number.isSafeInteger(g.rev)||g.rev<1||data?.version!==1||!data.rules||!data.sort)throw Error('AH_CAMPAIGN_SHAPE');return {id:g.id,rev:g.rev,data:copy(data)};}
function error(e){const text=e?.message||'';if(/CONFLICT|STALE|BASIS|CHANGED/.test(text))return 'Gemeinsamer Stand geändert. Eigene Regeln und Texte bleiben erhalten; Treffer und Auswahl erneut prüfen.';if(/ADMIN|SESSION|42501/.test(text))return 'Sitzung oder Berechtigung geändert. Keine Kontaktvorbereitung möglich.';if(/ARGUMENT|RULE|TEMPLATE|TARGET/.test(text))return 'Filter, Auswahl, Sprache, Adresse und offene Platzhalter prüfen.';if(/PGRST202|42883/.test(e?.code))return 'Die lokale Kampagnenmigration ist noch nicht eingerichtet.';return 'Zielgruppen nicht verfügbar. Verbindung prüfen; eigene Angaben bleiben erhalten.';}
async function rpc(action,{id=null,rev=null,data={},mutation=false}={}){const token=serial;if(!live(token))throw Error('AH_SESSION_CHANGED');const args={p_action:action,p_id:id,p_rev:rev,p_data:data};if(mutation){const k=stable(args);if(pendingRequest?.key!==k)pendingRequest={key:k,id:ahSyncUuid()};args.p_request=pendingRequest.id;}const r=await ahSyncRpc('ah_campaign_manage',args);if(!live(token)||String(r?.garage)!==String(AH_SYNC.garage)||r?.actor!==AH_SYNC.actor||r?.mode!==mode())throw Error('AH_SESSION_CHANGED');return r;}
function reset(){serial++;scope='';busy=false;loaded=false;groups=[];fields=[];draft=null;dirty=false;textDirty=false;evaluation=null;selected.clear();personal.clear();templates={};proposals=[];pendingRequest=null;guard=null;conflict=false;mounted=null;renderedGroup=null;if(root())root().replaceChildren();}
function invalidate(text='Regeln geändert. Treffer neu berechnen.'){dirty=true;evaluation=null;selected.clear();proposals=[];message=text;if($('acu-results'))$('acu-results').hidden=true;if($('acu-stats'))$('acu-stats').textContent='Treffer neu berechnen.';if($('acu-run'))$('acu-run').textContent='Speichern und Treffer anzeigen';if($('acu-status'))$('acu-status').textContent=message;}
const examples=[
 {name:'Eingelagerte Winterräder · Wechsel offen',purpose:'appointment_invite',topic:'wheels',rules:{all:[{field:'set.season',op:'eq',value:'winter'},{field:'set.stored',op:'eq',value:true},{field:'vehicle.bookedWheels',op:'eq',value:false}],any:[],exclude:[]}},
 {name:'Von uns verkauft · Garantie in 60 Tagen · kein entsprechender Kontakt',purpose:'marketing',topic:'warranty_expiry',rules:{all:[{field:'vehicle.soldByUs',op:'eq',value:true},{field:'vehicle.warrantyUntil',op:'within_days',value:60},{field:'vehicle.topicContacted',op:'eq',value:false}],any:[],exclude:[]}},
 {name:'Seit zwölf Monaten kein Besuch · kein künftiger Termin',purpose:'marketing',topic:'reactivation',rules:{all:[{field:'customer.lastVisit',op:'older_months',value:12},{field:'customer.bookedWork',op:'eq',value:false}],any:[],exclude:[]}}
];
const meta=field=>fields.find(f=>f.field===field);
const option=(v,label,current)=>`<option value="${esc(v)}" ${v===current?'selected':''}>${esc(label)}</option>`;
function ruleValue(c,i){
 const f=meta(c.field);if(!f||c.op==='is_unknown')return '<span class="acu-meta">Fehlender Wert wird ausdrücklich gesucht.</span>';
 const attr=`data-acu-value="${i}" data-acu-generation="${renderGeneration}"`,number=f.type==='number'||['within_days','older_months'].includes(c.op),type=number?'number':f.type==='date'?'date':'text';
 if(f.type==='boolean')return `<select ${attr}>${option('true','Ja',String(c.value))}${option('false','Nein',String(c.value))}</select>`;
 if(c.op==='between')return `<span class="acu-range"><input ${attr} data-acu-part="0" type="${type}" step="any" aria-label="Untergrenze" value="${esc(c.value?.[0]??'')}"><input ${attr} data-acu-part="1" type="${type}" step="any" aria-label="Obergrenze" value="${esc(c.value?.[1]??'')}"></span>`;
 const enums={'customer.language':[['de','Deutsch'],['fr','Français'],['it','Italiano']],'customer.channel':[['wa','WhatsApp'],['mail','E-Mail']],'set.season':[['winter','Winter'],['sommer','Sommer'],['allwetter','Ganzjahr']]};
 if(enums[c.field]&&['eq','ne'].includes(c.op))return `<select ${attr}>${option('','Bitte wählen',c.value)}${enums[c.field].map(([v,t])=>option(v,t,c.value)).join('')}</select>`;
 return `<input ${attr} type="${c.op==='in'?'text':type}" step="any" value="${esc(Array.isArray(c.value)?c.value.join(', '):c.value??'')}" ${number?'min="0" inputmode="decimal"':''} placeholder="${c.op==='in'?'Werte mit Komma trennen':'Wert festlegen'}">`;
}
function conditions(){let i=0;return Object.entries(buckets).flatMap(([bucket,label])=>(draft.data.rules[bucket]||[]).map(c=>{
 const index=i++,f=meta(c.field);return `<div class="acu-condition" data-acu-condition="${index}"><label>Verknüpfung<select data-acu-bucket="${index}" data-acu-generation="${renderGeneration}">${Object.entries(buckets).map(([v,t])=>option(v,t,bucket)).join('')}</select></label><label>Bedingung<strong>${esc(labels[c.field]||c.field)}</strong></label><label>Vergleich<select data-acu-op="${index}" data-acu-generation="${renderGeneration}">${(f?.ops||[]).map(v=>option(v,ops[v]||v,c.op)).join('')}</select></label><label>Wert${ruleValue(c,index)}</label><button type="button" data-acu-remove="${index}">Entfernen</button></div>`;
})).join('');}
function flatRules(){return Object.keys(buckets).flatMap(bucket=>(draft.data.rules[bucket]||[]).map((condition,index)=>({bucket,index,condition})));}

function tokenValues(row){
 const values=Object.fromEntries(allowedTokens.filter(k=>typeof row.tokens?.[k]==='string').map(k=>[k,row.tokens[k]]));
 const cars=(row.vehicles||[]).map(v=>[v.brand,v.model,v.plate].filter(Boolean).join(' ')).filter(Boolean);
 if(typeof row.name==='string'&&!values.Name)values.Name=row.name;
 if(!values.Fahrzeuge&&cars.length)values.Fahrzeuge=cars.join(', ');
 if(!values.Fahrzeug&&cars.length===1)values.Fahrzeug=cars[0];
 if(!values.Kontrollschild)values.Kontrollschild=(row.vehicles||[]).map(v=>v.plate).filter(Boolean).join(', ');
 return values;
}
function renderText(text,row){const tokens=tokenValues(row),missing=[];const output=String(text||'').replace(/\{([^{}]+)\}/g,(m,k)=>{if(!allowedTokens.includes(k)||!tokens[k]){missing.push(k);return m;}return tokens[k];});return {text:output,missing};}
function preview(row){
 const id=String(row.customer),own=personal.get(id),language=row.language,t=templates[language];
 if(!t)return {language,text:own?.text||'',subject:own?.subject||'',problem:'Kundensprache fehlt oder ist nicht unterstützt.'};
 const text=own?.text??renderText(t.text,row).text,subject=own?.subject??renderText(t.subject,row).text,unresolved=/[{}]/.test(text+(channel==='mail'?subject:''));
 return {language,text,subject,problem:own&&((own.language&&own.language!==row.language)||(own.basis&&own.basis!==stable(row.reviewBasis)))?'Grundlage oder Kundensprache geändert. Persönlichen Text neu prüfen.':!row.destination?'Adresse fehlt.':!tokenValues(row).Anrede?'Anrede fehlt.':unresolved?'Unaufgelöste Platzhalter prüfen.':channel==='mail'&&!subject.trim()?'E-Mail-Betreff fehlt.':!text.trim()?'Nachrichtentext fehlt.':''};
}
function rowHTML(row){const p=preview(row),id=String(row.customer),safe=row.eligible===true,vehicles=(row.vehicles||[]).map(v=>[v.brand,v.model,v.plate].filter(Boolean).join(' ')).join(' · ');
 return `<article class="acu-person" data-acu-person="${esc(id)}"><label class="acu-check"><input type="checkbox" data-acu-select="${esc(id)}" ${safe?'':'disabled'} ${selected.has(id)?'checked':''}><span><strong>${esc(row.name||'Anrede / Name prüfen')}</strong><span class="acu-meta">${esc(vehicles||(row.vehicleIds?.length?'Fahrzeugzuordnung prüfen':'Kein Fahrzeug ausgewählt'))}</span></span></label><p class="acu-meta">${esc(row.destination||'Adresse fehlt')} · ${esc(row.reason||'Kontakt wird vor Übergabe erneut geprüft.')}</p><p data-acu-problem="${esc(id)}" role="status" ${p.problem?'':'hidden'}>${esc(p.problem)}</p><details data-acu-preview="${esc(id)}"><summary>Persönliche Nachricht prüfen</summary><label>Sprache<select data-acu-language="${esc(id)}" disabled>${option('','Bitte klären',p.language)}${[['de','Deutsch'],['fr','Français'],['it','Italiano']].map(([v,t])=>option(v,t,p.language)).join('')}</select></label><button type="button" data-acu-profile="${esc(id)}">Sprache und Kontaktdaten im Profil prüfen</button><button type="button" data-acu-reset-person="${esc(id)}" ${proposals.length?'disabled':''}>Vorlage für diese Person übernehmen</button>${channel==='mail'?`<label>Betreff<input data-acu-subject="${esc(id)}" ${proposals.length?'readonly':''} maxlength="140" value="${esc(p.subject)}"></label>`:''}<label>Nachricht<textarea data-acu-text="${esc(id)}" ${proposals.length?'readonly':''} maxlength="1800">${esc(p.text)}</textarea></label></details></article>`;
}

function counts(){const s=evaluation?.stats;return s?`${s.persons} Personen · ${s.vehicles} Fahrzeuge · ${s.eligibleContacts} erlaubte Kontakte · ${s.excludedContacts} ausgeschlossene Kontakte`:'Treffer noch nicht berechnet.';}
function templateHTML(){return ['de','fr','it'].map(lang=>`<details><summary>${{de:'Deutsch',fr:'Français',it:'Italiano'}[lang]}</summary>${channel==='mail'?`<label>Betreff<input data-acu-template-subject="${lang}" ${proposals.length?'readonly':''} maxlength="140" value="${esc(templates[lang]?.subject||'')}"></label>`:''}<label>Vorlage<textarea data-acu-template="${lang}" ${proposals.length?'readonly':''} maxlength="1800">${esc(templates[lang]?.text||'')}</textarea></label></details>`).join('');}
function render(){
 const n=root();if(!n||!can()||scope!==key()||!draft)return;
 renderGeneration++;
 const focused=n.contains(document.activeElement)?document.activeElement:null,focusId=focused?.id;
 const layoutGroup=draft.id||'new',opened=renderedGroup===layoutGroup?new Set([...n.querySelectorAll('details[open]')].map(d=>d.id||d.dataset.acuPreview).filter(Boolean)):new Set();renderedGroup=layoutGroup;
 const fieldsHTML=fields.filter(f=>labels[f.field]).map(f=>option(f.field,labels[f.field],'')).join('');
 const selectedGroup=groups.find(g=>g.id===draft.id),remote=selectedGroup&&selectedGroup.rev!==draft.rev?selectedGroup:null;
 n.innerHTML=`<div class="acu-actions"><h1>Kundenkampagnen</h1><button type="button" id="acu-reload">Zielgruppen neu laden</button></div><p class="acu-meta">Gespeicherte Regeln werden mit dem aktuellen Bestand geprüft. Eine Zielgruppe ist keine Versandfreigabe.</p><p id="acu-status" role="status" aria-live="polite">${esc(message)}</p>
 <div id="acu-guard" ${guard?'':'hidden'}><p>Eigene Regeln oder Nachrichtentexte sind noch offen. Der Entwurf bleibt erhalten.</p><div class="acu-actions"><button type="button" id="acu-guard-keep">Weiter bearbeiten</button><button type="button" id="acu-guard-discard">Änderungen verwerfen und wechseln</button></div></div>
 <div id="acu-conflict" ${conflict?'':'hidden'}><p>Gespeicherte und eigene Regeln zuerst vergleichen.</p>${remote?`<details open><summary>Neuere gespeicherte Fassung: ${esc(remote.data.name)}</summary><pre>${esc(JSON.stringify(remote.data.rules,null,2))}</pre></details><label class="acu-check"><input type="checkbox" id="acu-bases-reviewed">Neueren Stand und eigene Regeln verglichen</label><button type="button" id="acu-rebase" disabled>Eigene Regeln mit neuer Grundlage speichern</button>`:'<button type="button" id="acu-load-latest">Gemeinsamen Stand laden</button>'}</div>
 <div class="acu-grid"><label for="acu-group">Gespeicherte Zielgruppe<select id="acu-group">${option('','Neue Zielgruppe',draft.id||'')}${groups.map(g=>option(g.id,g.data.name,draft.id)).join('')}</select></label><div class="acu-actions"><button type="button" id="acu-new">Neue Zielgruppe</button></div></div>
 <p class="acu-stats" id="acu-stats" aria-live="polite">${esc(counts())}</p>
 <details id="acu-definition" ${draft.rev===0?'open':''}><summary>Name, Zweck und Sortierung</summary><label for="acu-name">Name der Zielgruppe<input id="acu-name" maxlength="80" value="${esc(draft.data.name)}"></label><div class="acu-grid"><label for="acu-purpose">Zweck<select id="acu-purpose">${option('marketing','Marketing',draft.data.purpose)}${option('appointment_invite','Betriebliche Termineinladung',draft.data.purpose)}</select></label><label for="acu-topic">Anlass<select id="acu-topic">${Object.entries(topics).filter(([k])=>draft.data.purpose==='appointment_invite'?['service','mfk','wheels'].includes(k):['campaign','warranty_expiry','reactivation'].includes(k)).map(([v,t])=>option(v,t,draft.data.topic)).join('')}</select></label></div><div class="acu-grid"><label for="acu-sort">Sortieren nach<select id="acu-sort">${option('customer.name','Name',draft.data.sort.field)}${fields.filter(f=>labels[f.field]).map(f=>option(f.field,labels[f.field],draft.data.sort.field)).join('')}</select></label><label for="acu-direction">Reihenfolge<select id="acu-direction">${option('asc','Aufsteigend',draft.data.sort.dir)}${option('desc','Absteigend',draft.data.sort.dir)}</select></label></div></details>
 <details id="acu-filter-details" ${draft.rev===0?'open':''}><summary>Gewählte Bedingungen (${flatRules().length})</summary><section id="acu-rules">${conditions()||'<p>Keine zusätzlichen Bedingungen gewählt.</p>'}</section></details><div class="acu-actions"><button type="button" id="acu-filter-toggle" aria-expanded="false" aria-controls="acu-picker">Filter hinzufügen</button></div><div class="acu-panel" id="acu-picker" hidden><label for="acu-add-field">Bedingung<select id="acu-add-field">${fieldsHTML}</select></label><button type="button" id="acu-add">Bedingung übernehmen</button></div>
 <p class="acu-meta">Alle Bedingungen UND mindestens eine der ODER-Bedingungen, sofern gewählt. Ausschlüsse gelten zusätzlich. Fahrzeugbedingungen müssen am selben Fahrzeug passen. Fehlende Werte werden nicht als «Nein» gewertet.</p>
 <div class="acu-grid"><label for="acu-channel">Kontaktkanal<select id="acu-channel">${option('wa','WhatsApp · manueller Entwurf',channel)}${option('mail','E-Mail · manueller Entwurf',channel)}</select></label><div class="acu-actions"><button type="button" id="acu-run" class="acu-primary">${dirty||!draft.id?'Speichern und Treffer anzeigen':'Treffer neu berechnen'}</button></div></div>
 <details id="acu-examples"><summary>Regelbeispiele für lokale Beispieldaten</summary><p>Übernimmt nur einen bearbeitbaren Entwurf. Es wird keine Gruppe automatisch gespeichert oder freigegeben.</p><label for="acu-example">Beispiel<select id="acu-example">${examples.map((e,i)=>option(String(i),e.name,'')).join('')}</select></label><button type="button" id="acu-use-example">Regelbeispiel verwenden</button></details>
 <section id="acu-results">${evaluation?`<p class="acu-meta">${esc(evaluation.stats.unknownFacts)} unbekannte Angaben · Zuordnungen und Kontaktgründe prüfen.</p><details id="acu-compose"><summary>Texte und erlaubte Personalisierung</summary><p>Erlaubt: ${allowedTokens.map(t=>'{'+t+'}').join(', ')}. Interne Notizen und Kalkulation gehören nicht in Nachrichtentexte.</p>${templateHTML()}</details><section id="acu-people">${evaluation.rows.map(rowHTML).join('')||'<p>Keine passenden Kontakte.</p>'}</section><details id="acu-excluded"><summary>Ausgeschlossene Kontakte (${esc(evaluation.stats.excludedContacts)})</summary>${(evaluation.excluded||[]).map(r=>'<p>'+esc(r.name||'Kontakt')+' · '+esc(r.reason||'Zuordnung prüfen')+'</p>').join('')||'<p>Keine weiteren Ausschlüsse.</p>'}</details><div class="acu-actions"><button type="button" id="acu-prepare" class="acu-primary">Vorschläge zur Kontaktprüfung</button><span id="acu-selection"></span></div><p id="acu-target-help" role="status"></p>`:''}
 </section>${proposals.length?'<button type="button" id="acu-contact">Gespeicherte Vorschläge prüfen</button>':''}`;
 for(const d of n.querySelectorAll('details'))if(opened.has(d.id||d.dataset.acuPreview))d.open=true;
 bind();updateSelection();
 $('acu-run').disabled=busy||conflict;
 if(busy){for(const control of n.querySelectorAll('button,input,select,textarea'))control.disabled=true;}
 if(focusId)$(focusId)?.focus({preventScroll:true});
}

function refreshPreviews(){
 const n=root();if(!n||!evaluation)return;
 for(const row of evaluation.rows){const id=String(row.customer),p=preview(row),issue=n.querySelector('[data-acu-problem="'+id+'"]');
  if(issue){issue.textContent=p.problem;issue.hidden=!p.problem;}
  if(!personal.has(id)){const text=n.querySelector('[data-acu-text="'+id+'"]'),subject=n.querySelector('[data-acu-subject="'+id+'"]');if(text)text.value=p.text;if(subject)subject.value=p.subject;}
 }
}
function updateSelection(){
 const button=$('acu-prepare');if(!button)return;
 const rows=evaluation?.rows||[],chosen=rows.filter(r=>selected.has(String(r.customer))),problem=chosen.map(preview).find(p=>p.problem)?.problem;
 button.disabled=busy||dirty||!chosen.length||chosen.length>35||!!problem||proposals.length>0;
 $('acu-selection').textContent=chosen.length+' Personen ausgewählt';
 $('acu-target-help').textContent=chosen.length>35?'Höchstens 35 Personen je geprüfter Auswahl.':problem||'Auswahl und persönliche Texte werden vor der Kontaktprüfung erneut mit den aktuellen Daten verglichen.';
}
function transition(fn){if(dirty||textDirty||!proposals.length&&(personal.size||selected.size)){guard=fn;render();}else void fn();}
function choose(g){draft=g?copy(g):blank();dirty=false;textDirty=false;conflict=false;evaluation=null;selected.clear();personal.clear();proposals=[];templates=defaults(draft.data.purpose,draft.data.topic);message='';render();if(draft.id)void run();}
function valueChanged(index,node){
 const entry=flatRules()[index];if(!entry)return;
 const c=entry.condition,f=meta(c.field);let value=node.value;
 if(f.type==='boolean')value=value==='true';
 else if(c.op==='in')value=value.split(',').map(v=>v.trim()).filter(Boolean);
 else if(f.type==='number'||['within_days','older_months'].includes(c.op))value=value.trim()===''?null:Number(value.replace(',','.'));
 if(c.op==='between'){const next=Array.isArray(c.value)?[...c.value]:['',''];next[Number(node.dataset.acuPart)]=value;c.value=next;}else c.value=value;
 invalidate();
}
function bind(){const n=root(),generation=renderGeneration;
 const current=x=>generation===renderGeneration&&x.isConnected!==false&&(x.dataset.acuGeneration===undefined||Number(x.dataset.acuGeneration)===renderGeneration);
 $('acu-guard-keep').onclick=()=>{guard=null;render();};$('acu-guard-discard').onclick=()=>{const next=guard;guard=null;dirty=false;textDirty=false;personal.clear();selected.clear();if(next)void next();};
 if($('acu-bases-reviewed'))$('acu-bases-reviewed').onchange=e=>{$('acu-rebase').disabled=!e.target.checked;};
 if($('acu-rebase'))$('acu-rebase').onclick=()=>{const latest=groups.find(g=>g.id===draft.id);if(!latest||!$('acu-bases-reviewed').checked)return;draft.rev=latest.rev;conflict=false;dirty=true;pendingRequest=null;message='Beide Fassungen geprüft. Eigene Regeln bewusst speichern.';render();};
 if($('acu-load-latest'))$('acu-load-latest').onclick=()=>void loadList(true);
 $('acu-reload').onclick=()=>void loadList(true);
 $('acu-new').onclick=()=>transition(()=>choose(null));
 $('acu-group').onchange=e=>{const id=e.target.value;transition(()=>choose(groups.find(g=>g.id===id)||null));};
 $('acu-use-example').onclick=()=>{const example=examples[Number($('acu-example').value)];if(example)transition(()=>{draft=blank();Object.assign(draft.data,copy(example));dirty=true;textDirty=false;conflict=false;evaluation=null;personal.clear();selected.clear();proposals=[];templates=defaults(draft.data.purpose,draft.data.topic);message='Regelbeispiel als eigener Entwurf. Noch nicht gespeichert.';render();});};
 $('acu-filter-toggle').onclick=()=>{const picker=$('acu-picker');picker.hidden=!picker.hidden;$('acu-filter-toggle').setAttribute('aria-expanded',String(!picker.hidden));if(!picker.hidden)$('acu-add-field').focus();};
 $('acu-add').onclick=()=>{const field=$('acu-add-field').value,f=meta(field);if(!f)return;if(flatRules().length>=40){message='Höchstens 40 Bedingungen.';render();return;}draft.data.rules.all.push({field,op:'eq',value:f.type==='boolean'?true:f.type==='number'?null:''});invalidate();render();$('acu-filter-details').open=true;};
 $('acu-run').onclick=()=>void run();if($('acu-prepare'))$('acu-prepare').onclick=()=>void prepare();if($('acu-contact'))$('acu-contact').onclick=()=>void contactReview();
 n.oninput=e=>{const x=e.target;if(!current(x))return;if(x.id==='acu-name'){draft.data.name=x.value;invalidate();}
  else if(x.dataset.acuValue!==undefined)valueChanged(Number(x.dataset.acuValue),x);
  else if(x.dataset.acuTemplate!==undefined){textDirty=true;templates[x.dataset.acuTemplate].text=x.value;proposals=[];message='Vorlage geändert. Persönliche Vorschauen prüfen.';refreshPreviews();updateSelection();}
  else if(x.dataset.acuTemplateSubject!==undefined){textDirty=true;templates[x.dataset.acuTemplateSubject].subject=x.value;proposals=[];refreshPreviews();updateSelection();}
  else if(x.dataset.acuText!==undefined||x.dataset.acuSubject!==undefined){const id=x.dataset.acuText??x.dataset.acuSubject,r=evaluation?.rows.find(r=>String(r.customer)===id);if(!r)return;const p=preview(r);textDirty=true;personal.set(id,{basis:stable(r.reviewBasis),language:r.language,text:x.dataset.acuText!==undefined?x.value:p.text,subject:x.dataset.acuSubject!==undefined?x.value:p.subject});proposals=[];refreshPreviews();updateSelection();}
 };
 n.onchange=e=>{const x=e.target;if(!current(x))return;if(x=== $('acu-group')||x=== $('acu-bases-reviewed'))return;
  if(x.dataset.acuBucket!==undefined){const entry=flatRules()[Number(x.dataset.acuBucket)];if(entry&&buckets[x.value]){draft.data.rules[entry.bucket].splice(entry.index,1);draft.data.rules[x.value].push(entry.condition);invalidate();render();}}
  else if(x.dataset.acuOp!==undefined){const c=flatRules()[Number(x.dataset.acuOp)]?.condition;if(c){c.op=x.value;if(c.op==='is_unknown')delete c.value;else c.value=c.op==='between'?['','']:c.op==='in'?[]:meta(c.field).type==='boolean'?true:['within_days','older_months'].includes(c.op)?30:'';invalidate();render();}}
  else if(x.dataset.acuValue!==undefined)valueChanged(Number(x.dataset.acuValue),x);
  else if(x.dataset.acuSelect!==undefined){if(x.checked)selected.add(x.dataset.acuSelect);else selected.delete(x.dataset.acuSelect);updateSelection();}
  else if(x.id==='acu-channel'){channel=x.value;evaluation=null;selected.clear();proposals=[];message='Kontaktkanal geändert. Treffer neu berechnen.';render();}
  else if(['acu-purpose','acu-topic','acu-sort','acu-direction'].includes(x.id)){if(x.id==='acu-purpose'){draft.data.purpose=x.value;draft.data.topic=x.value==='appointment_invite'?'service':'campaign';if(!textDirty)templates=defaults(draft.data.purpose,draft.data.topic);}else if(x.id==='acu-topic'){draft.data.topic=x.value;if(!textDirty)templates=defaults(draft.data.purpose,draft.data.topic);}else draft.data.sort[x.id==='acu-sort'?'field':'dir']=x.value;invalidate();render();}

 };
 n.onclick=e=>{const x=e.target.closest('[data-acu-remove],[data-acu-profile],[data-acu-reset-person]');if(!x||busy)return;if(x.dataset.acuResetPerson!==undefined){if(proposals.length)return;personal.delete(x.dataset.acuResetPerson);render();}else if(x.dataset.acuRemove!==undefined){const entry=flatRules()[Number(x.dataset.acuRemove)];if(entry){draft.data.rules[entry.bucket].splice(entry.index,1);invalidate();render();}}else{const r=evaluation?.rows.find(r=>String(r.customer)===x.dataset.acuProfile);if(r){const legacy=$('vs-legacy');if(legacy)legacy.open=true;ahSales.focusProfile('a:'+r.customer,'v:'+(r.vehicleIds?.[0]||0));}}};
}

function validDate(v){const time=Date.parse(v+'T12:00Z');return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===v;}
function validateRules(){
 if(!draft.data.name.trim()||draft.data.name.length>80)throw Error('Name der Zielgruppe mit höchstens 80 Zeichen eingeben.');
 for(const {condition:c} of flatRules()){
  const f=meta(c.field);if(!f||!f.ops.includes(c.op))throw Error('Bedingung und Vergleich prüfen.');
  if(c.op==='is_unknown')continue;
  const values=Array.isArray(c.value)?c.value:[c.value];
  if(c.op==='between'&&values.length!==2||c.op==='in'&&(!values.length||values.length>30))throw Error('Beide Grenzen beziehungsweise mindestens einen Wert erfassen.');
  const numeric=f.type==='number'||['within_days','older_months'].includes(c.op);
  if(values.some(v=>v==null||v===''||numeric&&(!Number.isFinite(v)||Math.abs(v)>1e11)||f.type==='date'&&!numeric&&!validDate(v)||f.type==='boolean'&&typeof v!=='boolean'))throw Error('Offene oder ungültige Filterwerte korrigieren; für fehlende Daten «Ist unbekannt» wählen.');
  if(['within_days','older_months'].includes(c.op)&&(!Number.isSafeInteger(c.value)||c.value<(c.op==='older_months'?1:0)||c.value>(c.op==='older_months'?1200:3650)))throw Error('Ganze gültige Tage oder Monate eingeben.');
  if(c.op==='between'&&values[0]>values[1])throw Error('Untergrenze darf nicht nach der Obergrenze liegen.');
 }
}
async function fetchList(){const r=await rpc('list');if(!Array.isArray(r.groups)||!Array.isArray(r.fields))throw Error('AH_CAMPAIGN_SHAPE');const next=r.groups.filter(g=>(g.data||g).archived!==true).map(record);fields=r.fields.filter(f=>labels[f.field]&&['text','number','date','boolean'].includes(f.type)&&Array.isArray(f.ops));groups=next;loaded=true;}
function evaluated(r){
 if(!Array.isArray(r.rows)||!Array.isArray(r.excluded)||!r.stats||!r.group)throw Error('AH_CAMPAIGN_SHAPE');
 const g=record(r.group);if(g.id!==draft.id||g.rev!==draft.rev)throw Error('AH_CAMPAIGN_SELECTION_CHANGED');
 const people=new Set();for(const row of r.rows){if(!Number.isSafeInteger(row.customer)||row.customer<1||people.has(row.customer)||!Array.isArray(row.vehicleIds)||!Array.isArray(row.cases)||!Array.isArray(row.vehicles)||!row.reviewBasis)throw Error('AH_CAMPAIGN_SHAPE');people.add(row.customer);}
 return {group:g,stats:r.stats,rows:r.rows,excluded:r.excluded};
}
async function loadList(keep=true){if(busy||!can())return;busy=true;render();try{await fetchList();if(!draft||!keep)draft=copy(groups[0]||blank());message=conflict?'Neueren Stand geladen. Eigene Regeln bleiben im Entwurf.':'Gespeicherte Zielgruppen geladen.';}catch(e){message=error(e);}finally{if(can()&&scope===key()){busy=false;render();}}}
async function run(){
 if(busy||!can()||scope!==key()||conflict)return;
 try{validateRules();}catch(e){message=e.message;render();return;}
 const token=serial;busy=true;message='Aktuelle Treffer prüfen …';render();
 try{
  if(dirty||!draft.id||draft.rev===0){
   if(!draft.id)draft.id=ahSyncUuid();
   const r=await rpc('save',{id:draft.id,rev:draft.rev,data:copy(draft.data),mutation:true}),saved=record(r.group);
   if(saved.id!==draft.id)throw Error('AH_CAMPAIGN_SHAPE');
   draft=saved;groups=[...groups.filter(g=>g.id!==saved.id),copy(saved)].sort((a,b)=>a.data.name.localeCompare(b.data.name,'de-CH'));dirty=false;
  }
  evaluation=evaluated(await rpc('evaluate',{id:draft.id,rev:draft.rev,data:{channel}}));selected.clear();proposals=[];
  message='Aktuelle Treffer berechnet. Personen bewusst auswählen und persönliche Texte prüfen.';
 }catch(e){if(live(token)){message=error(e);if(/CONFLICT|CHANGED/.test(e?.message||'')){conflict=true;try{await fetchList();}catch{}}}}
 finally{if(live(token)){busy=false;render();}}
}
async function contactReview(){
 if(!can()||!proposals.length)return;
 const token=serial,opened=await ahContact.open({ids:[...proposals],title:'Kampagnenvorschläge prüfen'});
 if(!live(token))return;
 message=opened?'Ungeprüfte Vorschläge in der Kontaktprüfung geöffnet. Dort Auswahl und Text vor Freigabe prüfen.':'Vorschläge gespeichert. Kontaktprüfung noch nicht geöffnet; zuerst den dort offenen Entwurf abschliessen.';
 if($('acu-status'))$('acu-status').textContent=message;
}
async function prepare(){
 if(busy||dirty||!evaluation||proposals.length||!can())return;
 const chosen=evaluation.rows.filter(r=>selected.has(String(r.customer)));
 if(!chosen.length||chosen.length>35||chosen.some(r=>r.eligible!==true||preview(r).problem)){message='Konkrete Auswahl, Sprache, Anrede, Adresse und Text zuerst prüfen.';render();return;}
 const targets=chosen.map(r=>{const p=preview(r);return {customer:r.customer,vehicleIds:copy(r.vehicleIds),cases:copy(r.cases),reviewBasis:copy(r.reviewBasis),text:p.text,subject:channel==='mail'?p.subject:'',language:p.language};});
 const token=serial;busy=true;message='Auswahl unmittelbar vor der Kontaktvorbereitung neu prüfen …';render();
 try{
  const fresh=evaluated(await rpc('evaluate',{id:draft.id,rev:draft.rev,data:{channel}}));
  for(const old of chosen){const row=fresh.rows.find(r=>r.customer===old.customer);if(!row||!row.eligible||stable([row.reviewBasis,row.vehicleIds,row.cases,row.destination,row.language])!==stable([old.reviewBasis,old.vehicleIds,old.cases,old.destination,old.language])){evaluation=fresh;selected.clear();throw Error('AH_CAMPAIGN_SELECTION_CHANGED');}}
  const result=await rpc('draft',{id:draft.id,rev:draft.rev,data:{channel,targets},mutation:true});
  const ids=(result.proposals||[]).map(p=>p.id).filter(uuid);if(!ids.length)throw Error('AH_CAMPAIGN_SHAPE');
  proposals=[...new Set(ids)];evaluation=fresh;textDirty=false;message='Vorschläge gespeichert. Noch keine Freigabe und keine externe Übergabe.';await contactReview();
 }catch(e){if(live(token))message=error(e);}
 finally{if(live(token)){busy=false;render();}}
}
async function mount(){
 const n=root();if(!n)return;
 if(!can()){reset();return;}if(scope!==key()){reset();scope=key();}
 if(mounted===n&&loaded)return;
 if(mounted&&mounted!==n){serial++;busy=false;loaded=false;evaluation=null;selected.clear();groups=[];fields=[];}
 mounted=n;if(!draft)draft=blank();if(!templates.de)templates=defaults(draft.data.purpose,draft.data.topic);
 const token=serial;busy=true;render();
 try{await fetchList();if(!dirty&&!personal.size){const current=groups.find(g=>g.id===draft.id);draft=copy(current||groups[0]||blank());templates=defaults(draft.data.purpose,draft.data.topic);}message='';}
 catch(e){if(live(token))message=error(e);}
 finally{if(live(token)){busy=false;render();}}
 if(live(token)&&draft.id&&!dirty&&draft.rev>0)await run();
}
async function open(){if(!can())return;if(!$('page-verkauf')?.classList.contains('active'))showPage('verkauf');else await mount();}
setInterval(()=>{if(scope&&(!can()||scope!==key()))reset();else if(mounted&&mounted.isConnected===false){serial++;busy=false;mounted=null;loaded=false;evaluation=null;selected.clear();groups=[];fields=[];}},250);
window.addEventListener('beforeunload',e=>{if(can()&&(dirty||textDirty||personal.size&&!proposals.length)){e.preventDefault();e.returnValue='';}});
window.addEventListener('pagehide',reset);

return Object.freeze({mount,open,reset});
})();
