// Fahrzeugausweise bleiben nur während des Dialogs im Speicher. Keine Bilder im CRM-Cache.
(() => {
  'use strict';
  const labels={
    vehicle:{kennzeichen:'Kontrollschild',marke:'Marke',modell:'Modell',versicherung:'Versicherung · Feld 09',
      vin:'Fahrgestellnummer',stammnummer:'Stammnummer',typengenehmigung:'Typengenehmigung',
      erstzulassung:'Erstzulassung',leistung:'Leistung in kW',typ:'Typ',treibstoff:'Treibstoff / Antrieb'},
    customer:{vorname:'Vorname',nachname:'Nachname',firma:'Firma',strasse:'Strasse',plz:'PLZ',ort:'Ort',geburtsdatum:'Geburtsdatum'}
  };
  const formats={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf'};
  const name=c=>c?.firma||[c?.vorname,c?.nachname].filter(Boolean).join(' ')||'Ohne Namen';
  const label=(k,r)=>k==='vehicle'?[r.kennzeichen,r.marke,r.modell,r.vin?.slice(-6)].filter(Boolean).join(' · '):
    [name(r),r.strasse,r.ort,r.geburtsdatum].filter(Boolean).join(' · ');
  const rows=(s,k)=>s.source[k==='vehicle'?'fahrzeuge':'kunden'];
  const pick=(s,k)=>rows(s,k).find(r=>r.id===s[k+'Id']);
  const active=r=>r&&!r.geloescht&&r.status!=='inaktiv';
  const allowed=()=>{try{return ahSettings.manager()&&CURRENT_PROFILE?.aktiv===true&&!_mechMode;}catch{return false;}};
  const scope=()=>allowed()?JSON.stringify([AH_SYNC.garage,AH_SYNC.actor,AH_SYNC.epoch,ahStorage.live]):'';
  const get=(s,id)=>s.d.querySelector('#reg-'+id);
  const btn=(id,title,primary=false)=>'<button data-reg="'+id+'" type="button"'+(primary?' class="reg-primary"':'')+'>'+esc(title)+'</button>';
  const isCurrent=s=>s===state&&s.d.open&&s.owner===scope();
  const ok=s=>{if(!isCurrent(s))throw Error('AH_SESSION_CHANGED');};
  const error=message=>{throw Object.assign(Error(message),{code:'UI'});};
  let state=null;
  function message(e){
    if(['INVALID','PLATE','CUSTOMER','OWNER','UI'].includes(e?.code))return e.message;
    const m=String(e?.message);
    if(/PAIR|EXPIRED/.test(m))return 'Code nicht verfügbar. Konto und Betriebsart prüfen oder am PC einen neuen Code anfordern.';
    if(/CONFLICT|IDENTITY/.test(m))return 'Zuordnung oder gespeicherte Daten stimmen nicht mehr überein. Bitte den Abgleich erneuern.';
    if(/ADMIN|SESSION|42501/.test(m))return 'Bitte mit einem berechtigten Konto im selben Betrieb anmelden.';
    if(/REG_FILE/.test(m))return 'Die Datei konnte nicht geprüft werden. Bitte ein anderes Bild auswählen.';
    return 'Verbindung oder Datei prüfen und nochmals versuchen.';
  }
  function notice(s,msg=''){
    if(!isCurrent(s))return;
    get(s,'alert').textContent=msg;get(s,'alert').hidden=!msg;
  }
  function view(s,title,body,foot=''){
    ok(s);
    get(s,'title').textContent=title;
    get(s,'body').innerHTML=body;
    get(s,'foot').innerHTML=foot;get(s,'foot').hidden=!foot;
    get(s,'body').scrollTop=0;
    notice(s);
  }
  async function rpc(s,action,data={},request=null){
    ok(s);
    const res=await ahSyncRpc('ah_registration',{p_garage:AH_SYNC.garage,p_actor:AH_SYNC.actor,p_action:action,p_data:data,p_request_id:request});
    ok(s);return res;
  }
  function stopPair(s){
    clearTimeout(s.timer);
    if(s.pair&&isCurrent(s))void rpc(s,'cancel',{code:s.pair}).catch(()=>{});
    s.pair=null;
  }
  function release(s){
    if(s.url)URL.revokeObjectURL(s.url);
    s.abort?.abort();s.url='';s.file=null;s.pending=null;s.quality='';s.uncertain=null;
  }
  function reset(){
    const s=state;
    if(!s)return;
    s.abort?.abort();stopPair(s);clearInterval(s.guard);release(s);state=null;s.d.close();s.d.remove();
  }
  function leave(s){
    if(s.saving)return;
    if(s.file&&!s.viewing&&!confirm(s.pending?'Bestätigung noch offen. Vor einem neuen Scan das Archiv prüfen. Trotzdem schliessen?':'Scan schliessen und noch nicht gespeicherte Eingaben verwerfen?'))return;
    reset();
  }
  function form(kind){
    const node=el('modal-'+kind),b=node.querySelector('[data-reg-form]');
    if(!b)return;
    b.hidden=!allowed();
    node.regFields=inputs(node);
  }
  function inputs(node){
    return new Map([...node.querySelectorAll('input[id],textarea[id],select[id]')].map(n=>[n,n.type==='checkbox'?n.checked:n.value]));
  }
  function button(kind,id){
    if(!allowed())return '';
    const archive=kind==='archive';
    return '<button type="button" class="btn btn-secondary reg-entry" data-reg-entry="'+kind+'" onclick="ahRegistration.open(\''+kind+'\','+(Number(id)||0)+')">'+
      (archive?'Fahrzeugausweis':'Fahrzeugausweis scannen')+'</button>';
  }
  function open(kind,id,code=''){
    if(!allowed()||state)return;
    const d=document.createElement('dialog');
    d.id='reg-dialog';d.setAttribute('aria-labelledby','reg-title');
    d.innerHTML='<header><h2 id="reg-title"></h2><button type="button" data-reg="close" aria-label="Schliessen">×</button></header>'+
      '<div role="alert" id="reg-alert" hidden></div><section id="reg-body"></section><footer id="reg-foot" hidden></footer>';
    const node=['kunde','fahrzeug'].includes(kind)?el('modal-'+kind):null;
    const s=state={kind,d,owner:scope(),node,origin:node?_editId[kind]:null,quick:kind==='quick'?_st:null,
      fixedF:kind==='archive'?id:kind==='fahrzeug'?_editId.fahrzeug:null,
      fixedC:kind==='kunde'?_editId.kunde:null,preferred:kind==='fahrzeug'?Number(val('f-kunde'))||null:null,
      dirty:node?[...inputs(node)].filter(([n,v])=>node.regFields?.get(n)!==v):[]};
    document.body.append(d);
    d.oncancel=e=>{e.preventDefault();leave(s);};
    d.addEventListener('keydown',e=>e.stopPropagation());
    d.addEventListener('click',e=>{
      const b=e.target.closest('button[data-reg]');
      if(b&&isCurrent(s))void action(s,b.dataset.reg).catch(err=>notice(s,message(err)));
    });
    d.addEventListener('change',e=>{
      if(e.target.files?.length)void accept(s,e.target.files[0]).catch(err=>notice(s,message(err)));
    });
    d.ondragover=e=>e.preventDefault();
    d.ondrop=e=>{
      e.preventDefault();
      if(!s.busy&&get(s,'upload')&&e.dataTransfer.files[0])void accept(s,e.dataTransfer.files[0]).catch(err=>notice(s,message(err)));
    };
    d.showModal();
    s.guard=setInterval(()=>{if(state===s&&!isCurrent(s))reset();},500);
    if(kind==='archive')void archive(s).catch(e=>notice(s,message(e)));
    else if(code)phone(s,code);
    else home(s);
  }
  const mode=()=>ahStorage.live?'live':document.documentElement.dataset.m51||'standard';
  function fromLink(){
    const m=location.hash.match(/^#ausweis=(\d{6})(?:&modus=(live|test|standard))?$/);
    if(!m||!allowed()||state)return;
    history.replaceState(history.state,'',location.pathname+location.search);
    if(m[2]&&m[2]!==mode()){
      open('phone',null,'');
      view(state,'Betriebsart prüfen','<p>Öffne Autohelfer wie am PC im '+(m[2]==='live'?'Echtbetrieb':'gleichen Betrieb')+
        '. Wähle «Fahrzeugausweis scannen» und anschliessend «PC-Code eingeben».</p>',btn('close','Verstanden'));
      return;
    }
    open('phone',null,m[1]);
  }
  window.addEventListener('hashchange',fromLink);
  window.addEventListener('pagehide',reset);
  const choices=()=>'<div class="reg-choices">'+btn('camera','Fotografieren',true)+btn('upload','Foto oder PDF auswählen')+
    '<input hidden type="file" id="reg-camera" accept="image/jpeg,image/png,image/webp" capture="environment">'+
    '<input hidden type="file" id="reg-upload" accept="image/jpeg,image/webp,image/png,application/pdf"></div>'+
    '<small>Ausweis aufgeklappt und ohne Spiegelung aufnehmen. JPG, PNG, WebP oder PDF bis 8 MB.</small>';
  function home(s){
    stopPair(s);release(s);s.viewing=false;s.sendCode=null;
    view(s,'Fahrzeugausweis',choices()+
      '<div class="reg-choices">'+btn('pair','Mit iPhone scannen')+btn('phone','PC-Code eingeben')+'</div>'+
      '<small>Die Erkennung läuft lokal. Du prüfst zuerst die Zuordnung und bestimmst, was gespeichert wird.</small>',
      s.kind==='archive'?btn('archive','Zum Fotoarchiv'):'');
  }
  function phone(s,code){
    s.sendCode=code;
    view(s,'Für den PC aufnehmen','<label>Code auf Deinem PC<input id="reg-code" type="text" inputmode="numeric" maxlength="6" autocomplete="off" value="'+esc(code)+'"></label>'+
      '<small>Wähle am PC «Mit iPhone scannen». Verwende dasselbe Konto und dieselbe Betriebsart. Vergleiche die sechs Ziffern vor der Übergabe.</small>'+choices(),btn('home','Zurück'));
  }
  async function pair(s){
    view(s,'Mit iPhone scannen','<p>Verbindung vorbereiten …</p>');
    const r=await rpc(s,'start');s.pair=String(r.code);
    view(s,'Mit iPhone scannen','<div class="reg-pair"><div id="reg-qr"></div><b id="reg-digits">'+esc(s.pair)+'</b>'+
      '<p>Öffne den QR-Code mit der iPhone-Kamera. Melde Dich bei Bedarf mit demselben Konto im gleichen Betrieb an.</p>'+
      '<small>Alternativ auf dem iPhone «Fahrzeugausweis scannen» und «PC-Code eingeben» wählen.</small>'+
      '<p id="reg-wait" role="status">Warte auf Foto · 5 Minuten gültig</p></div>',btn('home','Abbrechen'));
    const code=s.pair;
    const poll=async()=>{
      if(!isCurrent(s)||s.pair!==code)return;
      try{
        const res=await rpc(s,'poll',{code});
        if(s.pair!==code)return;
        if(res.ready){
          const file=decode(res);stopPair(s);
          await accept(s,file);return;
        }
      }catch(e){
        if(!isCurrent(s)||s.pair!==code)return;
        if(/PAIR|EXPIRED|ADMIN|42501/.test(e.message)||ahSyncNow()>Date.parse(r.expires)+60000){
          stopPair(s);home(s);notice(s,message(e));return;
        }
        get(s,'wait').textContent='Verbindung unterbrochen. Neuer Versuch …';
      }
      if(s.pair===code)s.timer=setTimeout(poll,2000);
    };
    s.timer=setTimeout(poll,1500);
    try{
      const {qrcode}=await import('./registration/qrcode.mjs');
      if(!isCurrent(s)||s.pair!==code)return;
      const qr=qrcode(0,'M');qr.addData(location.origin+location.pathname+'#ausweis='+code+'&modus='+mode());qr.make();
      const img=new Image();img.alt='Mit der iPhone-Kamera öffnen';img.src=qr.createDataURL(5,20);
      get(s,'qr').replaceChildren(img);
    }catch{if(isCurrent(s)&&s.pair===code)get(s,'qr').textContent='Bitte PC-Code verwenden.';}
  }
  function decode(r){
    if(!Object.hasOwn(formats,r.mime)||!r.body)error('Die Datei fehlt.');
    const bytes=Uint8Array.from(atob(r.body),c=>c.charCodeAt(0));
    return new File([bytes],'Fahrzeugausweis.'+formats[r.mime],{type:r.mime});
  }
  function encode(file){
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onerror=()=>reject(Error('AH_REG_FILE'));
      reader.onload=()=>resolve({mime:file.type,body:reader.result.split(',')[1]});
      reader.readAsDataURL(file);
    });
  }
  async function preview(s){
    const f=s.file;
    try{
      const blob=f.type==='application/pdf'?await ahRegistrationOCR.pdfPreview(f):f;
      if(!isCurrent(s)||s.file!==f)return;
      s.url=URL.createObjectURL(blob);
      const img=new Image();img.src=s.url;await img.decode();
      if(!img.naturalWidth)throw Error();
      if(isCurrent(s)&&s.file===f&&!s.viewing&&f.type!=='application/pdf'){
        try{s.quality=ahRegistrationOCR.photoHints(img).map(msg=>'<p class="reg-note" data-quality>'+esc(msg)+'</p>').join('');}
        catch{/* Eine fehlende Qualitätsmessung darf die Ansicht nicht sperren. */}
      }
    }catch{if(s.file===f){if(s.url)URL.revokeObjectURL(s.url);s.url='';}}
  }
  function image(s){
    return s.url?'<button class="reg-photo" data-reg="zoom" type="button" aria-label="Ausweis vergrössern"><img src="'+esc(s.url)+'" alt="Fahrzeugausweis"></button>':
      '<small>Keine Vorschau verfügbar. Originaldatei überprüfen.</small>';
  }
  async function accept(s,file){
    ok(s);
    if(s.sendCode!==null){
      const code=get(s,'code').value.trim();
      if(!/^\d{6}$/.test(code))error('Bitte zuerst den sechsstelligen Code vom PC eingeben.');
      s.sendCode=code;
    }
    if(!Object.hasOwn(formats,file.type)||!file.size||file.size>8388608)error('Bitte JPG, PNG, WebP oder PDF bis 8 MB auswählen.');
    s.file=file;s.quality='';
    view(s,'Fahrzeugausweis','<p id="reg-progress" role="status">Vorschau vorbereiten …</p>');
    await preview(s);ok(s);
    if(s.sendCode){
      view(s,'An den PC übergeben',image(s)+s.quality+'<p>Stimmt der Code <b>'+esc(s.sendCode)+'</b> mit Deinem PC überein?</p>',
        btn('repeat','Neu aufnehmen')+btn('send','An PC übergeben',true));return;
    }
    if(s.quality)view(s,'Fahrzeugausweis',s.quality+'<p id="reg-progress" role="status"></p>',btn('again','Neu scannen'));
    const status=get(s,'progress');
    let raw={};s.abort=new AbortController();
    try{raw=await ahRegistrationOCR.recognize(file,msg=>{if(isCurrent(s))status.textContent=msg;},s.abort.signal);}catch{}
    ok(s);
    if(s.file!==file||s.abort.signal.aborted)return;
    s.uncertain=new Set(raw.uncertain||[]);
    s.input=ahRegistrationMatch.fields(raw);
    review(s);
  }
  async function send(s){
    const data=await encode(s.file);
    const r=await rpc(s,'send',{code:s.sendCode,...data});
    if(!r?.ok)error('Übergabe nicht bestätigt. Bitte Verbindung prüfen.');
    release(s);
    view(s,'Foto übergeben','<p>Prüfe am PC die erkannten Daten und speichere den Ausweis dort.</p>',btn('close','Fertig',true));
  }
  const date=d=>new Date(d).toLocaleString('de-CH',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Zurich'});
  async function archive(s){
    release(s);s.viewing=true;
    const f=db.fahrzeuge.find(r=>r.id===s.fixedF);
    view(s,'Fahrzeugausweis','<p>Archiv laden …</p>',btn('archive','Erneut laden'));
    const {items}=await rpc(s,'list',{vehicle:s.fixedF});
    const list=items.map((r,i)=>'<button class="reg-row" type="button" data-reg="doc-'+i+'"><b>'+
      (i?'Früher':'Aktuell')+' · '+esc(date(r.created))+'</b><small>'+esc(formats[r.mime]?.toUpperCase())+' · '+
      Math.ceil(r.size/1024)+' KB</small></button>').join('');
    s.items=items;
    view(s,'Fahrzeugausweis','<p>'+esc(label('vehicle',f))+'</p>'+
      (list||'<p>Noch kein Ausweis gespeichert.</p>'),active(f)?btn('home','Neuen Ausweis scannen',true):'');
  }
  async function showDoc(s,i){
    const item=s.items[i];
    const r=await rpc(s,'read',{vehicle:s.fixedF,id:item.id});
    s.file=decode(r);await preview(s);
    view(s,'Ausweis vom '+date(item.created),image(s)+(r.mime==='application/pdf'?
      '<small>Vorschau der ersten Seite. Die Originaldatei enthält alle Seiten.</small>':''),
      btn('archive','Archiv')+btn('download','Herunterladen')+(s.url||r.mime==='application/pdf'?btn('print','Drucken',true):''));
  }
  function download(s){
    const a=document.createElement('a');
    a.href=URL.createObjectURL(s.file);a.download=s.file.name;a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  function print(s){
    if(s.file.type==='application/pdf'){
      const url=URL.createObjectURL(s.file);
      window.open(url,'_blank','noopener,noreferrer');
      setTimeout(()=>URL.revokeObjectURL(url),120000);
      notice(s,'In der PDF-Ansicht «Drucken» wählen.');return;
    }
    const frame=document.createElement('iframe');
    frame.title='Druckansicht';frame.setAttribute('class','reg-print');s.d.append(frame);
    const img=frame.contentDocument.createElement('img');
    img.style.cssText='width:100%;max-height:96vh;object-fit:contain';
    img.onload=()=>{if(isCurrent(s))frame.contentWindow.print();};
    img.src=s.url;frame.contentDocument.body.replaceChildren(img);
    frame.contentWindow.onafterprint=()=>frame.remove();
  }
  function review(s){
    s.source=ahSyncCopy({kunden:db.kunden,fahrzeuge:db.fahrzeuge});
    const hints=s.hints=ahRegistrationMatch.suggest(s.input,s.source);
    // Ein unsicherer Schlüssel darf keine automatische Zuordnung auslösen.
    if(['vin','stammnummer'].some(key=>s.uncertain.has(key))){
      hints.vehicleId=null;hints.customerId=null;
      hints.warnings.push('Fahrzeugnummer unsicher. Bitte mit dem Ausweis vergleichen und Fahrzeug prüfen.');
    }
    if([...s.uncertain].some(key=>key.startsWith('halter_')))hints.customerId=null;
    s.vehicleId=s.fixedF||hints.vehicleId;
    const f=pick(s,'vehicle');
    const owner=f?.kundeId;
    s.customerId=s.fixedC||s.preferred||hints.customerId||owner||null;
    if(s.preferred&&hints.customerId&&s.preferred!==hints.customerId)
      hints.warnings.push('Der vorgewählte Kunde weicht vom erkannten Halter ab. Zuordnung prüfen.');
    s.pending=null;s.newIds={};s.checks={};s.keep=true;
    const fields=['vehicle','customer'].map(k=>'<article><h3>'+(k==='vehicle'?'Fahrzeug':'Halter')+'</h3>'+
      '<div id="reg-choice-'+k+'"></div><div id="reg-fields-'+k+'" class="reg-fields"></div></article>').join('');
    const read=Object.keys(s.input.vehicle).length+Object.keys(s.input.customer).length;
    view(s,'Ausweis prüfen','<div class="reg-review"><div class="reg-left">'+image(s)+s.quality+
      '<p>'+(read?'Prüfe die markierten Felder. Nur Werte mit Haken werden übernommen.':'Keine Angaben erkannt. Wähle einen bestehenden Eintrag oder ergänze die Felder von Hand.')+'</p>'+
      (s.file.type==='application/pdf'?'<small>Erste Seite geprüft. Alle Seiten werden archiviert.</small>':'')+
      '<div class="reg-tools">'+btn('again','Neu scannen')+btn('compare','Erneut abgleichen')+'</div></div>'+
      '<div class="reg-right">'+hints.warnings.map(w=>'<p class="reg-note">'+esc(w)+'</p>').join('')+
      fields+'<div id="reg-owner"></div>'+
      (s.dirty.length?'<p class="reg-note">Deine bisherigen Formulareingaben bleiben zum separaten Prüfen im Formular.</p>':'')+
      '</div></div>','<label class="reg-check"><input type="checkbox" checked id="reg-keep">Original im Fotoarchiv speichern</label>'+
      btn('save','Auswahl speichern',true));
    s.d.classList.add('reg-wide');
    for(const k of ['vehicle','customer']){choicesFor(s,k);fieldsFor(s,k);}
    ownerNotice(s);
    get(s,'keep').onchange=e=>{s.keep=e.target.checked;};
  }
  function choicesFor(s,k){
    const root=get(s,'choice-'+k),chosen=pick(s,k);
    const veh=k==='vehicle',fixed=veh?s.fixedF:s.fixedC;
    const candidates=s.hints[k+'s'];
    const reason=candidates.find(c=>c.id===chosen?.id)?.reason;
    const title=chosen?label(k,chosen):veh?'Neues Fahrzeug':'Neuer Kunde';
    root.innerHTML='<div class="reg-target"><div><b>'+esc(title)+'</b><small>'+esc(chosen?
      (reason||'Vorhandener Eintrag'):(veh?'Wird neu erfasst':'Wird neu erfasst'))+'</small></div>'+
      (fixed?'':btn('choose-'+k,'Ändern'))+'</div><div class="reg-results" hidden></div>';
    if(fixed)return;
    const list=root.lastElementChild;
    const change=id=>{
      s[k+'Id']=id;
      choicesFor(s,k);fieldsFor(s,k);
      if(veh&&!s.fixedC&&!s.preferred){
        const car=pick(s,k);
        s.customerId=s.hints.customerId||car?.kundeId||null;
        choicesFor(s,'customer');fieldsFor(s,'customer');
      }
      ownerNotice(s);
    };
    root.querySelector('button').onclick=()=>{
      if(!list.hidden){list.hidden=true;return;}
      list.hidden=false;
      list.innerHTML='<input type="search" placeholder="'+(veh?'Schild, Marke oder Fahrgestellnummer':'Name, Firma oder Ort')+
        '" aria-label="'+(veh?'Fahrzeug suchen':'Kunden suchen')+'" autocomplete="off"><div></div>';
      const input=list.firstChild,box=list.lastChild;
      input.oninput=()=>{
        const norm=v=>v.toLowerCase().replace(/[.\s-]/g,'');
        const q=norm(input.value);
        const lookup=q?ahLookup(input.value,s.source):null;
        const hits=q?rows(s,k).filter(r=>active(r)&&((veh?lookup.vehicles:lookup.owners).has(r.id)||
          norm(label(k,r)+' '+(r.vin||'')+' '+(r.stammnummer||'')).includes(q))).slice(0,12):
          candidates.map(i=>rows(s,k).find(r=>r.id===i.id)).filter(active);
        box.replaceChildren();
        for(const r of [...hits,null]){
          const b=document.createElement('button');b.type='button';b.className='reg-row';
          const note=candidates.find(c=>c.id===r?.id)?.reason;
          b.textContent=r?label(k,r)+(note?' · '+note:''):veh?'+ Neues Fahrzeug':'+ Neuer Kunde';
          b.onclick=()=>change(r?.id??null);
          box.append(b);
        }
      };
      input.oninput();
      if(!candidates.length)input.focus();
    };
    if(!chosen&&candidates.length)root.querySelector('button').click();
  }
  function fuelHint(s){
    const v={...s.input.vehicle};
    for(const key of ['marke','typ','modell','typengenehmigung']){
      if(s.uncertain.has(key)&&!s.checks.vehicle[key])delete v[key];
    }
    return ahRegistrationMatch.fuelSuggestion(v,s.source);
  }
  function fieldsFor(s,k){
    const box=get(s,'fields-'+k),existing=pick(s,k)||{};
    const rest=document.createElement('details');
    rest.innerHTML='<summary>Weitere und unveränderte Felder</summary><div class="reg-fields"></div>';
    box.replaceChildren();s.checks[k]={};
    for(const [key,title] of Object.entries(labels[k])){
      if(key==='treibstoff'){
        const suggestion=fuelHint(s);
        const old=String(existing[key]??'');
        const choices=ahRegistrationMatch.fuels;
        const normalize=x=>String(x||'').toLowerCase();
        const oldKnown=choices.includes(normalize(old))?normalize(old):'';
        const value=old?oldKnown:suggestion.value;
        delete s.input.vehicle.treibstoff;
        const wrap=document.createElement('div');
        wrap.className='reg-field';
        const fuelNames={'benzin':'Benzin','diesel':'Diesel','hybrid':'Hybrid','plug-in-hybrid':'Plug-in-Hybrid','elektro':'Elektro','gas':'Gas','wasserstoff':'Wasserstoff','andere':'Andere'};
        wrap.innerHTML='<label for="reg-field-treibstoff">Treibstoff / Antrieb</label><div>'+
          '<input type="checkbox" aria-label="Treibstoff / Antrieb übernehmen">'+
          '<select id="reg-field-treibstoff"><option value="">Nicht bekannt / wählen</option>'+
          choices.map(v=>'<option value="'+v+'">'+fuelNames[v]+'</option>').join('')+'</select></div><small></small>';
        const check=wrap.querySelector('input'),input=wrap.querySelector('select');
        input.value=value;
        const update=enabled=>{
          s.input.vehicle.treibstoff=input.value;
          wrap.classList.toggle('reg-attention',!enabled&&(!old||!!suggestion.value&&suggestion.value!==oldKnown));
          check.disabled=!input.value;
          check.checked=s.checks[k][key]=!!input.value&&enabled;
          wrap.lastChild.textContent=old?'Bisher · '+old+' – Änderungen bestätigen':suggestion.source+' · Auswahl bestätigen';
        };
        check.onchange=()=>update(check.checked);
        input.onchange=()=>{update(true);wrap.lastChild.textContent=old?'Bisher · '+old+' – manuelle Auswahl':'Manuelle Auswahl';};
        update(false);
        if(wrap.classList.contains('reg-attention'))wrap.dataset.priority='';
        (oldKnown&&oldKnown===suggestion.value?rest.lastChild:box).append(wrap);continue;
      }
      const old=String(existing[key]??''),v=String(s.input[k][key]??'');
      const same=!!old&&v.toLowerCase()===old.toLowerCase();
      const scanKey=k==='customer'?'halter_'+key:key;
      const missing=!old&&!v&&['kennzeichen','vin','stammnummer','versicherung','marke','modell'].includes(key);
      const uncertain=()=>s.uncertain.has(scanKey);
      const needed=!existing.id&&(k==='vehicle'?['kennzeichen','marke'].includes(key):s.input.customer.firma?key==='firma':['vorname','nachname'].includes(key));
      const wrap=document.createElement('div'),id='reg-field-'+key;
      const dateField=['geburtsdatum','erstzulassung'].includes(key);
      wrap.className='reg-field';
      wrap.innerHTML='<label for="'+id+'">'+esc(title)+(needed?' *':'')+'</label><div>'+
        '<input type="checkbox" aria-label="'+esc(title)+' übernehmen">'+
        '<input id="'+id+'" autocomplete="off" type="'+(dateField?'date':'text')+'" placeholder="'+(old?'Unverändert':'Ergänzen')+'" value="'+esc(v)+'"></div>'+
        '<small></small>';
      const [check,input]=wrap.querySelectorAll('input');
      const update=enabled=>{
        const val=input.value.trim();
        check.disabled=!val;
        check.checked=s.checks[k][key]=!!val&&enabled;
        const differs=!!val&&!!old&&old.toLowerCase()!==val.toLowerCase();
        const absent=!val&&!old&&(missing||needed);
        wrap.classList.toggle('reg-diff',differs);
        wrap.classList.toggle('reg-attention',absent||uncertain()&&!check.checked);
        const hint=old?(val&&!differs?'Unverändert':'Bisher · '+old):val?'Neu':absent?(needed?'Fehlt · bitte ergänzen':'Nicht erkannt'):'';
        wrap.lastChild.textContent=(uncertain()?(check.checked?'Bestätigt · ':'Unsicher · prüfen · '):'')+hint;
      };
      const refreshFuel=()=>{
        if(k==='vehicle'&&['marke','modell','typ','typengenehmigung'].includes(key)){
          const fuel=get(s,'field-treibstoff');
          if(fuel){
            const proposed=fuelHint(s);
            const prior=String(existing.treibstoff||'').toLowerCase();
            fuel.value=prior||proposed.value;
            s.input.vehicle.treibstoff=fuel.value;
            fuel.previousElementSibling.checked=s.checks.vehicle.treibstoff=false;
            fuel.previousElementSibling.disabled=!fuel.value;
            fuel.parentElement.nextElementSibling.textContent=prior?'Bisher · '+existing.treibstoff+' – Änderungen bestätigen':proposed.source+' · Auswahl bestätigen';
            const row=fuel.closest('.reg-field');
            row.classList.toggle('reg-attention',!prior||!!proposed.value&&proposed.value!==prior);
            if(row.closest('details'))box.insertBefore(row,rest);
          }
        }
      };
      check.onchange=()=>{update(check.checked);if(uncertain())refreshFuel();};
      input.oninput=()=>{
        s.uncertain.delete(scanKey);
        s.input[k][key]=input.value;update(true);refreshFuel();ownerNotice(s);
      };
      update(!uncertain()&&!same&&!old&&!(k==='customer'&&differs(s,pick(s,k))));
      // Reihenfolge beim Tippen und Bestätigen stabil lassen.
      if(wrap.matches('.reg-attention,.reg-diff'))wrap.dataset.priority='';
      const visible=needed||missing||uncertain()||v&&!same;
      (visible?box:rest.lastChild).append(wrap);
    }
    if(rest.lastChild.childElementCount)box.append(rest);
  }
  function differs(s,c){
    if(!c)return false;
    const h=s.input.customer,company=c.kundenArt==='firma'||!!c.firma;
    if(s.hints.customerId&&s.hints.customerId!==c.id)return true;
    if(company?(h.vorname||h.nachname||h.geburtsdatum):h.firma)return true;
    return ['vorname','nachname','firma','geburtsdatum'].some(k=>h[k]&&c[k]&&
      String(c[k]).trim().toLowerCase()!==h[k].trim().toLowerCase());
  }
  function ownerNotice(s){
    const f=pick(s,'vehicle'),c=pick(s,'customer'),change=f?.kundeId&&f.kundeId!==s.customerId;
    const before=s.source.kunden.find(r=>r.id===f?.kundeId);
    const mismatch=differs(s,c);
    const target=get(s,'owner');
    target.innerHTML=(f&&!f.vin&&s.input.vehicle.vin?'<p>Bei ergänzter Fahrgestellnummer frühere Verkaufszusagen prüfen.</p>':'')+
      (change?'<label class="reg-check reg-note"><input type="checkbox" id="reg-confirm">Halterwechsel von '+esc(name(before))+' zu '+esc(name(c||s.input.customer))+' bestätigen. Bisherige Fahrerangaben werden entfernt.</label>':'')+
      (mismatch?'<label class="reg-check reg-note"><input type="checkbox" id="reg-mismatch">Halterangaben weichen ab. Die Zuordnung zu '+esc(name(c))+' ist geprüft.</label>':'');
  }
  function selected(s,k){
    return Object.fromEntries(Object.entries(s.input[k]).filter(([key])=>s.checks[k][key]));
  }
  function request(s){
    const c=pick(s,'customer'),f=pick(s,'vehicle');
    if(get(s,'mismatch')&&!get(s,'mismatch').checked)error('Bitte die abweichenden Halterangaben prüfen.');
    if(s.kind==='fahrzeug'&&s.preferred!==s.customerId&&s.dirty.some(([n])=>/^f-fahrer-/.test(n.id)))
      error('Die offenen Fahrerangaben gehören zu einem anderen Halter. Bitte zuerst im Formular prüfen.');
    if(s.fixedF&&!f||s.fixedC&&!c)error('Der Ausgangsdatensatz fehlt.');
    for(const key of ['vin','stammnummer']){
      const norm=x=>String(x||'').toUpperCase().replace(/[.\s]/g,'');
      const read=norm(s.input.vehicle[key]);
      if(read&&(norm(f?.[key])&&norm(f[key])!==read||s.source.fahrzeuge.some(r=>!r.geloescht&&r.id!==f?.id&&norm(r[key])===read)))
        error('Die Fahrzeugidentität weicht ab. Bitte den Scan und die Zuordnung prüfen.');
    }
    if(!s.customerId)s.newIds.newCustomerId??=ahSyncNextId('k');
    if(!s.vehicleId)s.newIds.newVehicleId??=ahSyncNextId('f');
    const values={customer:selected(s,'customer'),vehicle:selected(s,'vehicle')};
    const options={customerId:s.customerId,vehicleId:s.vehicleId,...s.newIds,confirmOwner:!!get(s,'confirm')?.checked};
    let result;
    for(let n=0;n<3;n++){
      try{result=ahRegistrationMatch.build(values,s.source,options);break;}
      catch(e){
        if(['CUSTOMER','PLATE'].includes(e.code)&&confirm(e.message)){
          options[e.code==='CUSTOMER'?'confirmCustomer':'confirmPlate']=true;
        }else throw e;
      }
    }
    const {customer,vehicle,operations,beforeVehicle,beforeCustomer}=result;
    if(!operations.length&&!s.keep)error('Bitte mindestens eine Änderung oder das Original auswählen.');
    return {id:ahSyncUuid(),data:{vehicle:vehicle.id,customer:customer.id,operations,beforeVehicle,beforeCustomer}};
  }
  async function save(s){
    if(AH_SYNC.conflict||AH_SYNC.error||AH_SYNC.outbox.length||AH_SYNC.storageError||navigator.onLine===false)
      error('Zuerst den gemeinsamen Stand synchronisieren und erneut versuchen.');
    if(!s.pending){
      const p=request(s);
      if(s.keep)Object.assign(p.data,await encode(s.file));
      ok(s);s.pending=p;
    }
    const {data,id}=s.pending;
    let r;
    try{
      r=await rpc(s,'save',data,id);
      if(!r?.snapshot||data.body&&!r.id)throw Error('AH_UNCONFIRMED');
    }catch(e){
      if(/^AH_|42501/.test(e.message)&&e.message!=='AH_UNCONFIRMED'){
        s.pending=null;
      }else{
        get(s,'body').inert=true;
        get(s,'foot').innerHTML=btn('save','Bestätigung erneut abrufen',true);
        error('Bestätigung ausstehend. Erneut abrufen verwendet denselben Speichervorgang.');
      }
      throw e;
    }
    ahSyncApply(r.snapshot);
    const c=db.kunden.find(row=>row.id===data.customer),f=db.fahrzeuge.find(row=>row.id===data.vehicle);
    reset();
    if(!active(c)||!active(f)||f.kundeId!==c.id)return showToast('Gespeichert. Zuordnung inzwischen geändert. Bitte Fahrzeugakte prüfen.','warning');
    if(s.node&&s.node.classList.contains('open')&&_editId[s.kind]===s.origin){
      if(s.node.stCapture)s.node.stSaved={regPair:true,kundeId:c.id,fahrzeugId:f.id};
      if(s.dirty.length){
        openModal(s.kind,s.kind==='kunde'?c.id:f.id);
        for(const [n,v] of s.dirty){
          if(n.id==='f-kunde'||n.id==='f-kunde-search')continue;
          if(n.type==='checkbox')n.checked=v;else n.value=v;
          if(n.id==='k-art')kundeArtWechseln(v);
        }
        ahFormDetails.ocr(s.kind);
      }else closeModal(s.kind);
    }
    if(s.quick&&_st===s.quick&&el('schnelltermin-overlay').classList.contains('open'))stChooseCustomer(c,f);
    if(s.kind==='archive'||el('page-fahrzeug-detail').classList.contains('active')&&_currentFzId===f.id)
      showFahrzeugDetail(f.id,document.querySelector('[data-fzdtab].active')?.dataset.fzdtab);
    if(el('page-kunden-detail').classList.contains('active')){renderKundeDetailHeader();renderKundeDetailFahrzeuge();}
    showToast((r.id?'Ausweis archiviert.':'Daten gespeichert.')+(s.node?.classList.contains('open')?' Offene Formulareingaben prüfen.':''),'success');
  }
  async function action(s,key){
    if(s.busy)return;
    if(key==='close')return leave(s);
    if(key==='zoom'){
      const b=get(s,'body').querySelector('.reg-photo');
      b.classList.toggle('reg-zoom');s.d.classList.toggle('reg-enlarged');
      get(s,'foot').hidden=b.classList.contains('reg-zoom');
      b.setAttribute('aria-label',b.classList.contains('reg-zoom')?'Verkleinern':'Ausweis vergrössern');return;
    }
    s.d.classList.remove('reg-enlarged');
    if(key==='camera'||key==='upload'){
      if(get(s,'code')&&!/^\d{6}$/.test(get(s,'code').value.trim()))error('Bitte zuerst den sechsstelligen Code vom PC eingeben.');
      const input=get(s,key);input.value='';input.click();return;
    }
    if(key==='choose-vehicle'||key==='choose-customer')return;
    if(key==='again'&&!confirm('Bisherigen Scan verwerfen und neu aufnehmen?'))return;
    if(key==='again'||key==='home'){s.d.classList.remove('reg-wide');return home(s);}
    if(key==='phone')return phone(s,'');
    if(key==='repeat'){release(s);return phone(s,s.sendCode);}
    s.busy=true;s.saving=key==='save'||key==='send';
    get(s,'body').inert=true;get(s,'foot').inert=true;
    notice(s,s.saving?'Wird gespeichert …':'');
    try{
      if(key==='compare'){
        const {keep,checks,customerId,vehicleId}=s;
        await ahSyncRefresh();ok(s);
        if(AH_SYNC.error)error('Stand konnte nicht erneuert werden.');
        review(s);
        get(s,'keep').checked=s.keep=keep;
        for(const k of ['customer','vehicle']){
          const sameTarget=(k==='vehicle'?vehicleId:customerId)===s[k+'Id'];
          for(const key of Object.keys(checks[k])){
            if(key==='treibstoff'||!sameTarget||!checks[k][key]){
              get(s,'field-'+key).previousElementSibling.checked=s.checks[k][key]=false;
            }
          }
        }
        notice(s,'Zuordnung neu geprüft. Bitte die Auswahl kontrollieren.');
      }
      if(key==='send')await send(s);
      if(key==='save')await save(s);
      if(key==='pair')await pair(s);
      if(key==='archive')await archive(s);
      if(key.startsWith('doc-'))await showDoc(s,Number(key.slice(4)));
      if(key==='download')download(s);
      if(key==='print')print(s);
    }finally{
      s.saving=false;s.busy=false;
      if(isCurrent(s)){get(s,'body').inert=!!s.pending;get(s,'foot').inert=false;}
    }
  }
  globalThis.ahRegistration=Object.freeze({open,form,button,reset,fromLink});
})();
