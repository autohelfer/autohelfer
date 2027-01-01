// Öffentlicher Eingang und persönliche Buchungslinks bleiben getrennt.
// Der Eingang bleibt im Arbeitsspeicher und landet nie im lokalen Werkstattbestand.
(() => {
  'use strict';
  const $=id=>document.getElementById('ane-'+id);
  const box=$('dialog');
  const titles={received:'Eingegangen',review:'In Klärung',offered:'Zeiten angeboten',booked:'Gebucht',closed:'Ohne Buchung abgeschlossen'};
  const unresolved=r=>['received','review','offered'].includes(r.state);
  const expired=r=>r.state==='offered'&&r.lastLink&&!r.lastLink.chosen&&
    (r.lastLink.revoked||Date.parse(r.lastLink.expires)<=ahSyncNow());
  const stage=r=>expired(r)?'review':r.state;
  const transitions={received:['review','offered','booked','closed'],review:['review','offered','booked','closed'],
    offered:['offered','review','booked','closed']};
  const now=()=>new Date(ahSyncNow());
  const stamp=t=>new Date(t).toLocaleString('de-CH',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Zurich'});
  const active=x=>x&&!x.geloescht&&x.aktiv!==false&&x.status!=='inaktiv';
  const name=k=>k.firma||[k.vorname,k.nachname].filter(Boolean).join(' ');
  const car=f=>[f.kennzeichen,f.marke,f.modell].filter(Boolean).join(' · ');
  const button=(action,label,main=false)=>'<button type="button" data-ane="'+action+'"'+(main?' class="ane-primary"':'')+'>'+esc(label)+'</button>';
  const hint=text=>'<p class="ane-help">'+esc(text)+'</p>';
  const field=(id,label,value,max,extra='')=>'<label>'+label+'<input id="ane-'+id+'" value="'+esc(value)+'" maxlength="'+max+'" '+extra+'></label>';
  const confirmCheck=label=>'<label class="ane-check"><input type="checkbox" id="ane-checked">'+label+'</label>';
  const option=(value,label,on)=>'<option value="'+esc(value)+'"'+(on?' selected':'')+'>'+esc(label)+'</option>';
  const empty=label=>option('',label,false);
  const row=id=>cache?.rows.find(r=>r.id===id);
  const valid=r=>r&&Date.parse(r.expiresAt)>ahSyncNow();
  const customers=()=>db.kunden.filter(active);
  const vehicles=id=>db.fahrzeuge.filter(f=>active(f)&&f.kundeId===id);
  const orders=(customer,vehicle)=>db.auftraege.filter(a=>a.kundeId===customer&&a.fahrzeugId===vehicle&&!a.geloescht&&
    a.auftragstyp!=='intern'&&a.typ!=='intern'&&a.internFahrzeugId==null&&a.schnellinfo==null&&
    ['offen','geplant'].includes(a.status));
  function association(ids){
    const c=customers().filter(k=>k.id===ids.customer);
    const v=c.length===1?vehicles(c[0].id).filter(f=>f.id===ids.vehicle):[];
    const a=v.length===1?orders(ids.customer,ids.vehicle).filter(j=>j.id===ids.job):[];
    return {customer:c.length===1?c[0]:null,vehicle:v.length===1?v[0]:null,job:a.length===1?a[0]:null};
  }
  const available=()=>{
    try{return ahSettings.manager()&&CURRENT_PROFILE?.aktiv===true&&document.documentElement.dataset.m51!=='test'&&
      (document.documentElement.dataset.m51==='live')===ahStorage.live;}catch{return false;}
  };
  const scope=()=>available()?JSON.stringify([AH_SYNC.epoch,AH_SYNC.garage,AH_SYNC.actor,ahStorage.live]):'';
  const online=()=>navigator.onLine!==false&&!AH_SYNC.error&&!AH_SYNC.conflict&&!AH_SYNC.storageError&&!AH_SYNC.outbox.length;
  const current=()=>!!owner&&owner===scope();
  const offline='Verbindung und offene Änderungen prüfen. Danach neu laden.';
  let owner='',cache=null,last=0,seq=0,read=null,writing=false,issue='',published='[]',expiryTimer;
  let screen='list',selected=null,baseline=null,dirty=false,filter='open',retry=null;
  function topic(text){
    const key=String(text||'').trim().toLowerCase();
    if(/^(radwechsel|räderwechsel|reifenwechsel|saisonwechsel|changement de roues|cambio ruote)$/.test(key))return 'wheels';
    if(/^(service|entretien|servizio)$/.test(key))return 'service';
    return /^(mfk|mfk[- ]vorbereitung|expertise|collaudo)$/.test(key)?'mfk':'';
  }
  function pendingMatches(){
    if(!current()||!online()||issue||!cache)return [];
    const linked=cache.rows.filter(r=>valid(r)&&unresolved(r)&&r.customer&&r.vehicle);
    if(!linked.length)return [];
    const unique=records=>{
      const map=new Map();
      for(const x of records)map.set(x.id,map.has(x.id)||!active(x)?null:x);
      return map;
    };
    const people=unique(db.kunden),cars=unique(db.fahrzeuge);
    return linked.filter(r=>people.get(r.customer)&&cars.get(r.vehicle)?.kundeId===r.customer).flatMap(r=>{
      const topics=[...new Set(r.data.work.split(',').map(topic).filter(Boolean))];
      return (topics.length?topics:['']).map(topic=>({customer:r.customer,vehicle:r.vehicle,topic}));
    });
  }
  function signal(){
    const key=JSON.stringify(pendingMatches());
    if(key===published)return;
    published=key;
    document.dispatchEvent(new Event('ah-anfragen-changed'));
  }
  function tile(){
    const home=$('today');
    const rows=cache?.rows.filter(r=>valid(r)&&unresolved(r))||[];
    const received=rows.filter(r=>r.state==='received').length;
    home.hidden=!current()||(!cache?.settings.enabled&&!rows.length&&!issue);
    if(!home.hidden){
      const text=issue||!online()?'Stand prüfen':rows.length+' offen'+(received?' · '+received+' neu':'');
      const html='<button type="button"><strong>Online-Terminanfragen</strong><span>'+text+'</span></button>';
      if(home.innerHTML!==html)home.innerHTML=html;
    }else home.replaceChildren();
    signal();
  }
  function close(){
    if(box.open)box.close();
    box.replaceChildren();dirty=false;selected=null;baseline=null;retry=null;
  }
  function reset(){
    clearTimeout(expiryTimer);
    seq++;cache=null;last=0;owner='';issue='';read=null;writing=false;filter='open';
    close();tile();
    if($('settings'))$('settings').hidden=true;
  }
  function status(text){
    if(!$('status'))return;
    const changed=$('status').textContent!==text;
    $('status').textContent=text;$('status').hidden=!text;
    if(changed&&text&&!text.endsWith('…'))$('status').scrollIntoView({block:'nearest'});
  }
  function stale(){
    return baseline&&(screen==='settings'?baseline.rev!==cache.settings.rev||baseline.enabled!==cache.settings.enabled:
      screen==='detail'&&(!valid(row(selected))||row(selected).rev!==baseline.rev||AH_SYNC.revision!==baseline.workshop||baseline.stage!==stage(row(selected))||baseline.lastLink!==JSON.stringify(row(selected).lastLink)));
  }
  function guard(){
    if(!current()){reset();return false;}
    if(screen==='detail'&&!valid(row(selected))){expire();return false;}
    if(!online()){status(offline);return false;}
    if(stale()){status('Inzwischen geändert. Eingaben bleiben sichtbar. Vor der Übernahme neu laden und vergleichen.');return false;}
    return true;
  }
  function problem(e){
    const msg=String(e.message||'');
    if(/STALE|RETRY|STATE/.test(msg))return 'Inzwischen geändert. Neu laden und den Stand prüfen.';
    if(/LINK/.test(msg))return 'Zuordnung nicht mehr eindeutig. Kunde, Halter, Fahrzeug und Auftrag neu prüfen.';
    if(/BOOKING/.test(msg))return 'Zum Buchen den aktuell vereinbarten Termin im Kalender prüfen und zuordnen.';
    if(/INVALID/.test(msg))return 'Angaben prüfen. Als Kontakt eine E-Mail-Adresse oder Telefonnummer angeben.';
    if(/PGRST202|42883/.test(e.code))return 'Der Online-Eingang ist noch nicht eingerichtet.';
    return 'Antwort ausgeblieben. Vor einem weiteren Schritt den Stand neu laden.';
  }
  function denied(e){
    if(!/DENIED|SESSION|ADMIN|42501|PGRST301/.test(String(e.code)+' '+e.message))return false;
    reset();showToast('Der Zugriff auf die Terminanfragen wurde beendet. Berechtigung prüfen.','warning');
    return true;
  }
  async function rpc(action,data={},request=null){
    const {data:result,error}=await _sb.rpc('ah_anfragen_v1',{p_actor:AH_SYNC.actor,p_garage:AH_SYNC.garage,
      p_action:action,p_data:data,p_request_id:request});
    if(error)throw error;
    if(!result?.settings||!Array.isArray(result.rows))throw Error('AH_INQUIRY_RESPONSE');
    return result;
  }
  // Die lokale Anzeige hat dieselbe Frist wie der Server, auch ohne Verbindung.
  function expire(){
    clearTimeout(expiryTimer);
    if(!cache)return;
    if(!current()){reset();return;}
    const before=cache.rows.length;
    cache.rows=cache.rows.filter(valid);
    if(box.open&&screen==='detail'&&!row(selected)){
      if(writing){seq++;lock(false);}
      screen='list';selected=null;render();
      status('Die Anfrage ist nicht mehr verfügbar.');
    }else if(box.open&&screen==='list'&&before!==cache.rows.length)render();
    if(box.open&&screen==='list'){
      for(const item of box.querySelectorAll('.ane-item')){
        const r=row(item.dataset.id);
        if(r)item.querySelector('b').textContent=titles[stage(r)];
      }
    }
    if(box.open&&screen==='detail'&&baseline&&baseline.stage!==stage(row(selected))){
      if(!dirty&&!writing)render();
      else if(stale()){
        if($('checked'))$('checked').checked=false;
        status('Angebot oder Status inzwischen geändert. Vor der Übernahme neu laden.');
      }
    }
    // Auch der Dublettenhinweis kann Daten anderer Anfragen enthalten.
    if(box.open&&$('similar')&&row(selected))$('similar').innerHTML=similar(row(selected));
    let next=Infinity;
    for(const r of cache.rows){
      next=Math.min(next,Date.parse(r.expiresAt));
      if(r.state==='offered'&&r.lastLink&&!r.lastLink.chosen&&!expired(r))
        next=Math.min(next,Date.parse(r.lastLink.expires));
    }
    if(Number.isFinite(next))expiryTimer=setTimeout(()=>{expire();tile();},Math.min(2147483000,Math.max(1,next-ahSyncNow())));
  }
  function accept(result){
    cache=result;last=Date.now();issue='';expire();tile();
  }
  async function sync(force=false){
    if(!available()){if(owner||box.open)reset();return false;}
    if(!current()){
      reset();owner=scope();
      if($('settings'))$('settings').hidden=false;
    }
    if(writing)return false;
    if(!online()){expire();tile();if(box.open)status(offline);return false;}
    if(read)return read;
    if(!force&&Date.now()-last<9000){tile();return true;}
    const token=++seq;
    read=(async()=>{
      try{
        const result=await rpc('list');
        if(token!==seq)return false;
        if(!current()){reset();return false;}
        const changed=JSON.stringify(result)!==JSON.stringify(cache);
        accept(result);
        if(box.open){
          if(stale()){
            if($('link'))$('link').value='';
            if($('checked'))$('checked').checked=false;
            guard();
          }else if(!baseline||screen==='list'&&changed)render();
        }
        return true;
      }catch(e){
        if(token===seq){
          if(!current()){reset();return false;}
          if(denied(e))return false;
          last=Date.now();issue=problem(e);expire();tile();status(issue);
        }
        return false;
      }finally{if(token===seq)read=null;}
    })();
    return read;
  }
  function discard(){
    return !writing&&(!dirty||confirm('Ungespeicherte Angaben verwerfen?'));
  }
  function navigate(next,id=null){
    if(!discard())return;
    screen=next;selected=id;render();
  }
  function frame(){
    box.innerHTML='<header><h2 id="ane-title">Online-Terminanfragen</h2>'+button('dismiss','Schliessen')+'</header>'+
      '<div class="ane-toolbar">'+button('list','Eingang')+button('settings','Formular & Link')+button('reload','Neu laden')+'</div>'+
      '<p id="ane-status" role="status" hidden></p><div id="ane-body"></div>';
  }
  async function open(settings=false){
    if(!available()||writing||box.open)return;
    screen=settings?'settings':'list';filter='open';baseline=null;selected=null;
    if(!current()){reset();owner=scope();if($('settings'))$('settings').hidden=false;}
    frame();box.showModal();status('Eingang wird geladen …');
    await sync(true);
  }
  function list(){
    const rows=cache.rows.filter(valid),count=rows.filter(unresolved).length;
    const filtered=rows.filter(r=>unresolved(r)===(filter==='open'))
      .sort((a,b)=>filter==='open'?Date.parse(a.createdAt)-Date.parse(b.createdAt):Date.parse(b.updatedAt)-Date.parse(a.updatedAt));
    return '<div class="ane-row">'+button('open','Offen · '+count,filter==='open')+button('done','Abgeschlossen · '+(rows.length-count),filter!=='open')+'</div>'+
      (!cache.settings.enabled?hint('Das öffentliche Formular ist ausgeschaltet. Bereits eingegangene Anfragen lassen sich weiterhin prüfen.'):'')+
      (filtered.length?filtered.map(r=>'<button class="ane-item" type="button" data-ane="detail" data-id="'+esc(r.id)+'">'+
        '<span><strong>'+esc(r.data.name)+'</strong><small>'+esc(stamp(r.createdAt))+'</small></span>'+
        '<span>'+esc(r.data.work)+' · '+esc(r.data.vehicle)+'</span><span>'+esc(r.data.window)+
        '<b>'+esc(titles[stage(r)])+'</b></span></button>').join(''):hint(filter==='open'?'Keine offenen Anfragen.':'Keine abgeschlossenen Anfragen.'))+
      hint('Eine Anfrage reserviert keine Zeit. Vor dem Kontakt Kundenangaben und bestehende Termine prüfen.');
  }
  function settings(){
    const s=cache.settings;
    const link=s.enabled&&/^[a-f0-9]{64}$/.test(s.key)?new URL('anfrage.html#'+s.key,location.href).href:'';
    return '<h3>Öffentliches Formular · '+(s.enabled?'aktiv':'ausgeschaltet')+'</h3>'+
      hint('Wer den Link hat, kann einen Termin anfragen. Die Garage entscheidet über die Buchung. Den Link erst nach der Prüfung weitergeben.')+
      (link?'<label>Formularlink<input readonly id="ane-link" value="'+esc(link)+'"></label>'+
        '<div class="ane-row">'+button('copy','Link kopieren',true)+button('rotate','Link ersetzen')+button('off','Ausschalten')+'</div>':'')+
      '<form id="ane-form" autocomplete="off">'+field('name','Verantwortliche Garage',s.name||GARAGE.name||'',100,'required')+
      field('contact','Datenschutzkontakt · E-Mail oder Telefon',s.contact||'',160,'required')+
      '<label>Öffentlicher Datenschutzhinweis<textarea id="ane-privacy" rows="4" maxlength="500" required>'+esc(s.privacy)+'</textarea></label>'+
      hint('Verantwortliche Garage, Kontakt und Hinweis erscheinen öffentlich. Bitte nur freigegebene Angaben eintragen.')+
      hint('Anfragen bleiben höchstens 90 Tage ab Eingang und höchstens 30 Tage nach Buchung oder Abschluss verfügbar. Ausschalten sperrt den Link. Bestehende Einträge bleiben bis zum Ablauf erhalten.')+
      (s.consent?hint('Einwilligung im Formular · '+s.consent):'')+
      confirmCheck('Ich habe die öffentlichen Angaben und die Aufbewahrung geprüft.')+
      button('configure',s.enabled?'Änderungen speichern':'Formular einschalten',true)+'</form>';
  }
  const norm=v=>String(v||'').trim().toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const swiss=v=>String(v||'').trim().replace(/^(?:\+41|0041)\s*\(0\)\s*/,'+41 ');
  const phone=v=>swiss(v).replace(/\D/g,'').replace(/^00/,'').replace(/^0([1-9]\d{8})$/,'41$1');
  const same=(a,b,key=norm)=>!!key(a)&&key(a)===key(b);
  const mail=v=>String(v||'').trim().toLowerCase();
  function similar(r){
    const d=r.data;
    const hits=cache.rows.filter(x=>x.id!==r.id&&valid(x)&&x.state!=='closed'&&
      (same(x.data.phone,d.phone,phone)||same(x.data.email,d.email,mail)||same(x.data.plate,d.plate)||
        same(x.data.name,d.name)&&same(x.data.vehicle,d.vehicle)));
    return hits.length?'<aside><strong>Ähnliche Anfragen · '+hits.length+'</strong>'+
      hint('Vor der Zuordnung vergleichen. Nur die Garage entscheidet, ob es derselbe Fall ist.')+
      hits.map(x=>'<button type="button" data-ane="detail" data-id="'+esc(x.id)+'">'+
        esc([x.data.name,x.data.vehicle,x.data.work,x.data.window,titles[stage(x)]].join(' · '))+'</button>').join('')+'</aside>':'';
  }
  const picked=key=>Number($(key)?.value)||null;
  const ids=()=>({customer:picked('customer'),vehicle:picked('vehicle'),job:picked('job')});
  function fillCustomers(d,choice=null){
    const query=norm($('find').value);
    const plates=new Set(),found=new Set();
    for(const v of db.fahrzeuge.filter(active)){
      if(same(d.plate,v.kennzeichen))plates.add(v.kundeId);
      if(query&&norm(car(v)).includes(query))found.add(v.kundeId);
    }
    const matches=[];
    for(const k of customers()){
      const reasons=[plates.has(k.id)&&'Schild',same(d.email,k.email,mail)&&'E-Mail',
        [k.telefon,k.mobile].some(v=>same(d.phone,v,phone))&&'Telefon',same(d.name,name(k))&&'Name'].filter(Boolean);
      const label=[name(k),k.ort,k.mobile||k.telefon||k.email].filter(Boolean).join(' · ');
      if(query?!found.has(k.id)&&![name(k),k.ort,k.email,k.telefon,k.mobile].some(x=>norm(x).includes(query)):!reasons.length&&k.id!==choice)continue;
      matches.push({id:k.id,label:(reasons.length?reasons.join(', ')+' · ':'')+label,score:k.id===choice?10:reasons.length});
    }
    matches.sort((a,b)=>b.score-a.score||a.label.localeCompare(b.label,'de-CH'));
    $('customer').innerHTML=empty(matches.length?'Kunde wählen · '+matches.length+' Treffer':'Kein Treffer · Suche ändern')+
      matches.slice(0,40).map(m=>option(m.id,m.label,m.id===choice)).join('');
    $('more').textContent=matches.length>40?'40 Treffer angezeigt. Mit Namen oder Kontrollschild eingrenzen.':'';
  }
  function fillVehicles(choice=null){
    const id=picked('customer');
    $('vehicle').disabled=!id;
    $('vehicle').innerHTML=empty(id?'Fahrzeug wählen':'Zuerst Kunde wählen')+
      (id?vehicles(id).map(v=>option(v.id,car(v),v.id===choice)).join(''):'');
    $('newcar').hidden=!id;
  }
  function fillJobs(choice=null){
    const {customer,vehicle}=ids();
    const entries=customer&&vehicle?orders(customer,vehicle):[];
    $('job').disabled=!entries.length;
    $('job').innerHTML=empty(entries.length?'Ohne Auftrag · '+entries.length+' vorhanden':'Kein Auftrag ausgewählt')+
      entries.map(j=>option(j.id,[auftragNr(j),j.datum&&formatDateDE(j.datum),j.ankunft,j.beschreibung].filter(Boolean).join(' · '),choice===j.id)).join('');
    $('match').textContent=entries.length?'Bestehende Aufträge prüfen, bevor Du einen weiteren Termin erfasst.':'';
    $('newslot').hidden=!vehicle;
    jobHint();
  }
  // Für die Bestätigung genau den gezeigten Stand festhalten (ah_approvals.plan).
  function bookingPlan(job){
    const fields=['kundeId','fahrzeugId','beschreibung','datum','ankunft','abholung','abholDatum','status',
      'mechanikerName','geplantH','geloescht','auftragstyp','mfkDatum','ersatzwagen'];
    if(Object.hasOwn(job,'reifenPlan'))fields.push('reifenPlan');
    return ahSyncCopy(fields.map(key=>job[key]??null));
  }
  function jobHint(){
    const {job}=association(ids());
    baseline.job=job?.id;
    baseline.plan=job?bookingPlan(job):null;
    $('plan').textContent=job?[auftragNr(job),job.datum?formatDateDE(job.datum):'Datum offen',
      job.ankunft?job.ankunft+' Uhr':'Uhrzeit offen',job.geplantH?job.geplantH+' Std.':'Dauer offen',
      job.mechanikerName||'Zuteilung offen',job.beschreibung].filter(Boolean).join(' · '):'';
    $('openjob').hidden=!job;$('newslot').hidden=!picked('vehicle')||!!job;
    $('offer').textContent=!job?'':ahBooking.sheet(job)&&!row(selected).data.loaner?
      'Im Auftrag kannst Du unter «Termine anbieten» persönliche Zeiten wählen. Die verbindliche Auswahl ersetzt die bisherige Planung.':
      'Die Zeit persönlich abstimmen. Ersatzwagen, MFK-Termine, angefangene Arbeiten und Mehrtagestermine separat prüfen.';
  }
  function detail(r){
    const d=r.data;
    const pair=(k,v)=>v?'<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>':'';
    const meta='<div class="ane-name"><h3>'+esc(d.name)+'</h3><b>'+esc(titles[stage(r)])+'</b></div>'+
      hint('Eingang '+stamp(r.createdAt)+' · Verfügbar bis '+stamp(r.expiresAt))+
      '<dl>'+pair('Kontakt',[d.phone,d.email].filter(Boolean).join(' · '))+pair('Fahrzeug',[d.vehicle,d.plate].filter(Boolean).join(' · '))+
      pair('Arbeit',d.work)+pair('Wunsch',d.window)+pair('Alternative',d.alternative)+pair('Bemerkung',d.note)+'</dl>'+
      (d.loaner?'<aside>Ersatzwagen gewünscht. Verfügbarkeit für die ganze Dauer persönlich klären.</aside>':'');
    if(!unresolved(r)){
      const {customer,vehicle,job}=association(r);
      return meta+hint([customer&&name(customer),vehicle&&car(vehicle),job&&auftragNr(job)].filter(Boolean).join(' · '))+
        (job?button('job','Auftrag ansehen'):'')+
        (r.state==='booked'?'<details><summary>Termin abgesagt?</summary>'+
          hint('Die Absage zuerst im Kalender bearbeiten. Diese Aktion schliesst nur die Anfrage ab.')+
          confirmCheck('Absage und Kalender geprüft. Die Zuordnung bleibt erhalten.')+button('cancelled','Nach Absage abschliessen')+'</details>':'');
    }
    return meta+(expired(r)?'<aside>Der Terminlink ist abgelaufen oder widerrufen. Neue Zeiten persönlich klären.</aside>':
      r.lastLink?.chosen?'<aside>Digital gewählte Zeit · '+esc(r.lastLink.chosen)+'. Kalender prüfen und den bestätigten Termin zuordnen.</aside>':'')+
      '<div id="ane-similar">'+similar(r)+'</div><h3>Im CRM zuordnen</h3>'+
      hint('Vorschläge nach Schild, Telefon, E-Mail oder Name. Kontrolliere die Angaben. Ein Treffer genügt noch nicht als Nachweis.')+
      '<div id="ane-picker"><label>Suche im Kundenbestand<input type="search" id="ane-find" autocomplete="off" placeholder="Name, Telefon, E-Mail oder Schild"></label>'+
      '<small id="ane-more"></small><label>Kunde<select id="ane-customer"></select></label>'+
      '<label>Fahrzeug<select id="ane-vehicle"></select></label>'+
      '<label>Auftrag · optional<select id="ane-job"></select></label>'+
      '<div id="ane-plan"></div><small id="ane-match"></small><small id="ane-offer"></small></div>'+
      '<h3>Bearbeitungsstand</h3><label>Status<select id="ane-state">'+
      transitions[r.state].map(s=>option(s,titles[s],s===stage(r))).join('')+'</select></label>'+
      hint('Zeiten erst nach einem tatsächlichen Angebot markieren. Als gebucht zählt ein mit dem Kunden bestätigter Kalendertermin. Diese Auswahl verschiebt keinen Termin und sendet keine Nachricht.')+
      confirmCheck('Angaben, mögliche Doppelungen und Zuordnung geprüft. Bei «Gebucht» ist genau dieser Termin mit dem Kunden vereinbart.')+
      '<div class="ane-row">'+button('save','Stand speichern',true)+'<span id="ane-openjob">'+button('job','Auftrag öffnen')+'</span></div>'+
      '<details><summary>Neuen Entwurf vorbereiten</summary>'+
      hint('Nur geprüfte Angaben übernehmen. Im normalen Formular korrigieren und separat speichern. Danach den Eintrag hier verknüpfen.')+
      '<div class="ane-row">'+button('customer','Kunde erfassen')+'<span id="ane-newcar">'+button('vehicle','Fahrzeug erfassen')+'</span></div>'+
      '<div id="ane-newslot"><label>Vereinbarter Tag<input id="ane-day" type="date" min="'+garageClock(now()).day+'"></label>'+
      hint('Bei Änderungen den bestehenden Auftrag öffnen. Im Schnelltermin Zeit, Kapazität und Ersatzwagen prüfen.')+
      button('draft','Schnelltermin vorbereiten')+'</div></details>';
  }
  function render(){
    if(!box.open||!cache)return;
    dirty=false;retry=null;status('');box.scrollTop=0;
    const r=row(selected);
    if(screen==='detail'&&!valid(r)){screen='list';selected=null;status('Die Anfrage ist nicht mehr verfügbar.');}
    baseline={rev:screen==='detail'?r.rev:cache.settings.rev,enabled:cache.settings.enabled,
      workshop:AH_SYNC.revision,stage:r&&stage(r),lastLink:JSON.stringify(r?.lastLink)};
    for(const tab of ['list','settings'])box.querySelector('[data-ane="'+tab+'"]').setAttribute('aria-pressed',String(tab===screen));
    const body=$('body');
    body.innerHTML=screen==='settings'?settings():screen==='list'?list():detail(r);
    if(screen==='settings')$('form').onsubmit=e=>e.preventDefault();
    if(screen==='detail'&&unresolved(r)){
      fillCustomers(r.data,r.customer);fillVehicles(r.vehicle);fillJobs(r.job);
      if((r.customer||null)!==picked('customer')||(r.vehicle||null)!==picked('vehicle')||(r.job||null)!==picked('job'))
        status('Die bisherige Zuordnung ist nicht mehr aktuell. Halter, Fahrzeug und Auftrag neu prüfen.');
    }
  }
  function change(e){
    const node=e.target;
    if(!box.open||!current()||node.readOnly||node===$('checked'))return;
    if(screen==='detail'&&!valid(row(selected))){expire();return;}
    if($('checked'))$('checked').checked=false;
    dirty=true;
    if(node===$('find')){
      fillCustomers(row(selected).data);fillVehicles();fillJobs();
    }else if(node===$('customer')){fillVehicles();fillJobs();}
    else if(node===$('vehicle'))fillJobs();
    else if(node===$('job'))jobHint();
  }
  function lock(on){
    writing=on;
    $('body').inert=on;
    for(const b of box.querySelectorAll('header button,.ane-toolbar button'))b.disabled=on;
  }
  async function mutation(action,data){
    const key=JSON.stringify([action,data]);
    // Auch nach Antwortverlust nur denselben geprüften Auftrag wiederholen.
    if(!retry||retry.key!==key)retry={key,id:ahSyncUuid()};
    const token=seq,result=await rpc(action,data,retry.id);
    if(token!==seq||!current())return;
    accept(result);dirty=false;retry=null;
    if(action==='update'){
      filter=unresolved(data)?'open':'done';
      if(!valid(row(selected)))screen='list';
    }
    render();status(action==='update'?'Stand gespeichert. Es wurde keine Nachricht verschickt.':
      !data.enabled?'Formular ausgeschaltet. Der bisherige Link ist gesperrt.':
      data.rotate?'Der bisherige Link ist gesperrt. Den neuen Link kopieren.':'Formular gespeichert. Den Link kannst Du jetzt kopieren.');
  }
  function configure(action){
    const s=cache.settings;
    if(action!=='configure'){
      if(!s.enabled||dirty&&!confirm('Die Änderung am Datenschutztext und an den Angaben verwerfen?'))return;
      if(!confirm(action==='off'?'Formular ausschalten und den bisherigen Link sperren?':'Bisherigen Link sofort sperren und einen neuen erstellen?'))return;
      return mutation('configure',action==='off'?{rev:s.rev,enabled:false}:
        {rev:s.rev,enabled:true,name:s.name,contact:s.contact,privacy:s.privacy,rotate:true});
    }
    if(!$('form').reportValidity())return;
    if(!$('checked').checked)return status('Öffentliche Angaben prüfen und den Haken setzen.');
    const data={rev:s.rev,enabled:true,rotate:false};
    for(const id of ['name','contact','privacy'])data[id]=$(id).value.trim();
    return mutation('configure',data);
  }
  function update(r){
    const link=ids(),state=$('state').value;
    const selectedIds=association(link);
    if(state===r.state&&link.customer===r.customer&&link.vehicle===r.vehicle&&link.job===r.job)
      return status('Dieser Stand ist bereits gespeichert.');
    if(state==='offered'&&expired(r)&&link.job===r.job)return status('Für ein neues Angebot den abgelaufenen Terminlink ersetzen und neu laden.');
    if(!!link.customer!==!!link.vehicle||link.customer&&(!selectedIds.vehicle||link.job&&!selectedIds.job))
      return status('Kunde und Fahrzeug gemeinsam auswählen oder die Zuordnung ganz offen lassen.');
    if(state==='booked'&&!selectedIds.job)return status('Einen bestätigten Kalendertermin auswählen.');
    if(state==='booked'&&(baseline.job!==link.job||!ahSyncEqual(bookingPlan(selectedIds.job),baseline.plan)))
      return status('Termin inzwischen geändert. Neu laden und mit dem Kunden abgleichen.');
    if(state==='offered'&&!selectedIds.vehicle)return status('Zuerst Kunde und Fahrzeug für das Angebot prüfen und auswählen.');
    if(state==='closed'&&!confirm('Anfrage ohne Buchung abschliessen? Bestehende Termine und separat erstellte Terminlinks bleiben unverändert.'))return;
    return mutation('update',{id:r.id,rev:r.rev,state,...link,...(state==='booked'?{plan:baseline.plan,confirmed:true}:{})});
  }
  function handoff(action,r){
    if(document.querySelector('.modal-overlay.open,#schnelltermin-overlay.open,#ah-sheet[open],dialog[open]:not(#ane-dialog)'))
      return status('Zuerst die bereits geöffnete Eingabe sichern oder schliessen.');
    const pickedIds=unresolved(r)?ids():r,{customer,vehicle,job}=association(pickedIds);
    if(action==='job'&&!job)return status('Den bestehenden Auftrag neu prüfen.');
    if(action==='vehicle'&&!customer)return status('Zuerst den Kunden auswählen.');
    if(action==='draft'&&(!vehicle||job))return status('Kunde und Fahrzeug wählen. Einen bestehenden Auftrag direkt öffnen.');
    const data=r.data,day=$('day')?.value;
    if(action==='draft'&&(!day||day<garageClock(now()).day))return status('Den vereinbarten Tag ab heute auswählen.');
    if(dirty&&!confirm('Die Auswahl nur für den Entwurf verwenden? Ungespeicherte Änderungen der Anfrage gehen verloren.'))return;
    if(!guard())return;
    close();
    if(action==='job'){ahSheet.open(job.id);return;}
    if(action==='draft'){
      stOpenFor(customer.id,vehicle.id,day);
      if(_st.kundeId!==customer.id||_st.fahrzeugId!==vehicle.id)return;
      _st.beschreibung=data.work;stRender();stSuggest();stTeamRefresh();
      showToast(data.loaner?'Ersatzwagen gewünscht. Wagen und Zeitraum vor dem Speichern separat prüfen.':'Zeit, Dauer und Belegung vor dem Speichern prüfen.');
      return;
    }
    const fill=(id,value)=>{const n=el(id);if(value&&n&&(n.maxLength<0||value.length<=n.maxLength))setVal(id,value);};
    if(action==='customer'){
      window._ocrFahrzeugData=null;
      openModal('kunde');
      const parts=data.name.trim().split(/\s+/);
      fill('k-nachname',parts.pop());fill('k-vorname',parts.join(' '));
      const tel=splitPhone(swiss(data.phone));
      fill('k-tel-prefix',tel.prefix);fill('k-telefon',tel.number);fill('k-email',data.email);
      kundeDubletteCheck();
    }else{
      openModal('fahrzeug',null,customer.id);
      const parts=data.vehicle.trim().split(/\s+/);
      fill('f-kennzeichen',data.plate);fill('f-marke',parts.shift());fill('f-modell',parts.join(' '));
    }
    showToast('Entwurf prüfen und fehlende Angaben ergänzen. Erst das Speichern legt den Datensatz an.');
  }
  async function run(action){
    if(!guard()||writing)return;
    if(action==='copy'){
      if(issue)return status('Vor dem Kopieren den aktuellen Stand laden.');
      const input=$('link');
      input.select();
      try{await navigator.clipboard.writeText(input.value);if(input.isConnected&&current())status('Formularlink kopiert.');}
      catch{if(input.isConnected&&current())status('Markierten Link über das Gerätemenü kopieren.');}
      return;
    }
    const config=['configure','rotate','off'].includes(action);
    if(config?screen!=='settings':screen!=='detail')return;
    if(!config&&(unresolved(row(selected))||action==='cancelled')&&!$('checked')?.checked)return status('Bitte Angaben prüfen und die Prüfung bestätigen.');
    const token=++seq;
    read=null;lock(true);status('Stand wird geprüft …');
    try{
      if(!config)await ahSyncRefresh();
      if(token!==seq||!guard())return;
      // Der Eingang hat eine eigene Revision, unabhängig von der Werkstatt.
      if(!['configure','rotate','off','save','cancelled'].includes(action)){
        const latest=await rpc('list');
        if(token!==seq||!current())return;
        accept(latest);
        if(token!==seq||!guard())return;
      }
      status('');
      if(config)await configure(action);
      else if(action==='save')await update(row(selected));
      else if(action==='cancelled'){
        const {id,rev,customer,vehicle,job,state}=row(selected);
        if(state==='booked'&&confirm('Anfrage nach bestätigter Absage abschliessen? Der Kalender bleibt unverändert.'))
          await mutation('update',{id,rev,customer,vehicle,job,state:'closed'});
      }
      else handoff(action,row(selected));
    }catch(e){
      if(token!==seq||!current()||denied(e))return;
      last=Date.now();issue=problem(e);status(issue);tile();
    }finally{
      if(token===seq){if(!current())reset();else if(box.open)lock(false);else writing=false;}
    }
  }
  box.addEventListener('input',change);
  box.addEventListener('change',e=>{if(e.target.tagName==='SELECT'&&$('checked'))$('checked').checked=false;});
  box.addEventListener('cancel',e=>{e.preventDefault();if(discard())close();});
  box.addEventListener('click',e=>{
    const b=e.target.closest('[data-ane]');
    if(!b||writing)return;
    if(!current()){reset();return;}
    const action=b.dataset.ane;
    if(action==='dismiss'){if(discard())close();return;}
    if(action==='reload'){
      if(!discard())return;
      status('Aktueller Stand wird geladen …');
      void sync(true).then(ok=>{if(ok&&current()&&box.open&&!writing)render();});
      return;
    }
    if(!cache)return;
    if(['list','settings','detail'].includes(action)){navigate(action,b.dataset.id);return;}
    if(['open','done'].includes(action)){filter=action;render();return;}
    void run(action);
  });
  $('today').addEventListener('click',()=>open());
  window.addEventListener('beforeunload',event=>{if(dirty||writing){event.preventDefault();event.returnValue='';}});
  window.addEventListener('online',()=>void sync(true));
  window.addEventListener('offline',()=>void sync());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){expire();void sync(true);}});
  setInterval(()=>{if(owner&&!current())reset();},500);
  globalThis.ahAnfragen=Object.freeze({available,sync,open,reset,pendingMatches});
})();
