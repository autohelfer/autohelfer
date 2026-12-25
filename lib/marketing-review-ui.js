/* Einzelne Verkaufs- und Geburtstagsentwürfe benutzen dieselbe Kontaktfreigabe. */
globalThis.ahMarketingReview=(()=>{
  let active=null,serial=0,context='';
  const requests=new Map();
  const can=()=>typeof AH_SYNC!=='undefined'&&AH_SYNC.phase==='ready'&&CURRENT_PROFILE?.rolle==='admin'&&CURRENT_PROFILE.aktiv!==false&&
    AH_SYNC.actor===CURRENT_USER?.id&&AH_SYNC.actor===CURRENT_PROFILE.id&&String(AH_SYNC.garage)===String(CURRENT_PROFILE.garage_id)&&
    String(AH_SYNC.garage)===String(ahStorage.garage)&&m51.live()===ahStorage.live;
  const key=()=>[AH_SYNC.epoch,AH_SYNC.garage,AH_SYNC.actor,ahStorage.live,document.documentElement.dataset.m51].join(':');
  const customer=id=>db.kunden.find(k=>k.id===Number(id)&&!k.geloescht&&k.status!=='inaktiv');
  const name=k=>k?.firma||[k?.vorname,k?.nachname].filter(Boolean).join(' ');
  const clean=()=>!AH_SYNC.outbox.length&&!AH_SYNC.conflict&&!AH_SYNC.error&&!AH_SYNC.storageError;
  function root(){let d=el('amr-dialog');if(!d){d=document.createElement('dialog');d.id='amr-dialog';d.setAttribute('aria-labelledby','amr-title');document.body.append(d);}return d;}
  function clear(){serial++;active=null;const d=el('amr-dialog');if(d?.open)d.close();d?.replaceChildren();}
  function reset(){clear();requests.clear();context='';}
  const valid=s=>active===s&&can()&&s.scope===key()&&s.serial===serial;
  function notice(s,text){if(valid(s)){const n=el('amr-status');if(n)n.textContent=text;}}
  async function leave(){const s=active;if(s?.busy)return;if(s?.dirty&&!await appConfirm('Ungespeicherter Text','Diesen Entwurf verwerfen?','Verwerfen',true))return;clear();}
  function greeting(k,language){
    const who=name(k),garage=GARAGE.name||FIRMA.name||'';
    if(!who||!garage||!['de','fr','it'].includes(language))return '';
    return language==='fr'?'Joyeux anniversaire, '+who+' !\n\nToute l’équipe de '+garage+' vous souhaite une belle journée.':
      language==='it'?'Buon compleanno, '+who+'!\n\nIl team di '+garage+' Le augura una bellissima giornata.':
      'Herzlichen Glückwunsch zum Geburtstag, '+who+'!\n\nDas Team von '+garage+' wünscht Ihnen alles Gute.';
  }
  async function draft(input,guard=()=>true){
    if(!can()||!guard())throw Error('AH_SESSION_CHANGED');
    if(context&&context!==key())reset();context=key();
    if(Object.keys(input).some(k=>!['source','customer','vehicle','channel','text','subject','language','topic','reviewBasis'].includes(k)))throw Error('AH_CONTACT_DRAFT');
    const scope=key(),data=JSON.parse(JSON.stringify(input));
    if(!Number.isSafeInteger(data.customer)||data.customer<1||!['wa','mail'].includes(data.channel)||!['de','fr','it'].includes(data.language))throw Error('AH_CONTACT_DRAFT');
    if(!data.text?.trim()||data.text.length>1800||/[{}]/.test(data.text+(data.subject||'')))throw Error('AH_CONTACT_DRAFT');
    await ahSyncFlush();if(!can()||scope!==key()||!guard()||!clean())throw Error('AH_SESSION_CHANGED');
    const signature=scope+'|'+JSON.stringify(data);let request=requests.get(signature);if(!request){request=ahSyncUuid();requests.set(signature,request);if(requests.size>50)requests.delete(requests.keys().next().value);}
    const result=data.source?await ahSyncRpc('ah_campaign_manage',{p_action:'draft_single',p_id:null,p_rev:null,p_data:data,p_request:request}):
      await ahSyncRpc('ah_contact_manage',{p_action:'draft',p_id:null,p_rev:0,p_data:{...data,purpose:'marketing'},p_request:request});
    if(!can()||scope!==key()||!guard())return null;
    const proposals=result.proposals||[result.proposal],ids=proposals.filter(p=>typeof p?.id==='string').map(p=>p.id);
    if(result.ok!==true||!ids.length)throw Error('AH_CONTACT_DRAFT');return ids;
  }
  async function radar(input,guard){
    const ids=await draft(input,guard);if(!ids)return false;
    return ahContact.open({ids,title:'Nachricht aus dem Verkaufsradar prüfen'});
  }
  async function birthday(id){
    if(!can())return;if(context&&context!==key())reset();context=key();
    if(active){if(active.busy)return;if(active.dirty){notice(active,'Zuerst den offenen Text prüfen oder bewusst verwerfen.');return;}clear();}
    const k=customer(id);if(!k?.geburtsdatum||!name(k)){showToast('Geburtstag und Kundenanrede zuerst prüfen.','warning');return;}
    const s=active={serial,scope:key(),customer:k.id,dob:k.geburtsdatum,day:isoDate(0),dirty:false,busy:true};
    const d=root();d.innerHTML='<header><h2 id="amr-title">Geburtstagsnachricht prüfen</h2><button type="button" id="amr-close">Schliessen</button></header><div class="amr-body"><p id="amr-status" role="status">Kontaktprofil wird geprüft …</p></div>';
    el('amr-close').onclick=leave;d.oncancel=e=>{e.preventDefault();void leave();};d.onclose=()=>{if(active===s&&!d.open)clear();};d.showModal();
    try{
      const store=await ahSyncRpc('ah_sales_read');if(!valid(s))return;
      const raw=store['a:'+k.id]?.data?.messageLang||k.sprache||'',language=['de','fr','it'].includes(raw)?raw:'';
      d.querySelector('.amr-body').innerHTML='<p>Marketingnachricht an '+esc(name(k))+'. Der Text wird intern vorbereitet und braucht anschliessend eine konkrete Admin-Freigabe.</p><form id="amr-form"><label>Sprache<select name="language" required><option value="">Bewusst wählen</option><option value="de">Deutsch</option><option value="fr">Français</option><option value="it">Italiano</option></select></label><label>Text<textarea name="text" rows="6" maxlength="1800" required></textarea></label><p id="amr-status" role="status" aria-live="polite"></p><button type="submit" class="btn btn-primary">Zur Kontaktprüfung</button></form>';
      const form=el('amr-form');form.elements.language.value=language;form.elements.text.value=greeting(k,language);let generated=form.elements.text.value;
      if(!language)notice(s,'Kundensprache fehlt. Bewusst wählen und den Text prüfen.');
      form.oninput=()=>{s.dirty=true;};
      form.elements.language.onchange=()=>{if(!form.elements.text.value||form.elements.text.value===generated){generated=greeting(customer(id),form.elements.language.value);form.elements.text.value=generated;}else notice(s,'Sprache geändert. Deinen eigenen Text vor der Freigabe prüfen.');s.dirty=true;};
      s.busy=false;
      form.onsubmit=async e=>{
        e.preventDefault();if(!valid(s)||s.busy||!form.reportValidity())return;
        const fresh=customer(id);if(fresh?.geburtsdatum!==s.dob||isoDate(0)!==s.day){notice(s,'Geburtstagsdaten oder Garagentag geändert. Neu öffnen und prüfen.');return;}
        s.busy=true;form.inert=true;
        try{
          const ids=await draft({source:{kind:'birthday',day:s.day,dob:s.dob},customer:s.customer,vehicle:null,channel:'wa',language:form.elements.language.value,
            subject:'Geburtstag',text:form.elements.text.value.trim()},()=>valid(s));
          if(!ids||!valid(s))return;s.dirty=false;clear();const opened=await ahContact.open({ids,title:'Geburtstagsnachricht freigeben'});
          if(!opened&&can()&&key()===s.scope)showToast('Entwurf vorbereitet. Zuerst die offene Kontaktprüfung abschliessen.','warning');
        }catch(e){notice(s,/SESSION/.test(e?.message||'')?'Zugriff oder Zuordnung geändert.':'Entwurf nicht bestätigt. Kundenangaben, Kontaktberechtigung und Verbindung prüfen.');}
        finally{if(valid(s)){s.busy=false;form.inert=false;}}
      };
    }catch{if(valid(s)){s.busy=false;notice(s,'Kontaktprofil nicht verfügbar. Keine Nachricht vorbereitet.');}}
  }
  setInterval(()=>{if(context&&(!can()||context!==key()))reset();},250);
  return Object.freeze({birthday,radar,reset});
})();
