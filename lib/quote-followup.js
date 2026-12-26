// Offerten nachfassen. Kein Versand beim Öffnen und keine automatische Auftragsumwandlung.
(() => {
  'use strict';
  const core=globalThis.ahQuoteCore;
  const by=id=>document.getElementById(id);
  const chName={wa:'WhatsApp',mail:'E-Mail',phone:'Telefon',paper:'Persönlich / Papier'};
  const reasons={price:'Preis',competitor:'Andere Garage',sold:'Fahrzeug verkauft',later:'Auf später verschoben',silent:'Keine Antwort',other:'Anderer Grund',unknown:'Ohne Angabe'};
  const h=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const today=()=>core.day(new Date(ahSyncNow()).toISOString());
  const plus=(n,day=today())=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
  const date=d=>d?new Intl.DateTimeFormat('de-CH',{day:'numeric',month:'short',weekday:'short',timeZone:'UTC',...(d.slice(0,4)!==today().slice(0,4)?{year:'numeric'}:{})}).format(new Date(d)):'';
  const money=n=>Number.isSafeInteger(n)?'CHF '+(n/100).toLocaleString('de-CH',{minimumFractionDigits:n%100?2:0,maximumFractionDigits:2}):'Betrag prüfen';
  const btn=(act,label,main=false)=>'<button type="button" data-do="'+act+'"'+(main?' class="fo-main"':'')+'>'+h(label)+'</button>';
  const row=html=>'<div class="fo-row">'+html+'</div>';
  const note=(title,info='')=>'<div class="fo-note"><b>'+h(title)+'</b>'+h(info)+'</div>';
  const field=(id,label,type,val,attrs='')=>'<label class="fo-field">'+h(label)+'<input type="'+type+'" id="fo-'+id+'" value="'+h(val)+'" '+attrs+'></label>';
  const select=(id,label,opts)=>'<label class="fo-field">'+h(label)+'<select id="fo-'+id+'">'+Object.entries(opts).map(([k,v])=>'<option value="'+h(k)+'">'+h(v)+'</option>').join('')+'</select></label>';
  const allowed=()=>{try{return ahSettings.manager()&&CURRENT_PROFILE.aktiv===true&&!_mechMode;}catch{return false;}};
  const scope=()=>allowed()?JSON.stringify([AH_SYNC.epoch,AH_SYNC.actor,AH_SYNC.garage,m51.live()]):'';
  const ready=()=>allowed()&&!AH_SYNC.error&&!AH_SYNC.conflict&&!AH_SYNC.outbox.length;
  let data=null,owner='',loaded=0,seq=0,dialog=null,busy=false,profiles={},invalid=false;
  let view='now',focusId=null,mode='',month='',undoId=null,edited=false,writing=null,handed=null,rows=[],filter='';
  const itemFor=id=>data?.items.find(i=>i.job===id);
  const owns=id=>!!(scope()&&owner===scope()&&itemFor(id));
  const current=()=>rows.find(r=>r.a.id===focusId);
  const fail=()=>{throw Error('stale');};
  const active=d=>!!d&&d.open&&d===dialog&&!!owner&&owner===scope();
  function close(){
    const el=dialog;dialog=null;
    if(el){el.close();el.remove();}
    busy=false;writing=handed=undoId=null;edited=false;profiles={};rows=[];focusId=null;mode=filter='';
  }
  function reset(){
    close();seq++;owner='';loaded=0;data=null;invalid=false;
    const host=by('fo-tile');
    if(host){host.hidden=true;host.replaceChildren();}
    if(by('fo-access'))by('fo-access').hidden=true;
  }
  function context(){
    if(!allowed()){reset();return false;}
    if(owner!==scope()){reset();owner=scope();}
    by('fo-access').hidden=false;return true;
  }
  async function rpc(action,values={},requestId){
    const start=scope();
    if(!start||action!=='list'&&!ready())fail();
    const value=await ahSyncRpc('ah_quote_followups',{p_garage:AH_SYNC.garage,p_actor:AH_SYNC.actor,
      p_action:action,p_data:values,...(action==='list'?{}:{p_request_id:requestId||ahSyncUuid()})});
    if(!start||scope()!==start||value?.garage!==AH_SYNC.garage||!Array.isArray(value.items)||!value.settings)fail();
    return value;
  }
  function amount(a,rate=ahVatDefault()){
    try{const v=ahApproval.preview(a,rate);return v?Math.round(v.total*100):null;}catch{return null;}
  }
  function info(a,item){
    const k=db.kunden.find(k=>k.id===a.kundeId&&!k.geloescht&&k.status!=='inaktiv');
    const f=db.fahrzeuge.find(f=>f.id===a.fahrzeugId&&f.kundeId===a.kundeId&&!f.geloescht&&f.status!=='inaktiv');
    const name=k?.firma||[k?.anrede,k?.vorname,k?.nachname].filter(Boolean).join(' ')||'Kunde prüfen';
    const car=[f?.marke,f?.modell,f?.kennzeichen].filter(Boolean).join(' ')||'Fahrzeug prüfen';
    const work=String(a.beschreibung||a.positionen?.[0]?.beschreibung||'Offerte').trim();
    return {a,k,f,item,name,car,work,amount:item&&!item.stale?item.amount:amount(a)};
  }
  function build(withDrafts,store=profiles){
    if(!data)return [];
    const now=today(),holidays=new Map(),closed=d=>{
      const y=Number(d.slice(0,4));
      if(!holidays.has(y))holidays.set(y,getSchweizFeiertage(y));
      return !!holidays.get(y)[d];
    };
    const jobs=new Map(db.auftraege.map(a=>[a.id,a])),list=[];
    let tires;
    for(const item of data.items){
      const a=jobs.get(item.job);jobs.delete(item.job);
      const status=core.classify(item,a,now,data.settings,closed);
      if(status.group==='closed'||!a)continue;
      const r=info(a,item);
      if(!r.k||!r.f)Object.assign(status,{group:'review',stage:'review',contactable:false,reason:'Kunde und Fahrzeug prüfen'});
      if(['now','later'].includes(status.group)){
        const follow=store['a:'+a.kundeId]?.data||{};
        const hold=follow.recallAfter;
        if(a.reifenOfferte)tires??=rvCurrent();
        const blocked=item.pending?'Versand der Nachfrage prüfen':a.reifenOfferte?tireBlock(r,follow,tires):'';
        if(blocked)Object.assign(status,{group:'review',stage:'review',contactable:false,reason:blocked,contactReview:true});
        else if(hold>now&&hold>status.due&&core.day(hold))
          Object.assign(status,{group:'later',contactable:false,due:hold,reason:'Wiederkontakt nach Kundenwunsch'});
      }
      list.push({...r,...status});
    }
    if(withDrafts)for(const a of jobs.values()){
      if(a.status==='offerte'&&!a.geloescht&&!a.schnellinfo&&a.auftragstyp!=='intern'&&a.typ!=='intern')
        list.push({...info(a,null),group:'draft',reason:'Versand offen',stage:'draft'});
    }
    const order=['now','review','later','draft','won','lost'];
    return list.sort((x,y)=>order.indexOf(x.group)-order.indexOf(y.group)||
      ((x.due||'')+(x.time||'23:59')).localeCompare((y.due||'')+(y.time||'23:59')));
  }
  function tile(store){
    const host=by('fo-tile');if(!host)return;
    const due=owner&&scope()===owner&&!invalid?build(false,store).filter(x=>x.group==='now'):[];
    host.hidden=!due.length;
    host.innerHTML=due.length?'<button type="button"><b>'+due.length+'</b><span>Offerten nachfassen<small>'+
      h(due.filter(x=>x.time).length?due.filter(x=>x.time).length+' mit Rückruf · heute fällig':'Heute fällig')+'</small></span><span aria-hidden="true">›</span></button>':'';
    host.onclick=()=>void open();
  }
  function accept(next,store){seq++;data=next;invalid=false;loaded=Date.now();tile(store);}
  async function sync(force=false){
    if(!context())return false;
    if(!force&&Date.now()-loaded<27000&&!invalid)return !!data;
    const serial=++seq,key=owner;
    if(!force)loaded=Date.now();
    try{
      const next=await rpc('list');
      const store=next.items.some(i=>i.state==='open'&&!i.decision)?await ahSyncRpc('ah_sales_read'):{};
      if(key!==scope()||serial!==seq||!store)return false;
      accept(next,store);return true;
    }catch{
      if(serial===seq){invalid=true;loaded=0;tile();}
      return false;
    }
  }
  const ids=(a,item)=>({job:a.id,customer:a.kundeId,vehicle:a.fahrzeugId,revision:item?.revision||0});
  function sending(a,old,channel,cents=amount(a)){
    if(!Number.isSafeInteger(cents)||cents<=0)fail();
    return {...ids(a,old),basis:ahApproval.basis(a),amount:cents,channel};
  }
  async function sent(a,channel,cents){
    if(!context()||!ready()||a.status!=='offerte')fail();
    const values=sending(a,null,channel,cents);
    const list=await rpc('list'),old=list.items.find(i=>i.job===a.id);
    if(old&&!old.stale){accept(list);return;}
    values.revision=old?.revision||0;
    accept(await rpc('sent',values));
  }
  function plan(a){try{return ahQuotePlan.suggest(a);}catch{return {slot:null,reason:'Planung und Material bitte prüfen'};}}
  const slotLabel=s=>date(s.day)+' um '+s.start+' Uhr';
  const profileOf=r=>profiles['a:'+r.a.kundeId]?.data||{};
  function tireBlock(r,p,tires){
    const cases=tires.filter(c=>c.offer?.id===r.a.id);
    if(cases.length!==1)return 'Reifensatz und Offerte abgleichen';
    const c=cases[0],v=rvContactState(p,c),state=v.status?.state;
    if(v.review||!c.safe||c.order||!c.documented||!c.axleReady||!c.dimensionsReady)return 'Reifenbefund und Kundenentscheid prüfen';
    if(['ordered','declined'].includes(state))return state==='ordered'?'Reifen bereits bestellt':'Reifen bereits abgelehnt';
    if(state==='contacted'&&Date.parse(v.status.at)>Date.parse(r.item.lastAt||r.item.sentAt))return 'Neuen Kontakt im Reifenverkauf prüfen';
    return '';
  }
  const isCall=r=>!!r.time||r.stage==='callback'&&r.item?.note?.startsWith('Telefonisch nicht erreicht.');
  function contactInfo(r){
    const p=profileOf(r),dest=r.k?ahSales.contact(r.k):{},channels={};
    let block='';
    if(!r.k||!r.f||!r.contactable)block='Kontakt noch nicht fällig';
    else if(p.recallAfter>today())block='Kundenwunsch berücksichtigen · erst ab '+date(p.recallAfter);
    else if(r.a.reifenOfferte)block=tireBlock(r,p,rvCurrent());
    for(const ch of ['wa','mail'])if(dest[ch]&&p[ch]?.state!=='stop'&&!Object.values(profiles).some(v=>v.data?.[ch]?.state==='stop'&&v.data[ch].dest===dest[ch]))channels[ch]=dest[ch];
    return {block,channels,p};
  }
  function nextSteps(r){
    const check=contactInfo(r),s=plan(r.a);
    const slot=s.slot;
    const hint=slot?note(slotLabel(slot)+' · '+slot.staff,
      slot.minutes+' Min. frei · '+slot.need+' Min. geplant · '+s.material+' · unverbindlich'):note(s.reason,s.material);
    const call=isCall(r),wa=check.channels.wa,mail=check.channels.mail;
    const can=r.contactable&&!check.block&&!call;
    const extra=r.contactable?(check.block||(!call&&!wa&&!mail?'Kontaktangaben und Sperren prüfen':'')):'';
    return (r.stage==='final'?'':hint)+(extra?note(extra):'')+
      row((can&&(wa||mail)?btn('message',wa?'WhatsApp vorbereiten':'E-Mail vorbereiten',true):'')+
      btn('outcome',call?'Anrufergebnis':'Ergebnis',call||!can)+btn('week','+ 1 Woche'))+
      (call&&!check.block?'<p>'+h(r.k.mobile||r.k.telefon||'Telefonnummer prüfen')+'</p>':'');
  }
  function cardBody(r){
    const i=r.item;
    const details=i?note(r.reason+(r.due?' · '+date(r.due)+(r.time?' um '+r.time+' Uhr':''):''),
      ['Versandt am '+date(core.day(i.sentAt))+' · '+chName[i.channel],
        i.contacts?i.contacts+'× nachgefasst · zuletzt '+date(core.day(i.lastAt)):'',
        i.note,i.reason?reasons[i.reason]:''].filter(Boolean).join('\n')):'';
    let content='';
    const back=btn('back','Zurück');
    if(mode==='message')return messageEditor(r);
    if(mode==='outcome')content=row(back)+'<div class="fo-options">'+btn('won','Zugesagt',true)+btn('week','Bedenkzeit · 1 Woche')+
      btn('miss','Nicht erreicht')+btn('decline','Abgesagt')+btn('defer','Rückruf / Bedenkzeit')+
      (r.contactable&&!contactInfo(r).block?btn('called','Telefonisch nachgefasst'):'')+'</div>';
    else if(mode==='decline')content=select('reason','Absagegrund',{'':'Ohne Angabe',...Object.fromEntries(Object.entries(reasons).filter(([k])=>k!=='unknown'))})+
      row(back+btn('lost','Absage speichern',true));
    else if(mode==='defer')content='<div class="fo-options">'+field('day','Wieder melden am','date',i.due>=today()?i.due:plus(7),'min="'+today()+'"')+
      field('time','Rückruf um (optional)','time',i.time||'')+'</div><label class="fo-field">Gesprächsnotiz<textarea rows="2" maxlength="300" id="fo-note">'+h(i.note)+'</textarea></label>'+
      row(back+btn('save-defer','Wiedervorlage speichern',true));
    else if(!i||i.stale){
      content=r.amount&&r.k&&r.f&&r.a.status==='offerte'?note(i?'Neue Fassung':'Versand bestätigen','Nur nach tatsächlichem Versand oder persönlicher Übergabe. Die Frist beginnt heute.')+
        select('channel','Übermittelt per',chName)+
        select('vat','Übermittelter Betrag inkl. MwSt',Object.fromEntries([8.1,2.6,0].map(v=>[v,money(amount(r.a,v))+' · '+v+' %'])))+row(btn('sent','Als gesendet markieren',true)):note('Bitte zuerst Offerte, Betrag und Zuordnung prüfen.');
    }else if(i.pending)content=note('Bereits an die App übergeben','Versand zuerst in der App prüfen. Nur tatsächlich versandte Nachrichten im Kontaktverlauf bestätigen.')+row(btn('history','Kontaktverlauf prüfen',true));
    else if(r.group==='review')content=r.contactReview?row(btn('tires','Reifenverkauf prüfen')+btn('decline','Absage erfassen')):row(btn('approval','Freigabe prüfen'));
    else if(['won','lost'].includes(r.group)){
      if(r.group==='won'&&r.a.status==='offerte')content=note('Auftrag vorbereiten','Termin und Material prüfen. Erst beim Speichern wird ein Auftrag erstellt.');
      content+=row((r.group==='won'&&r.a.status==='offerte'?btn('convert','Auftrag vorbereiten',true):'')+
        (!i.decision&&r.a.status==='offerte'?btn('reopen','Wieder öffnen'):''));
    }else content=nextSteps(r);
    return details+content+(!mode?'<div class="fo-links">'+btn('job',r.a.status==='offerte'?'Offerte öffnen':'Auftrag öffnen')+
      (i?.canUndo&&undoId!==r.a.id?btn('undo','Rückgängig'):'')+'</div>':'');
  }
  function card(r){
    const open=focusId===r.a.id;
    const tag=isCall(r)&&r.group==='now'?'Rückruf '+(r.time||'heute'):r.group==='later'?date(r.due):r.reason;
    return '<section class="fo-entry" data-job="'+h(r.a.id)+'"><button type="button" class="fo-open" data-do="toggle" aria-expanded="'+open+'">'+
      '<span class="fo-name"><strong>'+h(r.name)+'</strong><span class="fo-sub">'+h(r.car)+'</span><span>'+h(r.work)+'</span></span>'+
      '<span class="fo-right">'+h(money(r.amount))+'<span class="fo-tag">'+h(tag)+'</span></span></button>'+
      (open?'<div class="fo-body">'+cardBody(r)+'</div>':'')+'</section>';
  }

  function analysis(){
    const s=core.stats(rows.filter(r=>r.item),month);
    const created=rows.filter(r=>core.day(r.a.createdAt)?.slice(0,7)===month).length;
    const pct=s.count?s.rate.toLocaleString('de-CH',{maximumFractionDigits:1})+' %':'–';
    const lines=[['Erfasst mit Erstelldatum',created],['Versandt',s.count],['Offertvolumen',money(s.volume)],['Zugesagt',s.won+' · '+pct],
      ['Davon nach bestätigter Nachfrage',money(s.recovered)],['Noch offen',money(s.open)],['Zu prüfen',s.review],['Abgesagt',s.lost]];
    const pairs=entries=>'<dl>'+entries.map(([k,v])=>'<dt>'+h(k)+'</dt><dd>'+h(v)+'</dd>').join('')+'</dl>';
    return '<section class="fo-panel">'+field('month','Monatsübersicht','month',month)+pairs(lines)+
      (s.lost?'<strong>Absagegründe</strong>'+pairs(Object.entries(s.reasons).map(([k,v])=>[reasons[k],v])):'')+
      '<p class="fo-sub">Ab Versand zählt die letzte bestätigte Fassung je Offerte im Versandmonat. Zusagen sind Offertwerte. Für «nach Nachfrage» müssen Kontakt und spätere Zusage zeitlich belegt sein.</p></section>';
  }
  function settings(){
    const s=data.settings;settingsRevision=s.revision;
    const input=(k,label)=>field(k,label,'number',s[k],'min="1" max="120" step="1" inputmode="numeric"');
    return '<section class="fo-panel">'+input('first','Erste Nachfrage · Arbeitstage ab Versand')+
      input('second','Zweite Nachfrage · Tage ab bestätigtem Kontakt')+input('close','Abschluss prüfen · Tage ab Versand')+
      '<p>Für alle offenen Offerten dieser Garage. Fälligkeiten am Wochenende und an hinterlegten Feiertagen rücken auf den nächsten Arbeitstag. Vereinbarte Rückrufe haben Vorrang.</p>'+
      row(btn('save-settings','Fristen speichern',true))+'</section>';
  }
  function messageEditor(r){
    const {channels,p}=contactInfo(r),slot=plan(r.a).slot;
    const garage=String(FIRMA.name||CURRENT_GARAGE?.name||'').trim();
    const options={customer:r.k,vehicle:r.f,job:r.a,profile:p,garage,stage:r.item.contacts?'second':r.stage};
    const original=core.message(options),withSlot=slot?core.message({...options,slot}):'';
    writing={slot,original,invite:withSlot.split('\n\n')[2],signature:original.split('\n\n').at(-1),
      rev:profiles['a:'+r.k.id]?.rev,channels,lang:['fr','it'].includes(p.messageLang)?p.messageLang:'de'};
    const labels=Object.fromEntries(Object.keys(channels).map(k=>[k,chName[k]+' · '+(k==='wa'?'+':'')+channels[k]]));
    return select('via','Nachricht vorbereiten',labels)+
      (slot?'<label class="fo-check"><input type="checkbox" id="fo-slot">Freien Termin anbieten · '+h(slotLabel(slot))+'</label>':'')+
      '<textarea id="fo-text" rows="8" maxlength="1800" aria-label="Nachricht">'+h(original)+'</textarea>'+
      (typeof getApiKey==='function'&&getApiKey()?'<div class="fo-links">'+btn('ai','Mit KI umformulieren')+'</div>':'')+
      '<label class="fo-check"><input type="checkbox" id="fo-check">Empfänger, Kontaktwunsch und Text geprüft</label>'+
      row(btn('back','Zurück')+btn('handoff',chName[Object.keys(channels)[0]]+' öffnen',true))+
      '<p class="fo-sub">Du sendest selbst. Bestätige den Versand erst danach.</p>';
  }
  function messageChanged(){
    const text=by('fo-text').value;
    if(by('fo-slot'))by('fo-slot').checked=text.includes(writing.invite);
    by('fo-check').checked=false;
    dialog.querySelector('[data-do=handoff]').disabled=true;
    edited=text!==writing.original&&text!==core.message({customer:current().k,vehicle:current().f,job:current().a,
      profile:profileOf(current()),garage:String(FIRMA.name||CURRENT_GARAGE?.name||'').trim(),
      stage:current().item.contacts?'second':current().stage,slot:writing.slot});
  }
  function toggleSlot(){
    const txt=by('fo-text'),w=writing;
    const base=txt.value.replace('\n\n'+w.invite,'').replace(w.invite,'');
    if(by('fo-slot').checked){
      if(JSON.stringify(w.slot)!==JSON.stringify(plan(current().a).slot)){by('fo-slot').checked=false;fail();}
      const idx=base.lastIndexOf(w.signature),at=idx>=0?idx:base.length;
      txt.value=[base.slice(0,at).trimEnd(),w.invite,base.slice(at)].filter(Boolean).join('\n\n');
    }else txt.value=base;
    messageChanged();
  }
  async function rewrite(d,r){
    // Nur allgemeine Anweisungen an die vorhandene KI. Keine Freitexte, Empfänger oder Fahrzeugdaten.
    const w=writing,field=by('fo-text'),before=field.value;
    const du=profileOf(r).tone==='du'&&r.k.vorname&&!r.k.firma;
    const result=await aiCall('Schreibe nur einen kurzen, höflichen Fragesatz in '+({de:'Schweizer Hochdeutsch',it:'Italienisch',fr:'Französisch'}[w.lang])+
      ' in der '+(du?'Du':'Sie')+'-Form. Frage, ob '+(r.item.contacts?'die Offerte noch aktuell ist':'zur Offerte noch Fragen offen sind')+
      '. Auto-Werkstatt. Keine weiteren Angaben, keine Namen, Beträge, Termine, Werbung, Anrede oder Grussformel.',{maxTokens:100});
    if(!active(d)||writing!==w||before!==field.value||!/^[^\d<>\n@]{8,200}\?$/.test(result))throw Error('ai');
    const blocks=before.split('\n\n');
    if(blocks[1]!==w.original.split('\n\n')[1])throw Error('ai');
    blocks[1]=result;field.value=blocks.join('\n\n');messageChanged();
  }
  function notice(text,undo=false){
    const n=by('fo-feedback');if(!n)return;
    n.hidden=!text;n.innerHTML='<span role="status">'+h(text)+'</span>'+(undo?btn('undo','Rückgängig'):'');
    if(text)n.scrollIntoView({block:'nearest'});
  }
  function render(msg=''){
    if(!active(dialog))return;
    const groups={now:'Heute',later:'Später',all:'Alle'};
    const tabs=Object.entries(groups).map(([k,v])=>'<button type="button" data-do="'+k+'" aria-pressed="'+(view===k)+'">'+v+
      (k==='all'?'':' <span>'+rows.filter(r=>r.group===k).length+'</span>')+'</button>').join('');
    const review=rows.filter(r=>r.group==='review').length;
    const list=view==='all'?rows:rows.filter(r=>r.group===view);
    const title=view==='stats'?'Monatsübersicht':view==='settings'?'Fristen':'Offerten nachfassen';
    const header='<header><div class="fo-title"><h2 id="fo-title">'+title+'</h2>'+btn('close','Schliessen')+'</div>'+
      '<div class="fo-tabs">'+tabs+'</div><div class="fo-links">'+btn('stats','Monatsübersicht')+btn('settings','Fristen')+btn('reload','Aktualisieren')+'</div></header>';
    const selected=view==='all'?'<div class="fo-search">'+select('filter','Auswahl',{'':'Alle Offerten',draft:'Versand offen',review:'Prüfen ('+review+')',won:'Zugesagt',lost:'Abgesagt',open:'Offen'})+
      field('search','Suche','search',filter,'placeholder="Kunde, Fahrzeug, Arbeit"')+'</div>':'';
    const warning=review&&view==='now'?'<div class="fo-links">'+btn('review',review+' zur Prüfung')+'</div>':'';
    const empty=view==='now'?'Heute ist keine Nachfrage fällig.':view==='later'?'Keine spätere Nachfrage geplant.':'Keine Offerten vorhanden.';
    dialog.innerHTML='<div class="fo-window">'+header+'<div id="fo-feedback" hidden></div>'+
      (view==='stats'?analysis():view==='settings'?settings():selected+warning+'<div id="fo-list">'+
      (list.length?list.map(card).join(''):'<div class="fo-empty">'+empty+'</div>')+'</div>')+'</div>';
    if(by('fo-vat'))by('fo-vat').value=String(ahVatDefault());
    if(by('fo-filter')){by('fo-filter').value=selection;applyFilter();}
    if(by('fo-check'))dialog.querySelector('[data-do=handoff]').disabled=true;
    if(msg)notice(msg,!!undoId);
    else dialog.querySelector('.fo-open[aria-expanded=true]')?.scrollIntoView({block:'nearest'});
  }
  let selection='',settingsRevision=0;
  function applyFilter(){
    filter=by('fo-search').value;selection=by('fo-filter').value;
    const q=filter.trim().toLocaleLowerCase('de-CH');
    const map=new Map(rows.map(r=>[r.a.id,r]));
    for(const node of dialog.querySelectorAll('.fo-entry')){
      const r=map.get(Number(node.dataset.job));
      node.hidden=!(selection===''||r.group===selection||selection==='open'&&['now','later'].includes(r.group))||
        ![r.name,r.car,r.work].join(' ').toLocaleLowerCase('de-CH').includes(q);
    }
  }
  function error(e){
    const msg=String(e?.message||'');
    if(/AH_QUOTE_INVALID/.test(msg))return 'Bitte Betrag, Datum und Eingaben prüfen.';
    if(msg==='popup')return 'Bitte das Öffnen von WhatsApp im Browser erlauben.';
    if(msg==='ai')return 'Dein Entwurf bleibt erhalten. Bitte die Formulierung von Hand prüfen.';
    if(/AH_CONTACT|Kontakt|Empfänger|Freigabe|Adresse|Zustimmung|Berechtigung|Übergabe|Anlass|gesperrt/.test(msg))
      return 'Kontaktprüfung fehlgeschlagen. Bitte Empfänger, Freigabe und bisherige Kontakte prüfen.';
    return 'Daten geändert oder Verbindung unterbrochen. Bitte aktualisieren und den Stand prüfen.';
  }
  async function refresh(d){
    await ahSyncRefresh();if(!active(d)||!ready())fail();
    const [next,store]=await Promise.all([rpc('list'),ahSyncRpc('ah_sales_read')]);
    if(!active(d)||!ready()||!store)fail();
    profiles=store;accept(next);rows=build(true);
  }
  async function open(id=null){
    if(!context()||busy||dialog&&!discard())return;
    close();selection='';month=today().slice(0,7);view='now';
    const d=dialog=document.createElement('dialog');
    d.id='fu-offerten';d.setAttribute('aria-labelledby','fo-title');
    d.innerHTML='<div class="fo-window"><div class="fo-empty" id="fo-title">Offerten laden …</div></div>';
    document.body.append(d);d.showModal();busy=true;
    d.oncancel=e=>{e.preventDefault();if(!busy&&discard())close();};
    d.onclose=()=>{if(d===dialog)close();};
    d.onclick=e=>{
      if(busy||!active(d))return;
      if(e.target===d){if(discard())close();return;}
      const b=e.target.closest('button[data-do]');
      if(b&&!b.disabled)void run(d,b.dataset.do,Number(b.closest('[data-job]')?.dataset.job)||null);
    };
    d.oninput=e=>{
      if(e.target.id==='fo-search')applyFilter();
      else if(e.target.id==='fo-text')messageChanged();
      else if(['fo-day','fo-time','fo-note','fo-first','fo-second','fo-close','fo-reason'].includes(e.target.id))edited=true;
    };
    d.onchange=e=>{
      try{
        const id=e.target.id;
        if(id==='fo-slot')toggleSlot();
        if(id==='fo-month'&&/^\d{4}-\d\d$/.test(e.target.value)){month=e.target.value;render();}
        if(id==='fo-filter')applyFilter();
        if(id==='fo-via'){d.querySelector('[data-do=handoff]').textContent=chName[e.target.value]+' öffnen';messageChanged();}
        if(id==='fo-check')d.querySelector('[data-do=handoff]').disabled=!e.target.checked||!by('fo-text').value.trim();
      }catch(err){notice(error(err));}
    };
    try{
      await refresh(d);
      if(!active(d))return;
      const r=rows.find(r=>r.a.id===id);
      if(id)view=r&&['now','later'].includes(r.group)?r.group:'all';
      focusId=r?.a.id||(!id&&rows.find(x=>x.group==='now')?.a.id)||null;
      render(id&&!r?'Diese Offerte ist nicht verfügbar.':'');
    }catch(e){
      if(active(d))d.innerHTML='<div class="fo-window"><div class="fo-panel"><h2 id="fo-title">Offerten nachfassen</h2>'+
        note(error(e))+row(btn('close','Schliessen')+btn('retry','Erneut laden',true))+'</div></div>';
    }finally{if(d===dialog)busy=false;}
  }
  function discard(){
    return !edited&&!handed||window.confirm(handed?'Versand noch nicht bestätigt. Ohne Versandvermerk schliessen?':'Ungespeicherte Eingabe verwerfen?');
  }

  function same(r,fresh){
    return fresh&&fresh.a.id===r.a.id&&fresh.a.kundeId===r.a.kundeId&&fresh.a.fahrzeugId===r.a.fahrzeugId&&
      fresh.item?.revision===r.item?.revision&&fresh.group===r.group&&fresh.stage===r.stage&&
      ahSyncEqual(ahApproval.basis(fresh.a),ahApproval.basis(r.a));
  }
  async function handoff(d,r){
    const ch=by('fo-via').value,text=by('fo-text').value.trim(),w=writing,dest=w.channels[ch];
    if(!text||text.length>1800||!by('fo-check').checked||!dest||handed)fail();
    const offered=by('fo-slot')?.checked;
    function check(){
      if(!active(d)||!ready()||ch!==by('fo-via').value||!by('fo-check').checked||by('fo-text').value.trim()!==text||offered!==by('fo-slot')?.checked)fail();
      const fresh=current();
      if(!same(r,fresh)||!fresh.contactable||isCall(fresh)||w.rev!==profiles['a:'+r.k.id]?.rev||
        !ahSyncEqual(r.k,fresh.k)||!ahSyncEqual(r.f,fresh.f))fail();
      const info=contactInfo(fresh);
      if(info.block||info.channels[ch]!==dest||offered&&!ahSyncEqual(w.slot,plan(fresh.a).slot))fail();
    }
    let popup;
    try{
      if(ch==='wa'){
        popup=window.open('about:blank','_blank');
        if(!popup)throw Error('popup');
        popup.opener=null;
      }
      await refresh(d);check();
      const subject={de:'Rückfrage zur Offerte',it:'Preventivo',fr:'Votre devis'}[w.lang];
      const ticket=await ahContact.handoff({purpose:'job_message',topic:'quote_followup',customer:r.k.id,vehicle:r.f.id,
        job:r.a.id,channel:ch,language:w.lang,text,subject,profileKey:'a:'+r.k.id},{reviewed:true,expectedDest:dest});
      await refresh(d);
      const claimed=current();
      if(!claimed?.item?.pending||claimed.item.pendingId&&claimed.item.pendingId!==ticket?.id)fail();
      // Das soeben exklusiv beanspruchte Ticket darf nur sein ursprüngliches Angebot öffnen.
      const status=core.classify(claimed.item,claimed.a,today(),data.settings,day=>!!getSchweizFeiertage(Number(day.slice(0,4)))[day]);
      Object.assign(claimed,status);
      check();
      if(!ticket||ticket.dest!==dest||ticket.text!==text||ticket.channel!==ch)fail();
      if(popup){
        if(popup.closed)fail();
        popup.location.replace('https://wa.me/'+dest+'?text='+encodeURIComponent(text));
        popup=null;
      }else window.location.href='mailto:'+dest+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(text);
      handed={ticket,job:r.a.id};edited=false;
      d.querySelector('.fo-body').innerHTML=note(chName[ch]+' geöffnet','Erst bestätigen, wenn Du die Nachricht selbst gesendet hast.')+
        row(btn('close','Offen lassen')+btn('confirm','Als gesendet markieren',true));
    }catch(e){popup?.close();throw e;}
  }
  async function run(d,act,id){
    const r=act==='undo'?rows.find(x=>x.a.id===(id||undoId)):current();
    if(['close','retry','reload','now','later','all','review','stats','settings','toggle','back','job','convert','approval','undo'].includes(act)){
      if(!discard())return;
      handed=writing=null;edited=false;
    }
    if(act==='close'){close();return;}
    if(act==='retry'||act==='reload'){await open();return;}
    if(['now','later','all','settings','stats','review'].includes(act)){
      view=act==='review'?'all':act;selection=act==='review'?'review':'';filter='';mode='';focusId=null;render();d.scrollTop=0;return;
    }
    if(act==='toggle'){focusId=focusId===id?null:id;mode='';render();return;}
    if(['back','message','outcome','defer','decline'].includes(act)){
      mode=act==='back'?'':act;render();return;
    }
    busy=true;d.setAttribute('aria-busy','true');
    try{
      if(!ready())fail();
      if(act==='ai'){await rewrite(d,r);return;}
      if(act==='handoff'){await handoff(d,r);return;}
      if(act==='history'){close();void ahContact.open(r.item.pendingId?{ids:[r.item.pendingId]}:{});return;}
      if(act==='tires'){close();void openReifenVerkaufsliste();return;}
      if(act==='job'||act==='convert'||act==='approval'){
        await refresh(d);
        if(!active(d)||!same(r,current()))fail();
        const a=current().a;
        if(act==='convert'&&(current().group!=='won'||a.status!=='offerte'))fail();
        close();
        if(act==='approval'){void ahApproval.open(a.id);return;}
        if(act==='job'){ahSheet.open(a.id);return;}
        ahSheet.close();openModal('auftrag',a.id);
        setVal('a-status','offen');aeShowPane('plan');
        showToast('Termin und Material prüfen. Der Auftrag ist noch nicht gespeichert.','info');return;
      }
      let action=act,values,msg='';
      if(act==='save-settings'){
        values={revision:settingsRevision};
        for(const k of ['first','second','close'])values[k]=Number(by('fo-'+k).value);
        if(['first','second','close'].some(k=>!Number.isInteger(values[k])||values[k]<1||values[k]>120)||values.close<=values.first){
          notice('Bitte 1 bis 120 Tage wählen. Der Abschluss muss nach der ersten Nachfrage liegen.');return;
        }
        action='settings';msg='Fristen für diese Garage gespeichert.';
      }else{
        if(!r||id&&id!==r.a.id)fail();
        values=ids(r.a,r.item);
        switch(act){
          case 'sent':values=sending(r.a,r.item,by('fo-channel').value,amount(r.a,Number(by('fo-vat').value)));msg='Versand vermerkt.';break;
          case 'save-defer':
          case 'week':
          case 'miss':{
            action='defer';
            const due=act==='save-defer'?by('fo-day').value:act==='week'?plus(7,r.due>today()?r.due:today()):plus(1);
            if(!due||due<today()){notice('Bitte heute oder ein späteres Datum wählen.');return;}
            values.due=due;
            if(act==='save-defer'){values.time=by('fo-time').value;values.note=by('fo-note').value.trim();}
            if(act==='miss')values.note=('Telefonisch nicht erreicht. '+(r.item.note||'').replace(/^Telefonisch nicht erreicht\.\s*/,'' )).slice(0,300);
            if(act==='week'&&r.item.time)values.time=r.item.time;
            msg=act==='miss'?'Nicht erreicht.':'Wiedervorlage gespeichert.';break;
          }
          case 'won':msg='Zusage erfasst. Auftrag unter «Alle» vorbereiten.';break;
          case 'lost':values.reason=by('fo-reason').value;msg='Absage erfasst.';break;
          case 'reopen':msg='Offerte wieder geöffnet.';break;
          case 'undo':msg='Eintrag rückgängig gemacht.';break;
          case 'called':
            await refresh(d);
            if(!same(r,current())||!current().contactable||contactInfo(current()).block)fail();
            action='contact';values.channel='phone';msg='Telefonische Nachfrage vermerkt.';break;
          case 'confirm':{
            if(!handed||handed.job!==r.a.id)fail();
            const record=handed;
            if(!record.confirmed){await ahContact.confirm(record.ticket);record.confirmed=true;}
            if(!active(d)||record!==handed)fail();
            action='confirmed';msg='Nachfrage bestätigt.';break;
          }
          default:fail();
        }
      }
      const next=action==='confirmed'?await rpc('list'):await rpc(action,values);
      if(!active(d))return;
      accept(next);rows=build(true);
      const result=r&&rows.find(x=>x.a.id===r.a.id);
      undoId=result?.item?.canUndo&&['defer','won','lost','reopen'].includes(action)?r.a.id:null;
      if(action==='confirmed'&&result?.item?.contacts!==r.item.contacts+1)msg='Versand im Kontaktverlauf bestätigt. Offerte hat sich inzwischen geändert. Bitte prüfen.';
      if(result?.due)msg+=' '+result.reason+' · '+date(result.due)+(result.time?' um '+result.time+' Uhr':'')+'.';
      if(action==='won'&&result?.group==='won')msg='Zusage erfasst. Auftrag kann vorbereitet werden.';
      mode='';focusId=null;edited=false;handed=writing=null;
      render(msg);
      if(action==='won'&&result?.group==='won'){
        const b=document.createElement('button');b.type='button';b.textContent='Auftrag vorbereiten';
        b.onclick=()=>{focusId=result.a.id;void run(d,'convert',focusId);};by('fo-feedback').append(b);
      }
    }catch(e){
      if(active(d))notice(handed?.confirmed?'Kontakt bereits bestätigt. Bitte den Offertenstand prüfen und die Nachricht nicht nochmals senden.':error(e));
    }finally{if(dialog===d){busy=false;d.removeAttribute('aria-busy');}}
  }
  globalThis.ahQuotes={open,sync,reset,allowed,sent,owns};
  by('fo-access').onclick=()=>void open();
  setInterval(()=>{if(owner&&owner!==scope())reset();},500);
})();
