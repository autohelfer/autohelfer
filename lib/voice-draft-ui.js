/* Bewusste Spracheingabe: korrigierbarer Text, vorhandene CRM-Entwürfe, kein Versand. */
const ahVoiceDraft=(()=>{
  const dialog=()=>el('avd-dialog');
  const manager=()=>ahSales.allowed();
  const ready=()=>CURRENT_PROFILE?.aktiv!==false&&AH_SYNC.phase==='ready'&&AH_SYNC.garage===String(CURRENT_PROFILE?.garage_id)&&AH_SYNC.actor===CURRENT_USER?.id&&AH_SYNC.actor===CURRENT_PROFILE?.id&&AH_SYNC.garage===ahStorage.garage&&m51.live()===ahStorage.live;
  const actionKinds=new Set(['move_job','worker_day','tomorrow','inactive_year','tire_offer']);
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
    if(!s||s!==active||!dialog().open||!ready()||s.epoch!==AH_SYNC.epoch||s.garage!==AH_SYNC.garage||s.actor!==AH_SYNC.actor||s.role!==CURRENT_PROFILE?.rolle||s.mode!==(document.documentElement.dataset.m51||'standard')||s.storageLive!==ahStorage.live)return false;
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
    if(!ready()||s.epoch!==AH_SYNC.epoch||s.garage!==AH_SYNC.garage||s.actor!==AH_SYNC.actor||s.actor!==CURRENT_USER?.id||s.role!==CURRENT_PROFILE?.rolle||s.garage!==String(CURRENT_PROFILE?.garage_id)||CURRENT_PROFILE?.aktiv===false||s.mode!==(document.documentElement.dataset.m51||'standard')||s.storageLive!==ahStorage.live){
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
    ahDesk.stopVoice();stop();el('avd-preview').replaceChildren();s.plan=null;s.review=(s.review||0)+1;const version=generation;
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
    const s=active={target,epoch:AH_SYNC.epoch,garage:AH_SYNC.garage,actor:AH_SYNC.actor,role:CURRENT_PROFILE?.rolle,mode:document.documentElement.dataset.m51||'standard',storageLive:ahStorage.live,plan:null};
    dialog().innerHTML=`<header><h2 id="avd-title">Sprache oder Text</h2><button type="button" id="avd-close" aria-label="Sprachentwurf schliessen">Schliessen</button></header>
      <div class="avd-body"><p id="avd-target"></p><label for="avd-text">Text prüfen und korrigieren</label>
      <textarea id="avd-text" rows="3" maxlength="1000" placeholder="Was möchtest Du vorbereiten?"></textarea>
      <button type="button" id="avd-mic" aria-pressed="false">Aufnahme starten</button><p id="avd-status" role="status" aria-live="polite"></p>
      <div id="avd-preview"></div></div><footer><button type="button" id="avd-review">Vorschlag prüfen</button></footer>`;
    el('avd-target').textContent=target.job?'Auftrag '+auftragNr(db.auftraege.find(a=>a.id===target.job)):
      target.fid?'Fahrzeug · '+(db.fahrzeuge.find(f=>f.id===target.fid)?.kennzeichen||'Zuordnung prüfen'):'CRM · noch keinem Fahrzeug zugeordnet';
    el('avd-text').value=text||caches.get(cacheKey(s))||'';
    el('avd-close').onclick=()=>close();el('avd-mic').onclick=mic;el('avd-review').onclick=preview;
    el('avd-text').oninput=()=>{stop();s.plan=null;s.review=(s.review||0)+1;el('avd-preview').replaceChildren();notice('Text geändert. Vorschlag erneut prüfen.');};
    dialog().onclose=()=>{if(!dialog().open)close(false);};
    dialog().oncancel=e=>{e.preventDefault();close();};
    dialog().showModal();el('avd-text').focus();
    if(!window.SpeechRecognition&&!window.webkitSpeechRecognition)notice('Spracherkennung fehlt. Text direkt eingeben.');
    if(record)mic();
  }
  const jobBasis=a=>JSON.stringify(a);
  const moveAllowed=a=>!!a&&!a.geloescht&&a.auftragstyp!=='intern'&&a.typ!=='intern'&&
    ['geplant','offen'].includes(a.status)&&!a.schnellinfo&&!a.eingetroffenAm&&!a.abgeholtAm&&
    !(a.zeiterfassung||[]).some(x=>x.start)&&!mechHatLaufendeSession(a)&&!mechIstPausiert(a);
  function moveCandidates(raw){
    const cars=ahVoiceCore.vehicles(raw,db.fahrzeuge,db.kunden);
    return db.auftraege.flatMap(a=>{
      const f=cars.find(f=>f.id===a.fahrzeugId&&f.kundeId===a.kundeId);
      return Number.isSafeInteger(a.id)&&db.auftraege.filter(j=>j.id===a.id).length===1&&moveAllowed(a)&&f?[{id:a.id,fid:f.id,basis:jobBasis(a),vehicle:vehicleBasis(f),
        label:[auftragNr(a),f.kennzeichen,f.marke,f.modell,a.beschreibung,a.datum&&formatDateDE(a.datum),a.ankunft].filter(Boolean).join(' · ')}]:[];
    });
  }
  function people(plan){
    const staff=loadMitarbeiter().filter(m=>maAktivAm(m,plan.day));
    const rows=staff.map(m=>({id:m.id,name:[m.vorname,m.nachname].filter(Boolean).join(' ').trim()}))
      .filter(m=>m.id&&m.name&&(ahVoiceCore.norm(m.name)===plan.person||ahVoiceCore.norm(m.name).split(' ')[0]===plan.person));
    if(!manager()){
      if(CURRENT_PROFILE?.rolle!=='mechaniker')return [];
      const ownName=[CURRENT_PROFILE.vorname,CURRENT_PROFILE.nachname].filter(Boolean).join(' ').trim();
      if(!ownName)return [];
      const own=mechIdentitaet(ownName);
      return rows.filter(m=>mechGleicherMechaniker(own,mechIdentitaet(m.name)));
    }
    return rows;
  }
  function workerRows(s,id){
    const person=s.people.find(p=>p.id===Number(id));
    if(!person||s.people.some(p=>p.id!==person.id&&ahVoiceCore.norm(p.name)===ahVoiceCore.norm(person.name)))return [];
    return db.auftraege.filter(a=>!a.geloescht&&a.datum===s.plan.day&&mechIstArbeitsauftrag(a)&&
      mechGleicherMechaniker(mechIdentitaet(person.name),mechIdentitaet(a.mechanikerName||a.internMech||'')))
      .sort((a,b)=>String(a.ankunft||'99:99').localeCompare(String(b.ankunft||'99:99')));
  }
  function tireCandidates(target){
    return rvCurrent().filter(c=>(!target.fid||c.f?.id===target.fid)&&c.safe&&!c.order&&
      (c.offer||c.documented&&c.axleReady&&c.dimensionsReady));
  }
  async function preview(){
    const s=active;if(!live(s))return invalidate();
    stop();const raw=el('avd-text').value.trim();
    const version=s.review=(s.review||0)+1;
    const plan=s.plan=ahVoiceCore.parse(raw,{today:garageClock().day}),box=el('avd-preview');box.replaceChildren();
    const target=s.target;
    const fail=text=>{s.plan=null;notice(text);};
    const heading=text=>'<h3>'+esc(text)+'</h3>';
    let html='';
    if(actionKinds.has(plan.kind)){
      const current=()=>live(s)&&s.review===version&&s.plan===plan&&el('avd-text').value.trim()===raw;
      if(!manager()&&(plan.kind!=='worker_day'||CURRENT_PROFILE?.rolle!=='mechaniker'))return fail('Für diese Auskunft oder Planung fehlt die Berechtigung.');
      try{
        notice('Aktuellen Stand prüfen …');await ahSyncRefresh();
        if(!current())return;
        if(plan.kind==='tomorrow'&&!ahApproval.pendingView()){
          await ahApproval.overview();if(!current())return;
        }
        if(AH_SYNC.error||AH_SYNC.conflict||AH_SYNC.outbox.length||AH_SYNC.storageError)return fail('Datenstand zuerst vollständig abgleichen. Es wurde nichts übernommen.');
        if(plan.kind==='move_job'){
          s.moves=moveCandidates(raw);
          if(!s.moves.length)return fail('Kein sicher zugeordneter, noch nicht begonnener Auftrag gefunden. Kontrollschild und Auftrag prüfen.');
          html=heading('Bestehenden Auftrag verschieben')+'<label>Auftrag bewusst wählen<select id="avd-job"><option value="">Auftrag wählen</option>'+
            s.moves.map(a=>'<option value="'+a.id+'">'+esc(a.label)+'</option>').join('')+'</select></label>'+
            '<div class="avd-pair"><label>Vorgeschlagenes Datum<input id="avd-move-date" type="date" value="'+esc(plan.date)+'"></label><label>Nachmittag · Uhrzeit bewusst wählen<input id="avd-move-time" type="time" step="60"></label></div>'+
            '<p>Nur Datum und die gewählte Ankunftszeit werden im bestehenden Entwurf vorbereitet. Abholung, Dauer, Mechaniker und Ersatzwagen bleiben erhalten und müssen dort geprüft werden. Nichts wird gespeichert.</p>';
        }else if(plan.kind==='worker_day'){
          s.people=people(plan);
          if(!s.people.length)return fail('Keine eindeutig berechtigte Person gefunden. Vollständigen Namen prüfen.');
          if(s.people.some(p=>s.people.some(other=>other.id!==p.id&&ahVoiceCore.norm(other.name)===ahVoiceCore.norm(p.name))))return fail('Der Mitarbeitername ist mehrfach vorhanden. Die Zuordnung zuerst in den Stammdaten klären.');
          html=heading('Heute noch offene Arbeiten')+'<label>Person bestätigen<select id="avd-person">'+(s.people.length>1?'<option value="">Person bewusst wählen</option>':'')+
            s.people.map(m=>'<option value="'+Number(m.id)+'">'+esc(m.name)+'</option>').join('')+'</select></label><div id="avd-worker-rows"></div>';
        }else if(plan.kind==='tomorrow'){
          if(typeof ahToday.tomorrow!=='function')return fail('Die gemeinsame Morgenprüfung ist noch nicht verfügbar.');
          const result=await ahToday.tomorrow();if(!current())return;
          if(!result?.ready||result.day!==plan.day||!Array.isArray(result.rows))return fail('Kalender oder Morgenprüfung nicht aktuell. Bitte zuerst abgleichen.');
          s.tomorrow=result;
          html=heading('Was fehlt für morgen?')+'<p>'+esc(formatDateDE(result.day))+'</p>'+
            (result.rows.length?result.rows.map(r=>'<section><strong>'+esc(r.label)+'</strong><p>'+esc((r.issues||[]).join(' · '))+'</p></section>').join(''):'<p>Keine offenen Hinweise für morgen.</p>');
        }else if(plan.kind==='inactive_year'){
          if(typeof ahSales.inactiveYear!=='function')return fail('Die vorbereitete CRM-Zielgruppe ist noch nicht verfügbar.');
          html=heading('Seit einem Jahr nicht mehr hier')+'<p>Kunden mit letztem abgeschlossenem Besuch vor mindestens zwölf Monaten über alle Fahrzeuge anzeigen. Unbekannte Besuchsdaten sind ausgeschlossen; niemand ist vorausgewählt. Vor einem Kontakt gilt erneut die Kontaktprüfung. Keine Nachricht wird vorbereitet oder versendet.</p>';
        }else{
          if(!rlTodayReady())return fail('Reifenbestand zuerst vollständig abgleichen.');
          if(target.surface==='editor')return fail('Den offenen Auftragsentwurf zuerst speichern oder bewusst schliessen. Danach denselben Reifenbefund aus den Auftragsdetails prüfen.');
          s.tires=tireCandidates(target).map(c=>({key:c.key,identity:rvIdentity(c),label:[c.car,c.r.einlagerungsNr&&'Satz '+c.r.einlagerungsNr,c.label,c.offer&&'Bestehende Offerte '+auftragNr(c.offer)].filter(Boolean).join(' · ')}));
          if(!s.tires.length)return fail('Kein eindeutig zugeordneter, dokumentierter und dimensionierter Reifenbefund für eine Offerte verfügbar. Befund zuerst prüfen.');
          html=heading('Offerte zum Reifenbefund')+'<label>Befund und Radsatz bestätigen<select id="avd-tire">'+
            (!target.fid||s.tires.length!==1?'<option value="">Befund bewusst wählen</option>':'')+
            s.tires.map(c=>'<option value="'+esc(c.key)+'">'+esc(c.label)+'</option>').join('')+'</select></label>'+
            '<p>Die vorhandene Offerte wird wieder geöffnet oder ein bearbeitbarer Entwurf mit offenen Preisen vorbereitet. Es wird nichts gespeichert oder bestellt.</p>';
        }
      }catch{if(current())fail('Stand nicht verfügbar. Bitte erneut prüfen; es wurde nichts übernommen.');return;}
      if(!current())return;
      box.innerHTML=html+'<button type="button" id="avd-apply">'+({move_job:'Im bestehenden Auftrag prüfen',worker_day:'Ausgewählten Tag anzeigen',tomorrow:'Morgenübersicht öffnen',inactive_year:'CRM-Auswahl öffnen',tire_offer:'Offerte prüfen'})[plan.kind]+'</button>';
      const action=el('avd-apply');action.onclick=apply;
      const update=()=>{
        action.disabled=plan.kind==='move_job'?!(val('avd-job')&&val('avd-move-date')&&val('avd-move-time')):plan.kind==='tire_offer'?!val('avd-tire'):plan.kind==='worker_day'?!val('avd-person'):false;
        if(plan.kind==='worker_day'){
          const rows=workerRows(s,val('avd-person'));
          el('avd-worker-rows').innerHTML=!val('avd-person')?'<p>Bitte die Person bewusst wählen.</p>':rows.length?rows.map(a=>'<p>'+esc([a.ankunft,auftragNr(a),a.beschreibung].filter(Boolean).join(' · '))+'</p>').join(''):'<p>Keine offenen Arbeiten für die bestätigte Person.</p>';
        }
      };
      box.oninput=box.onchange=update;update();notice('Auswahl prüfen. Noch nichts geändert.');return;
    }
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
  async function applyAction(s,plan){
    if(s.busy)return;
    if(el('schnelltermin-overlay').classList.contains('open')||
      s.target.surface==='editor'&&plan.kind!=='move_job'||
      document.querySelector('#modal-kunde.open,#modal-fahrzeug.open,#modal-rechnung.open,#modal-reifenlager.open')){
      notice('Den offenen Formularentwurf zuerst speichern oder bewusst schliessen. Er bleibt unverändert erhalten.');return;
    }
    const captured={job:val('avd-job'),date:val('avd-move-date'),time:val('avd-move-time'),
      person:val('avd-person'),tire:val('avd-tire')};
    const sameChoices=()=>JSON.stringify(captured)===JSON.stringify({job:val('avd-job'),date:val('avd-move-date'),time:val('avd-move-time'),person:val('avd-person'),tire:val('avd-tire')});
    const controls=[...el('avd-preview').querySelectorAll('input,select,textarea,button')].map(node=>({node,disabled:node.disabled}));
    s.busy=true;controls.forEach(({node})=>node.disabled=true);
    try{
      await ahSyncRefresh();if(!live(s)||s.plan!==plan)return invalidate();
      if(!sameChoices())throw Error('Auswahl inzwischen geändert. Vorschlag erneut prüfen.');
      if(plan.kind==='tomorrow'&&!ahApproval.pendingView()){
        await ahApproval.overview();if(!live(s)||s.plan!==plan)return invalidate();
      }
      if(AH_SYNC.error||AH_SYNC.conflict||AH_SYNC.outbox.length||AH_SYNC.storageError)throw Error('Datenstand zuerst vollständig abgleichen.');
      if(plan.kind==='worker_day'){
        const person=s.people.find(p=>p.id===Number(captured.person)),fresh=people(plan).find(p=>p.id===person?.id);
        if(!person||!fresh||fresh.name!==person.name||people(plan).some(p=>p.id!==person.id&&ahVoiceCore.norm(p.name)===ahVoiceCore.norm(person.name)))throw Error('Person oder Zugriff geändert. Vollständigen Namen erneut prüfen.');
        if(plan.day!==garageClock().day)throw Error('Der Garagentag hat gewechselt. Frage erneut stellen.');
        close(false);if(AA.isOpen)aaToggle();
        MECHANIC_SESSION.activeTab='heute';MECHANIC_SESSION.dayOffset=0;
        MECHANIC_SESSION.mechFilter=manager()?person.name:'meine';
        showPage('mechaniker');renderMechanik();return;
      }
      if(!manager())throw Error('Die Berechtigung ist nicht mehr gültig.');
      if(plan.kind==='move_job'){
        const candidate=s.moves.find(a=>a.id===Number(captured.job));
        const a=candidate&&db.auftraege.find(a=>a.id===candidate.id),f=a&&db.fahrzeuge.find(f=>f.id===a.fahrzeugId&&f.kundeId===a.kundeId);
        if(!a||!moveAllowed(a)||jobBasis(a)!==candidate.basis||!f||vehicleBasis(f)!==candidate.vehicle)throw Error('Auftrag oder Fahrzeug geändert. Vorschlag erneut prüfen.');
        if(!bmDate(captured.date)||captured.date<garageClock().day||!/^([01]\d|2[0-3]):[0-5]\d$/.test(captured.time))throw Error('Datum und genaue Uhrzeit bewusst wählen.');
        if(s.target.surface==='editor'&&s.target.job!==a.id)throw Error('Den anderen offenen Auftrag zuerst speichern oder bewusst schliessen.');
        const sameEditor=s.target.surface==='editor';close(false);if(AA.isOpen)aaToggle();
        if(!sameEditor){ahSheet.close();openModal('auftrag',a.id);}
        setVal('a-datum',captured.date);el('a-datum-display').textContent=formatDateDE(captured.date);
        const time=el('a-ankunft');
        if(![...time.options].some(o=>o.value===captured.time)){const extra=new Option(captured.time,captured.time);extra.dataset.aeExtra='';time.add(extra);}
        time.value=captured.time;
        el('a-abholdatum').min=captured.date;
        aeShowPane('plan');acPlan.render();ahFormDetails.sync('auftrag');
        el('avd-move-note')?.remove();const note=document.createElement('p');
        note.id='avd-move-note';note.className='ah-attention';note.setAttribute('role','status');
        note.dataset.form=el('modal-auftrag').dataset.avdGeneration;
        note.textContent='Termin im Entwurf: '+formatDateDE(captured.date)+' um '+captured.time+
          '. Noch nicht gespeichert. Bisherige Abholung, Dauer, Mechaniker und Ersatzwagen wurden erhalten. Abholung, Kapazität und Reservation vor dem Speichern prüfen.';
        el('ae-basics').prepend(note);time.focus();return;
      }
      if(plan.kind==='tomorrow'){
        const result=typeof ahToday.tomorrow==='function'&&await ahToday.tomorrow();
        if(!live(s)||s.plan!==plan)return invalidate();
        if(!sameChoices())throw Error('Auswahl inzwischen geändert. Vorschlag erneut prüfen.');
        if(!result?.ready||result.day!==plan.day||JSON.stringify(result)!==JSON.stringify(s.tomorrow))throw Error('Morgenplanung geändert oder nicht aktuell. Vorschlag erneut prüfen.');
        if(typeof ahToday.openTomorrow!=='function')throw Error('Die Morgenübersicht ist noch nicht verfügbar.');
        close(false);if(AA.isOpen)aaToggle();ahToday.openTomorrow();return;
      }
      if(plan.kind==='inactive_year'){
        if(typeof ahSales.inactiveYear!=='function')throw Error('Die CRM-Auswahl ist noch nicht verfügbar.');
        close(false);if(AA.isOpen)aaToggle();ahSales.inactiveYear();return;
      }
      if(plan.kind==='tire_offer'){
        if(!rlTodayReady())throw Error('Reifenbestand zuerst vollständig abgleichen.');
        const selected=s.tires.find(c=>c.key===captured.tire),fresh=selected&&tireCandidates(s.target).find(c=>c.key===selected.key);
        if(!fresh||rvIdentity(fresh)!==selected.identity)throw Error('Reifenbefund oder Offerte geändert. Vorschlag erneut prüfen.');
        close(false);if(AA.isOpen)aaToggle();ahSheet.close();rvOffer(fresh);return;
      }
    }catch(error){if(live(s))notice(error.message||'Stand nicht verfügbar. Bitte erneut prüfen.');}
    finally{if(live(s)){s.busy=false;controls.forEach(({node,disabled})=>{if(node.isConnected)node.disabled=disabled;});}}
  }
  function apply(){
    const s=active;if(!live(s))return invalidate();
    const plan=s.plan;if(!plan||!manager()&&plan.kind!=='worker_day')return notice('Die Berechtigung oder der Entwurf ist nicht mehr gültig.');
    if(actionKinds.has(plan.kind)){void applyAction(s,plan);return;}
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
  function intercepts(text){const k=ahVoiceCore.parse(text,{today:garageClock().day}).kind;return actionKinds.has(k)||['appointment','lines','promise'].includes(k)||k==='invoices'&&/zeig|öffne|offne/i.test(text);}
  new MutationObserver(()=>{
    const note=el('avd-move-note'),root=el('modal-auftrag');
    if(note&&(!root.classList.contains('open')||note.dataset.form!==root.dataset.avdGeneration))note.remove();
  }).observe(el('modal-auftrag'),{attributes:true,attributeFilter:['class','data-avd-generation']});
  setInterval(invalidate,1000);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop('Aufnahme beendet. Text prüfen.');});
  window.addEventListener('pagehide',()=>stop());
  return {open,close,preview,reset,mic,promiseDraft,intercepts};
})();
