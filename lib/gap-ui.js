// Freie Werkstattzeiten. Bis zur ausdrücklichen Aktion bleibt die Liste rein lesend.
(() => {
  'use strict';
  const el=id=>document.getElementById('gap-'+id);
  const h=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const now=()=>garageClock(new Date(ahSyncNow()));
  const plus=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+86400000*n).toISOString().slice(0,10);
  const dayName=d=>new Date(d+'T12:00:00Z').toLocaleDateString('de-CH',{weekday:'long',day:'numeric',month:'short',timeZone:'Europe/Zurich'});
  const duration=m=>[m>=60?Math.floor(m/60)+' Std.':'',m%60?m%60+' Min.':''].filter(Boolean).join(' ');
  const time=s=>s.start+'–'+s.end+' Uhr';
  const ident=s=>s?JSON.stringify([s.day,s.start,s.end,s.staff]):'';
  const btn=(id,label,cls='',attrs='')=>'<button type="button" data-gap="'+id+'" class="'+cls+'" '+attrs+'>'+h(label)+'</button>';
  const allowed=()=>{try{return ahSettings.manager()&&ahSales.allowed()&&!_mechMode&&CURRENT_PROFILE?.aktiv===true&&
    AH_SYNC.phase==='ready'&&AH_SYNC.actor===CURRENT_USER?.id&&AH_SYNC.garage===String(CURRENT_PROFILE?.garage_id);}catch{return false;}};
  const scope=()=>allowed()?JSON.stringify([AH_SYNC.garage,AH_SYNC.actor,AH_SYNC.epoch,ahStorage.live]):'';
  const ready=()=>allowed()&&!AH_SYNC.error&&!AH_SYNC.conflict&&!AH_SYNC.storageError&&!AH_SYNC.outbox.length&&
    ahShared.ready&&!ahShared.busy&&!ahShared.unreviewed&&!ahShared.checkLocal('capacity')&&navigator.onLine!==false;
  let state=null,owner='',timer=0,version=0,last=0,notice=0;
  const current=s=>s===state&&s?.d?.open&&s.owner===scope();
  const stale=()=>{throw Error('Der Stand hat sich geändert. Bitte Vorschläge neu laden.');};
  const isSame=(a,b)=>!!a&&!!b&&a.key===b.key&&a.customerId===b.customerId&&a.vehicleId===b.vehicleId;
  const profile=(p,id)=>p['a:'+id]||{rev:0,data:{}};
  const client=c=>db.kunden.find(k=>k.id===c.customerId);
  const car=c=>db.fahrzeuge.find(f=>f.id===c.vehicleId);
  function name(c){
    const k=client(c),f=car(c);
    return [k?.firma||[k?.vorname,k?.nachname].filter(Boolean).join(' ')||'Kunde prüfen',
      [f?.marke,f?.modell,f?.kennzeichen].filter(Boolean).join(' ')];
  }
  function close(s=state){
    if(!s||s!==state)return;
    state=null;s.d.close();s.d.remove();
  }
  function hideTile(){
    el('tile').hidden=true;el('tile').replaceChildren();el('tile').onclick=null;
  }
  function clearNotice(){notice++;el('cancel')?.remove();}
  function reset(){
    owner='';version++;last=0;clearTimeout(timer);close();hideTile();clearNotice();
    el('access').hidden=true;
  }
  function context(){
    const key=scope();
    if(!key){reset();return false;}
    if(owner!==key){reset();owner=key;}
    el('access').hidden=false;return true;
  }
  function tile(group){
    if(!group?.rows.length){hideTile();return;}
    const node=el('tile'),s=group.slot,n=group.rows.length;
    node.innerHTML='<button type="button" data-gap="open"><span class="gap-clock" aria-hidden="true">'+
      '<svg width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.75" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/></svg></span>'+
      '<span><b>'+h(dayName(s.day))+' · '+duration(s.minutes)+' frei</b><small>'+h(s.staff)+' · '+time(s)+'</small></span>'+
      '<span class="gap-link">'+n+(n===1?' Vorschlag':' Vorschläge')+' anzeigen ›</span></button>';
    node.hidden=false;node.onclick=()=>void open(s);
  }
  // Alle Quellen gehören zur selben Garage und zur jeweils aktiven Betriebsart.
  async function read(force,valid){
    if(force){
      if(!allowed()||!valid()||AH_SYNC.conflict||AH_SYNC.outbox.length)stale();
      await ahSyncRefresh();
      if(!valid())stale();
      await ahCost.refresh();
    }
    if(!ready()||!valid())stale();
    const rev=AH_SYNC.revision,garage=AH_SYNC.garage,actor=AH_SYNC.actor;
    const [contacts,profiles,quotes]=await Promise.all([ahContact.sync(force),ahSyncRpc('ah_sales_read'),
      ahSyncRpc('ah_quote_followups',{p_garage:garage,p_actor:actor,p_action:'list',p_data:{}})]);
    if(!valid()||!ready()||rev!==AH_SYNC.revision||!profiles||!Array.isArray(contacts?.proposals)||
       !Array.isArray(quotes?.items)||quotes.garage!==garage||!quotes.settings)stale();
    const clock=now(),list=ahGapMatches.collect(clock.day,{profiles,contacts,quotes});
    const rows=list.filter(c=>!(profile(profiles,c.customerId).data?.gapPauseUntil>clock.day));
    return {clock,rows,profiles,contacts};
  }
  function groups(data,wanted,omit,one=false){
    const {clock,rows}=data,cache=new Map(),fits=ahGapSlots.matcher(clock),out=[];
    if(!rows.length&&!wanted)return out;
    for(const slot of ahGapSlots.list(clock)){
      const key=slot.day+'-'+slot.minutes;
      if(!cache.has(key))cache.set(key,ahGapMatches.rank(rows,slot));
      const customers=new Set(),selected=[];
      for(const c of cache.get(key)){
        if(c.customerId===omit||customers.has(c.customerId)||!fits(slot,c))continue;
        customers.add(c.customerId);selected.push(c);
        if(selected.length===5)break;
      }
      if(selected.length||ident(slot)===ident(wanted))out.push({slot,rows:selected});
      if(one&&out.length)break;
    }
    return out;
  }
  async function sync(force=false){
    if(!context()||state||document.hidden)return;
    if(!ready()){hideTile();last=0;return;}
    if(!force&&Date.now()-last<55000)return;
    last=Date.now();
    const id=++version,token=owner,live=()=>id===version&&scope()===token&&!state;
    try{
      if(!Object.keys(loadMechKap()).length){hideTile();return;}
      const data=await read(false,live);
      if(live())tile(groups(data,null,null,true)[0]);
    }catch{if(live()){hideTile();last=0;}}
  }
  function changed(){
    version++;last=0;hideTile();clearTimeout(timer);
    if(!state&&el('tile').closest('.page.active'))timer=setTimeout(()=>void sync(),700);
  }
  function cancelled(a){return !a||a.geloescht||a.status==='storniert'||!a.datum;}
  function afterSave(operations,saved){
    if(!allowed()||!Array.isArray(operations))return;
    const removed=operations.filter(op=>op.kind==='auftraege'&&['geplant','offen'].includes(op.before?.status)&&
      !cancelled(op.before)&&!op.before.abgeholtAm&&cancelled(op.after));
    if(!removed.length)return;
    clearNotice();
    const token=scope(),seq=notice;
    void saved.then(()=>{
      if(seq!==notice||state||scope()!==token||!ready())return;
      const slots=ahGapSlots.list();
      for(const {before} of removed){
        if(!cancelled(db.auftraege.find(a=>a.id===before.id)))continue;
        const slot=ahGapSlots.freed(before,slots);
        if(!slot)continue;
        const revision=AH_SYNC.revision,capacity=ahShared.rev('capacity');
        const bar=document.createElement('aside');
        bar.id='gap-cancel';bar.setAttribute('role','status');
        bar.innerHTML='<div><b>'+h(dayName(slot.day))+' · '+duration(slot.minutes)+' frei</b>'+
          '<p>'+h(slot.staff)+' · '+time(slot)+'</p>Soll Autohelfer passende Kunden suchen?</div>'+
          '<div>'+btn('open','Kunden suchen','gap-primary')+btn('dismiss','Schliessen')+'</div>';
        document.body.append(bar);
        bar.onclick=e=>{
          const button=e.target.closest('button');if(!button)return;
          clearNotice();
          if(button.dataset.gap==='open'&&scope()===token)void open(slot,before.kundeId);
        };
        const check=setInterval(()=>{
          if(!bar.isConnected){clearInterval(check);return;}
          if(scope()!==token||!cancelled(db.auftraege.find(a=>a.id===before.id))||!ready()||
             AH_SYNC.revision!==revision||ahShared.rev('capacity')!==capacity)clearNotice();
        },500);
        setTimeout(()=>{if(bar.isConnected)clearNotice();},60000);
        break;
      }
    }).catch(()=>{});
  }

  function display(c){
    const [customer,vehicle]=name(c);
    const amount=Number.isSafeInteger(c.amount)&&c.amount>0?'Offerte CHF '+(c.amount/100).toLocaleString('de-CH',{maximumFractionDigits:2})+' inkl. MwSt.':'';
    const margin=Number.isFinite(c.margin)?'Marge '+c.margin.toLocaleString('de-CH',{maximumFractionDigits:1})+' %':'';
    return '<div class="gap-head"><b>'+h(customer)+'</b><span>'+(c.estimated?'ca. ':'')+duration(c.minutes)+'</span></div>'+
      '<div class="gap-muted">'+h(vehicle)+'</div><div class="gap-job">'+h(c.title)+'</div>'+
      '<div>'+h(c.reason)+'</div><div class="gap-muted">'+h(c.material)+'</div>'+
      (amount||margin?'<div class="gap-money">'+h([amount,margin].filter(Boolean).join(' · '))+'</div>':'');
  }
  function enrich(c,data){return {...c,profiles:data.profiles,contacts:data.contacts};}
  const fingerprint=(c,p)=>JSON.stringify([c.key,c.customerId,c.vehicleId,c.order?.id,c.order?.status,c.kind,c.minutes,
    c.check,c.review,c.accepted,c.material,c.reason,c.title,c.due,c.proposalId,c.amount,c.margin,c.setId,name(c),
    c.dueId,c.axis,c.quoteRevision,car(c)?.vin,c.order?.updatedAt,c.order?ahApproval.basis(c.order):null,
    c.kind==='tire'||c.order?.reifenOfferte?ahShared.rev('tires'):null,
    profile(c.profiles,c.customerId).rev,p.text,p.phone,p.wa]);
  function choice(row,slot,data){
    const c=enrich(row,data),p=ahGapActions.preview(c,slot);
    return {c,p,id:fingerprint(c,p)};
  }
  function card({c,p},i){
    return '<article data-i="'+i+'">'+display(c)+'<div class="gap-buttons">'+
      btn('wa','WhatsApp','',!p.wa||c.review?'disabled':'')+btn('call','Anrufen','',!p.phone||c.review?'disabled':'')+
      btn('book','Termin vereinbaren','gap-primary',c.review?'disabled':'')+btn('later','Später')+'</div>'+
      (c.review?'<div class="gap-muted">Vor einem Terminvorschlag Material klären.</div>'+btn('job','Offerte prüfen'):
      !p.wa&&p.blocked?'<div class="gap-muted">'+h(p.blocked)+'</div>':'')+'</article>';
  }
  function detail(s){
    const {c,p}=s.selected,mode=s.mode;
    const check=(id,text)=>'<label class="gap-check"><input type="checkbox" id="gap-'+id+'">'+text+'</label>';
    const slot=s.slot;
    let out='<article>'+display(c)+'<div class="gap-when">'+h(dayName(slot.day))+' · '+slot.start+' Uhr · '+h(slot.staff)+'</div>';
    if(mode==='later'){
      out+='<p>Bis wann soll dieser Kunde bei «Werkstatt füllen» für alle in der Garage zurückgestellt werden?</p>'+
        btn('tomorrow','Bis morgen')+btn('week','Eine Woche');
    }else if(mode==='sent'){
      out+='<p>WhatsApp wurde geöffnet. Bestätige den Versand nur, wenn Du die Nachricht tatsächlich gesendet hast.</p>'+
        btn('confirm','Versand bestätigen','gap-primary')+btn('history','Kontaktprüfung öffnen');
    }else if(mode==='called'){
      out+='<p>Hast Du den Kunden erreicht? Erst die Bestätigung trägt das Gespräch im Kontaktverlauf ein.</p>'+
        btn('reached','Gespräch bestätigen','gap-primary')+btn('later','Später');
    }else{
      if(mode==='wa'){
        out+='<div class="gap-job">WhatsApp · '+h(p.wa)+'</div>'+
          '<label>Nachricht<textarea id="gap-text" rows="9" maxlength="1800">'+h(p.text)+'</textarea></label>'+
          check('reviewed','Empfänger, Kontaktwunsch und Nachricht geprüft');
      }
      if(mode==='call')out+='<p>Telefon · '+h(p.phone)+'</p>';
      if(mode==='book')out+='<p>Autohelfer füllt den Termin vor. Erst das Speichern im Formular übernimmt die Planung.</p>';
      if(c.check)out+=check('material','Arbeitsdauer und Material für diesen Termin geprüft');
      const label={wa:'WhatsApp öffnen',call:'Telefon öffnen',book:'Termin vorbereiten'}[mode];
      out+=btn('go',label,'gap-primary','disabled');
    }
    return out+'</article>'+btn('back','Zurück');
  }
  function feedback(s,text){
    if(!current(s))return;
    const node=el('feedback');node.textContent=text;node.hidden=!text;
    if(text)node.scrollIntoView({block:'nearest'});
  }
  function controls(s){
    if(!current(s))return;
    el('content').inert=s.busy;
    const go=s.d.querySelector('[data-gap="go"]');
    if(go)go.disabled=s.busy||['material','reviewed'].some(id=>el(id)&&!el(id).checked)||!!el('text')&&!el('text').value.trim();
  }
  function paint(s,info=''){
    if(!current(s))return;
    const index=s.groups.findIndex(g=>ident(g.slot)===ident(s.slot));
    const group=s.groups[index];
    let html='';
    if(s.mode)html=detail(s);
    else if(!group){
      html='<p>Für die nächsten 14 Tage gibt es aktuell keine passenden Vorschläge. Arbeitspläne, Belegung und fällige Arbeiten prüfen.</p>';
    }else{
      const slot=s.slot;
      s.choices=group.rows.map(c=>choice(c,slot,s.data));
      html='<label>Freie Zeit · nächste 14 Tage<select id="gap-choice">'+s.groups.map(({slot:t},i)=>
        '<option value="'+i+'" '+(i===index?'selected':'')+'>'+h(dayName(t.day)+' · '+time(t)+' · '+t.staff)+'</option>').join('')+'</select></label>'+
        '<div class="gap-when"><b>'+h(dayName(slot.day))+' · '+duration(slot.minutes)+' frei</b><br>'+h(slot.staff)+' · '+time(slot)+'</div>'+
        (!s.choices.length?'<p>Für diese Zeit passt im Moment kein Kunde.</p>':
          '<div class="gap-muted">Bis zu fünf Alternativen für denselben Zeitraum. Noch kein Termin reserviert.</div>'+s.choices.map(card).join(''));
    }
    el('content').innerHTML=html;
    s.d.scrollTop=0;feedback(s,info);controls(s);
  }
  function discard(s){
    return !s.dirty||window.confirm('Die Änderungen am Nachrichtentext verwerfen?');
  }
  function release(s){
    close(s);changed();
  }
  async function load(s,wanted,info=''){
    s.busy=true;s.mode='';s.ticket=s.selected=null;s.dirty=false;
    el('content').textContent='Arbeitspläne und Kundenkontakte prüfen …';controls(s);feedback(s,'');
    try{
      const data=await read(true,()=>current(s));
      if(!current(s))return;
      s.data=data;s.groups=groups(data,wanted,s.omit);
      const found=s.groups.find(g=>ident(g.slot)===ident(wanted));
      s.slot=(found||s.groups[0])?.slot;
      if(wanted&&!found&&!info)info='Das gewählte Zeitfenster ist nicht mehr frei. Bitte die aktuelle Auswahl prüfen.';
      paint(s,info);
    }catch{
      if(current(s)){
        el('content').textContent='Kalender und Kundendaten konnten nicht vollständig geprüft werden. Bitte aktualisieren.';
        feedback(s,info);
      }
    }finally{s.busy=false;controls(s);}
  }
  async function fresh(s){
    const {slot,selected}=s;
    const valid=()=>current(s)&&s.selected===selected;
    const data=await read(true,valid);
    if(!valid())stale();
    const c=ahGapMatches.rank(data.rows,slot).find(x=>isSame(x,selected.c));
    if(!c||!ahGapSlots.fits(slot,c))stale();
    const next=choice(c,slot,data);
    if(next.id!==selected.id)stale();
    return next.c;
  }
  async function pause(s,days,reached){
    const c=await fresh(s),key='a:'+c.customerId,old=profile(c.profiles,c.customerId);
    if(reached&&c.kind==='quote'&&!c.accepted){
      if(!current(s)||!ready()||!c.order||!Number.isSafeInteger(c.quoteRevision))stale();
      const result=await ahSyncRpc('ah_quote_followups',{p_garage:AH_SYNC.garage,p_actor:AH_SYNC.actor,
        p_request_id:ahSyncUuid(),p_action:'contact',p_data:{job:c.order.id,customer:c.customerId,
        vehicle:c.vehicleId,revision:c.quoteRevision,channel:'phone'}});
      if(!current(s)||result?.garage!==AH_SYNC.garage||
         !result.items?.some(i=>i.job===c.order.id&&i.revision>c.quoteRevision))stale();
      void globalThis.ahQuotes?.sync(true);
      return await load(s,s.slot,'Telefonische Nachfrage bei der Offerte bestätigt.');
    }
    const data={...old.data,gapPauseUntil:plus(now().day,days)};
    if(reached){
      if(data.log&&!Array.isArray(data.log))stale();
      const item={at:new Date(ahSyncNow()).toISOString(),ch:'phone',topic:'Werkstatt · '+c.title.slice(0,80),vehicle:c.vehicleId};
      data.log=[item,...(data.log||[])].slice(0,30);
    }
    if(!current(s)||!ready())stale();
    const saved=await ahSyncRpc('ah_sales_save',{p_key:key,p_rev:old.rev,p_data:data});
    if(!current(s)||saved?.rev!==old.rev+1)stale();
    await load(s,s.slot,reached?'Telefongespräch bestätigt.':'Zurückgestellt bis '+formatDateDE(data.gapPauseUntil)+'.');
  }
  async function click(s,b){
    if(!current(s)||s.busy||b.disabled)return;
    const a=b.dataset.gap;
    if(['close','back','reload'].includes(a)&&!discard(s))return;
    if(a==='close')return release(s);
    if(a==='reload'||a==='back'&&s.ticket)return load(s,s.slot);
    if(a==='back'){s.mode='';s.selected=null;s.dirty=false;return paint(s);}
    s.busy=true;controls(s);feedback(s,'');
    try{
      const card=b.closest('[data-i]');
      if(card)s.selected=s.choices[Number(card.dataset.i)];
      const {c,p}=s.selected,slot=s.slot;
      if(['wa','call','book','later'].includes(a)){
        if(a!=='later'&&(c.review||a==='wa'&&!p.wa||a==='call'&&!p.phone))stale();
        s.mode=a;s.dirty=false;paint(s);return;
      }
      if(a==='history'){release(s);return void ahContact.open({ids:[s.ticket.id],title:'Versand prüfen'});}
      if(a==='confirm'){
        await ahGapActions.confirm(s.ticket);
        if(current(s))await load(s,s.slot,'WhatsApp-Kontakt bestätigt.');
        return;
      }
      if(a==='tomorrow'||a==='week'||a==='reached')return await pause(s,a==='tomorrow'?1:7,a==='reached');
      if(a==='job'){
        const next=await fresh(s);
        if(!next.order||!next.review)stale();
        if(document.querySelector('#modal-auftrag.open,#schnelltermin-overlay.open'))
          throw Error('Bitte zuerst den offenen Termin oder Auftrag abschliessen.');
        release(s);ahSheet.close();openModal('auftrag',next.order.id);return;
      }
      if(a!=='go'||c.review||c.check&&!el('material')?.checked)return;
      if(s.mode==='wa'){
        const text=el('text').value.trim(),reviewed=el('reviewed').checked;
        const valid=()=>current(s)&&ready()&&s.selected.c===c&&s.mode==='wa'&&
          el('reviewed').checked&&(!c.check||el('material').checked)&&el('text').value.trim()===text;
        const ticket=await ahGapActions.whatsapp(c,slot,{reviewed,text,expectedDest:p.wa,valid,refresh:()=>fresh(s)});
        if(!current(s))return;
        s.ticket=ticket;s.dirty=false;s.mode='sent';paint(s);
      }else{
        const next=await fresh(s);
        if(!current(s))return;
        if(s.mode==='book')ahGapActions.book(next,slot,()=>release(s));
        if(s.mode==='call'&&ahGapActions.call(next,slot,p.phone)){s.mode='called';paint(s);}
      }
    }catch(e){
      const text=/^(Bitte |Empfänger|Kunde,|Kontakt|Übergabe|Der Stand|Telefon|WhatsApp)/.test(e.message||'')?e.message:
        'Die Aktion konnte nicht bestätigt werden. Stand und Kontaktverlauf prüfen und neu laden.';
      if(current(s))feedback(s,text);else if(s.owner===scope())showToast(text,'warning');
    }finally{s.busy=false;controls(s);}
  }
  async function open(wanted=null,omit=null){
    if(!context()||state)return;
    version++;clearNotice();
    const d=document.createElement('dialog');
    const s=state={d,owner,omit,busy:false,mode:'',dirty:false};
    d.id='gap-dialog';d.setAttribute('aria-labelledby','gap-title');
    d.innerHTML='<header><h2 id="gap-title">Werkstatt füllen</h2>'+btn('close','Schliessen')+'</header>'+
      '<div id="gap-content"></div><p id="gap-feedback" role="status" hidden></p><footer>'+btn('reload','Aktualisieren')+'</footer>';
    document.body.append(d);d.showModal();
    d.oncancel=e=>{e.preventDefault();if(!s.busy&&discard(s))release(s);};
    d.onclose=()=>{if(state===s)release(s);};
    d.onclick=e=>{
      const b=e.target.closest('button[data-gap]');
      if(b)void click(s,b);
      else if(e.target===d&&!s.busy&&discard(s)){
        const r=d.getBoundingClientRect();
        if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)release(s);
      }
    };
    d.oninput=e=>{
      if(!current(s))return;
      if(e.target===el('text')){s.dirty=true;el('reviewed').checked=false;}
      controls(s);
    };
    d.onchange=e=>{
      if(s.busy||!current(s)||e.target!==el('choice'))return;
      s.slot=s.groups[Number(e.target.value)].slot;paint(s);
    };
    await load(s,wanted);
  }
  el('access').onclick=()=>void open();
  setInterval(()=>{if(owner&&owner!==scope())reset();},500);
  globalThis.ahGaps={allowed,sync,open,afterSave,changed,reset};
})();
