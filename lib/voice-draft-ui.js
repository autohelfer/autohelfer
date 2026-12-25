/* Bewusste Spracheingabe: korrigierbarer Text, vorhandene CRM-Entwürfe, kein Versand. */
const ahVoiceDraft=(()=>{
  const dialog=()=>el('avd-dialog');
  const manager=()=>ahSales.allowed();
  const ready=()=>CURRENT_PROFILE?.aktiv!==false&&AH_SYNC.phase==='ready'&&AH_SYNC.garage===String(CURRENT_PROFILE?.garage_id)&&AH_SYNC.actor===CURRENT_USER?.id;
  const caches=new Map(),promises=new Map();
  let active=null,recognition=null,generation=0,timer=0;
  function context(){
    if(el('modal-auftrag').classList.contains('open'))return {surface:'editor',form:el('modal-auftrag').dataset.avdGeneration,job:aeSnapshot?.job?.id||null,kid:Number(val('a-kunde'))||null,fid:Number(val('a-fahrzeug'))||null};
    if(el('schnelltermin-overlay').classList.contains('open'))return {surface:'st',form:_st,job:null,kid:_st.kundeId,fid:_st.fahrzeugId};
    if(el('ah-sheet')?.open){const a=db.auftraege.find(a=>a.id===ahSheet.selected());if(a)return {surface:'sheet',job:a.id,kid:a.kundeId,fid:a.fahrzeugId};}
    if(el('mech-fullscreen')?.classList.contains('open')){const a=db.auftraege.find(a=>a.id===_mfsAuftragId);if(a)return {surface:'workshop',job:a.id,kid:a.kundeId,fid:a.fahrzeugId};}
    const assistant=ixHub.voiceContext();if(assistant)return assistant;
    if(el('page-fahrzeug-detail').classList.contains('active')){const f=db.fahrzeuge.find(f=>f.id===_currentFzId&&!f.geloescht);if(f)return {surface:'vehicle',job:null,kid:f.kundeId,fid:f.id};}
    return {surface:'home',job:null,kid:null,fid:null};
  }
  const cacheKey=s=>JSON.stringify([s.epoch,s.garage,s.actor,s.role,s.target.surface,s.target.job,s.target.kid,s.target.fid]);
  function live(s){
    if(!s||s!==active||!dialog().open||!ready()||s.epoch!==AH_SYNC.epoch||s.garage!==AH_SYNC.garage||s.actor!==AH_SYNC.actor||s.role!==CURRENT_PROFILE?.rolle)return false;
    const c=context(),t=s.target;
    if(['surface','job','kid','fid'].some(k=>(c[k]??null)!==(t[k]??null))||c.form!==t.form)return false;
    if(t.job){const a=db.auftraege.find(a=>a.id===t.job&&!a.geloescht);if(!a||a.kundeId!==t.kid||a.fahrzeugId!==t.fid||['fakturiert','storniert'].includes(a.status))return false;}
    return !t.fid||db.fahrzeuge.some(f=>f.id===t.fid&&f.kundeId===t.kid&&!f.geloescht&&f.status!=='inaktiv');
  }
  function notice(text){const field=el('avd-status');if(field)field.textContent=text;}
  function stop(text=''){
    generation++;clearTimeout(timer);timer=0;
    const r=recognition;recognition=null;
    if(r){r.onresult=r.onend=r.onerror=r.onstart=null;try{r.abort();}catch{}}
    const b=el('avd-mic');if(b){b.setAttribute('aria-pressed','false');b.textContent='Aufnahme starten';}
    ahOrb.set('idle');if(text)notice(text);
  }
  function close(remember=true){
    const s=active;
    if(s&&remember&&live(s)){
      caches.set(cacheKey(s),el('avd-text').value);if(caches.size>12)caches.delete(caches.keys().next().value);
    }
    stop();active=null;
    if(dialog().open)dialog().close();
    dialog().replaceChildren();
  }
  function reset(){close(false);caches.clear();promises.clear();}
  function invalidate(){
    if(!active||live(active))return;
    const s=active;
    if(s.epoch!==AH_SYNC.epoch||s.garage!==AH_SYNC.garage||s.actor!==AH_SYNC.actor||s.actor!==CURRENT_USER?.id||s.role!==CURRENT_PROFILE?.rolle||s.garage!==String(CURRENT_PROFILE?.garage_id)||CURRENT_PROFILE?.aktiv===false){
      reset();showToast('Zugriff geändert. Der Sprachentwurf wurde geschlossen.','warning');return;
    }
    stop('Auftrag oder Fahrzeug geändert. Entwurf kopieren und im richtigen Vorgang neu öffnen.');
    const apply=el('avd-apply');if(apply)apply.disabled=true;
  }
  function mic(){
    const s=active;if(!live(s))return invalidate();
    if(recognition)return stop('Aufnahme beendet. Text prüfen und korrigieren.');
    const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!SR){notice('Spracherkennung fehlt. Du kannst den Text direkt eingeben.');el('avd-text').focus();return;}
    ahDesk.stopVoice();stop();el('avd-preview').replaceChildren();s.plan=null;const version=generation;
    try{
      const r=recognition=new SR(),before=el('avd-text').value.trim();
      r.lang='de-CH';r.continuous=false;r.interimResults=true;
      const current=()=>generation===version&&recognition===r&&live(s);
      r.onstart=()=>{if(current()){el('avd-mic').setAttribute('aria-pressed','true');el('avd-mic').textContent='Aufnahme beenden';notice('Aufnahme läuft. Bitte sprechen.');ahOrb.set('listening');}};
      r.onresult=e=>{
        if(!current())return invalidate();
        const words=Array.from(e.results||[]).map(row=>row[0]?.transcript||'').join(' ').trim();
        el('avd-text').value=[before,words].filter(Boolean).join(' ').slice(0,1000);
        el('avd-preview').replaceChildren();s.plan=null;
        if(e.results?.length&&e.results[e.results.length-1].isFinal)stop('Aufnahme beendet. Text prüfen und korrigieren.');
      };
      r.onerror=e=>{if(current())stop(({ 'not-allowed':'Mikrofon gesperrt. Text direkt eingeben.','audio-capture':'Kein Mikrofon verfügbar. Text direkt eingeben.','network':'Spracherkennung nicht erreichbar. Text direkt eingeben.'})[e.error]||'Aufnahme unterbrochen. Text direkt eingeben.');};
      r.onend=()=>{if(current())stop('Aufnahme beendet. Text prüfen und korrigieren.');};
      timer=setTimeout(()=>{if(current())stop('Aufnahme nach einer Pause beendet. Text prüfen.');},30000);
      r.start();
    }catch{stop('Mikrofon nicht verfügbar. Text direkt eingeben.');el('avd-text').focus();}
  }
  function open(text='',record=false){
    if(!ready())return showToast('Bitte zuerst den Datenabgleich prüfen.','warning');
    const target=context();close(false);ahDesk.stopVoice();mfsSpeechStop();
    const s=active={target,epoch:AH_SYNC.epoch,garage:AH_SYNC.garage,actor:AH_SYNC.actor,role:CURRENT_PROFILE?.rolle,mode:document.documentElement.dataset.m51||'standard',plan:null};
    dialog().innerHTML=`<header><h2 id="avd-title">Sprache oder Text</h2><button type="button" id="avd-close" aria-label="Sprachentwurf schliessen">Schliessen</button></header>
      <div class="avd-body"><p id="avd-target"></p><label for="avd-text">Text prüfen und korrigieren</label>
      <textarea id="avd-text" rows="3" maxlength="1000" placeholder="Was möchtest Du vorbereiten?"></textarea>
      <button type="button" id="avd-mic" aria-pressed="false">Aufnahme starten</button><p id="avd-status" role="status" aria-live="polite"></p>
      <div id="avd-preview"></div></div><footer><button type="button" id="avd-review">Vorschlag prüfen</button></footer>`;
    el('avd-target').textContent=target.job?'Auftrag '+auftragNr(db.auftraege.find(a=>a.id===target.job)):
      target.fid?'Fahrzeug · '+(db.fahrzeuge.find(f=>f.id===target.fid)?.kennzeichen||'Zuordnung prüfen'):'CRM · noch keinem Fahrzeug zugeordnet';
    el('avd-text').value=text||caches.get(cacheKey(s))||'';
    el('avd-close').onclick=()=>close();el('avd-mic').onclick=mic;el('avd-review').onclick=preview;
    el('avd-text').oninput=()=>{stop();s.plan=null;el('avd-preview').replaceChildren();notice('Text geändert. Vorschlag erneut prüfen.');};
    dialog().onclose=()=>{if(!dialog().open)close(false);};
    dialog().oncancel=e=>{e.preventDefault();close();};
    dialog().showModal();el('avd-text').focus();
    if(!window.SpeechRecognition&&!window.webkitSpeechRecognition)notice('Spracherkennung fehlt. Text direkt eingeben.');
    if(record)mic();
  }
  function preview(){
    const s=active;if(!live(s))return invalidate();
    stop();const raw=el('avd-text').value.trim();
    const plan=s.plan=ahVoiceCore.parse(raw,{today:isoDate(0)}),box=el('avd-preview');box.replaceChildren();
    const target=s.target;
    const fail=text=>{s.plan=null;notice(text);};
    const heading=text=>'<h3>'+esc(text)+'</h3>';
    let html='';
    if(plan.kind==='invoices'){
      if(!manager())return fail('Für Rechnungen fehlt die Berechtigung.');
      if(ahBills.revision<0||ahBills.pending()||ahBills.busy)return fail('Rechnungsstand wird abgeglichen. Bitte danach erneut prüfen.');
      html=heading('Offene Rechnungen')+'<p>Die bestehende Rechnungsliste mit dem Filter «Offen» öffnen.</p>';
    }else if(plan.kind==='appointment'){
      if(!manager())return fail('Termine plant der berechtigte Kundendienst.');
      s.candidates=ahVoiceCore.vehicles(raw,db.fahrzeuge,db.kunden);
      if(!s.candidates.length)return fail('Kein eindeutiger Fahrzeugbezug erkannt. Bitte Modell oder Kontrollschild ergänzen.');
      const get=c=>c.vehicle||c;
      const balance=plan.balanceSpecified?plan.balance:target.surface==='st'?(_st.tireChoice?.balance??_st.tirePlan?.balance??false):false;
      html=heading('Schnelltermin vorbereiten')+'<label for="avd-car">Fahrzeug bestätigen</label><select id="avd-car">'+
        (s.candidates.length>1||s.candidates.some(c=>c.colorUnknown)?'<option value="">Fahrzeug bewusst bestätigen</option>':'')+
        s.candidates.map(c=>{const f=get(c),k=db.kunden.find(k=>k.id===f.kundeId);return '<option value="'+Number(f.id)+'">'+esc([f.kennzeichen,f.marke,f.modell,k?.firma||[k?.vorname,k?.nachname].filter(Boolean).join(' '),c.colorUnknown?'Farbe nicht dokumentiert':''].filter(Boolean).join(' · '))+'</option>';}).join('')+'</select>'+
        '<div class="avd-pair"><label>Datum<input id="avd-date" type="date" value="'+esc(plan.date||'')+'"></label><label>Uhrzeit<input id="avd-time" type="time" value="'+esc(plan.time||'')+'"></label></div>'+
        '<label>Arbeit<input id="avd-work" value="'+esc(plan.work||'Radwechsel')+'"></label><label class="avd-check"><input type="checkbox" id="avd-balance"'+(balance?' checked':'')+'> Auswuchten</label>'+
        '<p>Radsatz, Dauer, Mechaniker und Verfügbarkeit im Schnelltermin prüfen. Die Spracheingabe bucht keinen Termin.</p>';
    }else if(plan.kind==='lines'){
      if(!target.job&&target.surface!=='editor')return fail('Öffne zuerst den Auftrag, für den die Zusatzarbeit bestimmt ist.');
      if(!manager())return fail('Offertpositionen übernimmt der berechtigte Kundendienst. Für einen Befund die Werkstattnotiz verwenden.');
      html=heading('Offertpositionen vorschlagen')+'<p>Preise bleiben offen. Nur bestätigte CHF-Preise eintragen.</p>'+plan.rows.map((r,i)=>
        '<fieldset data-avd-row="'+i+'"><legend>'+(r.kind==='arbeit'?'Arbeit':'Material')+'</legend><label>Beschreibung<input data-avd-description value="'+esc(r.description)+'"></label><div class="avd-pair"><label>Menge<input data-avd-qty type="number" min="0.01" step="0.01" value="'+Number(r.qty)+'"></label><label>Einheit<input data-avd-unit value="'+esc(r.unit)+'" readonly></label></div><label>Preis CHF pro '+esc(r.unit)+'<input data-avd-price type="number" min="0" step="0.05" placeholder="Preis offen"></label></fieldset>').join('')+
        '<label class="avd-check"><input type="checkbox" id="avd-reviewed"> Zuordnung, Mengen und Preise geprüft</label>';
    }else if(plan.kind==='promise'){
      if(!manager())return fail('Für zugesagte Leistungen fehlt die Berechtigung.');
      if(!target.fid||!target.kid)return fail('Öffne zuerst das eindeutig zugeordnete Fahrzeug.');
      html=heading('Zugesagte Leistung · Entwurf')+'<p>Nächster Service · 1 Gratisleistung. Die Zusage gehört zum aktuellen Halter und muss in der geschützten Fahrzeughistorie bestätigt werden.</p><label>Umfang<textarea id="avd-promise">'+esc(raw)+'</textarea></label>';
    }else return fail('Bitte Arbeit, Mengen und Ziel genauer angeben. Es wurde nichts übernommen.');
    box.innerHTML=html+'<button type="button" id="avd-apply">'+(plan.kind==='invoices'?'Gefilterte Ansicht öffnen':plan.kind==='appointment'?'Im Schnelltermin prüfen':plan.kind==='promise'?'Zusageentwurf vorbereiten':'In Auftragsentwurf übernehmen')+'</button>';
    const action=el('avd-apply');action.onclick=apply;action.disabled=plan.kind==='lines'||plan.kind==='appointment'&&!val('avd-car');
    box.oninput=e=>{if(plan.kind==='lines'&&e.target.id!=='avd-reviewed'){el('avd-reviewed').checked=false;action.disabled=true;}};
    box.onchange=e=>{if(plan.kind==='lines'&&e.target.id==='avd-reviewed')action.disabled=!e.target.checked;else if(plan.kind==='appointment')action.disabled=!val('avd-car');};
    notice('Vorschlag prüfen. Noch nichts gespeichert.');
  }
  const vehicleBasis=f=>JSON.stringify([f.id,f.kundeId,f.kennzeichen,f.marke,f.modell,f.farbe,f.vin,f.status,f.geloescht,f.besitzHistory]);
  function apply(){
    const s=active;if(!live(s))return invalidate();
    const plan=s.plan;if(!plan||!manager())return notice('Die Berechtigung oder der Entwurf ist nicht mehr gültig.');
    if(plan.kind==='invoices'){
      if(ahBills.revision<0||ahBills.pending()||ahBills.busy)return notice('Rechnungsstand ist nicht bestätigt. Bitte erneut prüfen.');
      close(false);if(AA.isOpen)aaToggle();showPage('rechnungen');_reFilter='';rechnungenFilter('ah-offen');return;
    }
    if(plan.kind==='appointment'){
      const id=Number(val('avd-car')),candidate=s.candidates.find(c=>(c.vehicle||c).id===id),f=candidate&&(candidate.vehicle||candidate);
      const date=val('avd-date'),time=val('avd-time'),work=val('avd-work');
      if(!f||!db.fahrzeuge.some(v=>v.id===f.id&&v.kundeId===f.kundeId&&!v.geloescht&&v.status!=='inaktiv')||!db.kunden.some(k=>k.id===f.kundeId&&!k.geloescht&&k.status!=='inaktiv'))return notice('Bitte das aktuelle Fahrzeug bewusst wählen.');
      const fresh=ahVoiceCore.vehicles(el('avd-text').value,db.fahrzeuge,db.kunden).find(c=>(c.vehicle||c).id===id);
      if(!fresh||vehicleBasis(fresh.vehicle||fresh)!==vehicleBasis(f)){
        el('avd-apply').disabled=true;s.plan=null;return notice('Fahrzeugdaten inzwischen geändert. Bitte den Vorschlag erneut prüfen und das Fahrzeug bestätigen.');
      }
      if(!bmDate(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||!work)return notice('Datum, Uhrzeit und Arbeit prüfen.');
      const balance=el('avd-balance').checked,inPlace=s.target.surface==='st';
      const remembered=inPlace&&_st.kundeId===f.kundeId&&_st.fahrzeugId===f.id&&_st.tireChoice?{..._st.tireChoice}:null;
      if(inPlace)stSyncFelder();close(false);if(AA.isOpen)aaToggle();
      if(!inPlace)stOpenFor(f.kundeId,f.id,date);
      else{_st.kundeId=f.kundeId;_st.fahrzeugId=f.id;const k=db.kunden.find(k=>k.id===f.kundeId);_st.kundeName=k.firma||[k.vorname,k.nachname].filter(Boolean).join(' ');}
      _st.datum=date;_st.abholDatum=date;_st.ankunft=time;_st.beschreibung=work+(balance?' mit Auswuchten':' ohne Auswuchten');_st.tireChoice=remembered?{...remembered,balance}:null;
      stRender();stSuggest();stTeamRefresh();notice('');return;
    }
    if(plan.kind==='lines'){
      if(!el('avd-reviewed').checked)return notice('Bitte Zuordnung, Mengen und Preise prüfen.');
      const rows=[...dialog().querySelectorAll('[data-avd-row]')].map((node,i)=>{
        const price=node.querySelector('[data-avd-price]').value;
        return {...plan.rows[i],description:node.querySelector('[data-avd-description]').value.trim(),qty:Number(node.querySelector('[data-avd-qty]').value),price:price===''?null:Number(price)};
      });
      if(rows.some(r=>!r.description||!Number.isFinite(r.qty)||r.qty<=0||r.qty>10000||r.price!==null&&(!Number.isFinite(r.price)||r.price<0||r.price>999999)))return notice('Beschreibung, Menge oder Preis korrigieren.');
      const key=ahVoiceCore.key(el('avd-text').value,{garage:s.garage,actor:s.actor,role:s.role,mode:s.mode,job:s.target.job,kid:s.target.kid,fid:s.target.fid});
      const target=s.target;
      const job=target.job&&db.auftraege.find(a=>a.id===target.job);
      const existing=target.surface==='editor'?[..._apos,..._amat]:[...(job?.positionen||[]),...(job?.material||[])];
      const changed=rows.some((r,i)=>{const p=existing.find(p=>p.voiceKey===key+'|'+i);return p&&
        (p.beschreibung!==r.description||Number(p.menge)!==r.qty||p.einheit!==r.unit||(p.preis===''?null:Number(p.preis))!==r.price);});
      if(changed){
        notice('Dieser Vorschlag wurde bereits übernommen. Die neue Korrektur ist noch nicht übernommen. Bitte die vorhandenen Positionen im Auftrag bearbeiten.');
        if(!el('avd-existing')){const b=document.createElement('button');b.id='avd-existing';b.textContent='Vorhandene Positionen bearbeiten';b.onclick=()=>{close(false);if(AA.isOpen)aaToggle();if(target.surface!=='editor'){ahSheet.close();openModal('auftrag',target.job);}aeShowPane('work');};el('avd-preview').append(b);}
        return;
      }
      close(false);if(AA.isOpen)aaToggle();
      if(target.surface!=='editor'){ahSheet.close();openModal('auftrag',target.job);}
      const present=new Set([..._apos,..._amat].map(p=>p.voiceKey).filter(Boolean));
      rows.forEach((r,i)=>{
        const voiceKey=key+'|'+i;if(present.has(voiceKey))return;
        const p={beschreibung:r.description,menge:r.qty,preis:r.price===null?'':r.price,preisUnbekannt:r.price===null,einheit:r.unit,voiceKey};
        if(r.kind==='arbeit')addApos(p);else addAmat(p);present.add(voiceKey);
      });
      aeShowPane('work');showToast('Positionen im Auftragsentwurf. Mengen und offene Preise prüfen.','info');return;
    }
    if(plan.kind==='promise'){
      const draft={fid:s.target.fid,kid:s.target.kid,text:val('avd-promise').trim(),qty:1,kind:'service',garage:s.garage,actor:s.actor,epoch:s.epoch};
      if(!draft.text)return notice('Bitte den Umfang der Zusage ergänzen.');
      promises.set(draft.fid,draft);
      if(globalThis.ahVehicleHistory?.preparePromise){close(false);globalThis.ahVehicleHistory.preparePromise(draft);return;}
      el('avd-apply').disabled=true;notice('Zusageentwurf vorbereitet. Noch keine Leistung gutgeschrieben.');
    }
  }
  function promiseDraft(fid){const d=promises.get(Number(fid)),f=db.fahrzeuge.find(f=>f.id===Number(fid)&&!f.geloescht);if(d&&f?.kundeId!==d.kid){promises.delete(Number(fid));return null;}return manager()&&d&&d.epoch===AH_SYNC.epoch&&d.garage===AH_SYNC.garage&&d.actor===AH_SYNC.actor?{...d}:null;}
  function intercepts(text){const k=ahVoiceCore.parse(text,{today:isoDate(0)}).kind;return ['appointment','lines','promise'].includes(k)||k==='invoices'&&/zeig|öffne|offne/i.test(text);}
  setInterval(invalidate,1000);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop('Aufnahme beendet. Text prüfen.');});
  window.addEventListener('pagehide',()=>stop());
  return {open,close,preview,reset,mic,promiseDraft,intercepts};
})();
