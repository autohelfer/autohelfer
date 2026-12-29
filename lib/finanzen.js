// Zahlungsstand immer aus der Belegrevision ableiten. Keine eigene lokale Buchhaltung.
globalThis.ahFin=(()=>{
  const kinds={
    hold:'Stornieren und Kundenguthaben behalten',refund:'Rückzahlung nachweisen',transfer:'Auf andere Rechnung umbuchen',
    reverse:'Fehleintrag gegenbuchen',extra:'Mehrzahlung erfassen',
    credit:'Kundengutschrift zuordnen',loss:'Forderung abschreiben',
    waive:'Restliche Mahngebühr erlassen',receive:'Umbuchung erhalten'
  };
  const find=id=>db.rechnungen.find(r=>r.id===Number(id)&&!r.geloescht);
  const stamp=at=>at&&Number.isFinite(Date.parse(at))?new Date(at).toLocaleString('de-CH',{timeZone:'Europe/Zurich'}):'unbekannt';
  let printed=null,viewed=null;
  function reset(){
    printed=null;viewed=null;reviewSeq++;
    el('fin-list')?.replaceChildren();
    if(el('fin-reviews'))el('fin-reviews').open=false;
    el('modal-rechnung-detail')?.classList.remove('open');
    el('rd-content')?.replaceChildren();
    el('fin-correction')?.remove();
    el('fin-movements').replaceChildren();
    el('fin-date').value='';
    el('fin-day').open=false;
  }
  function track(overlay,r){
    printed={overlay,id:r.id,rev:r._rev};
  }
  function invalidate(rows){
    if(viewed&&el('modal-rechnung-detail')?.classList.contains('open')){
      const current=rows.get(viewed.id);
      if(!current||current.geloescht){
        el('modal-rechnung-detail').classList.remove('open');
        viewed=null;
      }else if(current._rev!==viewed._rev)detail(current);
    }
    if(!printed||rows.get(printed.id)?._rev===printed.rev)return;
    printed.overlay.remove();
    printed=null;
    try{sessionStorage.removeItem('ah_print_doc');}catch{}
  }
  async function fresh(r,run){
    const epoch=AH_SYNC.epoch;
    if(!r||!r._rev||ahBills.busy||AH_SYNC.phase!=='ready'){
      showToast('Zuerst die Rechnung synchronisieren.','warning');return false;
    }
    await ahBills.refresh();
    if(epoch!==AH_SYNC.epoch)return false;
    const current=find(r.id);
    if(!current||current._rev!==r._rev||ahBills.busy||ahBills.pending()||AH_SYNC.phase!=='ready'){
      const hint=current&&current._rev!==r._rev?'Aktuell offen CHF '+chf(rMahnInfo(current).offenMitGebuehr)+'. ':'';
      showToast(hint+'Rechnungsstand prüfen und erneut auswählen.','warning');return false;
    }
    run?.(current);
    return true;
  }
  function print(id,reminder=false){
    return fresh(find(id),r=>reminder?generatePdfMahnung(r.id):generatePdfRechnung(r.id));
  }
  function link(id){return fresh(find(id),r=>walleeZahlungslink(r.id));}
  function guardLinks(container,r){
    for(const a of container.querySelectorAll('a[href^="mailto:"],a[href^="https://wa.me/"]')){
      a.onclick=async event=>{
        event.preventDefault();
        if(!await fresh(r)||!a.isConnected||a.closest('dialog:not([open])'))return;
        if(a.target==='_blank')window.open(a.href,'_blank','noopener');
        else location.href=a.href;
      };
    }
  }
  function summary(r){
    const mi=rMahnInfo(r);
    const fees=roundRp(mi.offenMitGebuehr-rSaldo(r));
    const info=[];
    if(r.bezahlt&&!r.held)info.push('Zugeordnet CHF '+chf(r.bezahlt));
    if(r.minderung)info.push('Minderung CHF '+chf(r.minderung));
    if(mi.offen&&mi.gebuehr)info.push('Offene Rechnung CHF '+chf(rSaldo(r))+' · Offene Gebühr CHF '+chf(fees));
    if(mi.guthaben)info.push('Guthaben CHF '+chf(mi.guthaben)+' zur Klärung');
    return info.map(line=>'<p>'+esc(line)+'</p>').join('');
  }
  // Nur den Zahlungsstand aktualisieren, damit andere Eingaben im Detail
  // bei einem Abgleich mit einem zweiten Gerät erhalten bleiben.
  function detail(r){
    viewed=r;
    const panel=el('fin-detail');
    const mi=rMahnInfo(r);
    const adjusted=!mi.offen||Number(r.bezahlt)>0||r.minderung||r.waived||mi.stufe||r.finEvents?.length;
    panel.replaceChildren();
    if(!adjusted)return;
    const nr=rechnungNr(r);
    const state=r.status==='storniert'?'Storniert. Keine Zahlung erforderlich.':
      !mi.offen?'Ausgeglichen. Keine weitere Zahlung erforderlich.':
      (Number(r.bezahlt)>0?'Bereits bezahlt CHF '+chf(r.bezahlt)+' · ':'')+
      'Noch offen CHF '+chf(mi.offenMitGebuehr)+(mi.gebuehr?' inkl. Mahngebühr.':'.');
    const text='Rechnung '+nr+' · '+state;
    panel.innerHTML=`<strong>${esc(state)}</strong>
      ${mi.guthaben?'<p>Guthaben CHF '+chf(mi.guthaben)+'</p>':''}
      ${r.minderung?'<p>Minderung CHF '+chf(r.minderung)+'</p>':''}
      <p>${mi.offen?'Frühere Zahlteile bleiben unverändert. Bitte nur den aktuellen Zahlteil verwenden.':'Frühere Zahlteile bitte nicht mehr verwenden.'}</p>
      <button type="button" class="btn btn-secondary">Zahlungsstand kopieren</button>`;
    const button=panel.querySelector('button');
    button.disabled=!r._rev;
    button.onclick=async()=>{
      if(!await fresh(r)||!button.isConnected||!panel.closest('.open'))return;
      try{
        await navigator.clipboard.writeText(text);
        button.textContent='Kopiert';
      }catch{
        showToast('Bitte den aktuellen Zahlungsstand markieren und kopieren.','warning');
      }
    };
  }
  function payments(r){
    if(Array.isArray(r.zahlungen)&&r.zahlungen.length)return r.zahlungen;
    return Number(r.bezahlt)>0?[{betrag:r.bezahlt,datum:r.bezahltAm,art:r.zahlungsart}]:[];
  }
  function movement(r,p){
    const at=p.erfasstAm;
    return `<li><b>${esc(p.art||'Unbekannt')} · CHF ${chf(p.betrag)}</b>
      <small>${esc(rechnungNr(r))} vom ${esc(formatDateDE(r.datum))} · Zahlungstag ${esc(formatDateDE(p.datum)||'unbekannt')}
      · erfasst ${esc(stamp(at))}${p.actor?' · '+esc(p.actor):''}</small></li>`;
  }
  function daily(){
    const view=el('fin-day'),input=el('fin-date');
    if(!view||!input)return;
    view.ontoggle=daily;input.onchange=daily;
    if(!view.open)return;
    if(!input.value)input.value=finToday();
    const html=[],totals=new Map();
    let total=0,missing=0;
    for(const r of db.rechnungen){
      if(!r._rev||r.geloescht)continue;
      for(const p of payments(r)){
        if(!p.datum){missing++;continue;}
        if(p.datum!==input.value)continue;
        html.push(movement(r,p));
        if(['Umbuchung ausgehend','Umbuchung eingehend'].includes(p.art))continue;
        const cents=Math.round(Number(p.betrag)*100),method=p.art||'Unbekannt';
        total+=cents;
        totals.set(method,(totals.get(method)||0)+cents);
      }
    }
    el('fin-movements').innerHTML=`<p><strong>Netto erfasst CHF ${chf(total/100)}</strong> · ohne Umbuchungen</p>
      <p>${[...totals].map(([method,cents])=>esc(method)+' CHF '+chf(cents/100)).join(' · ')}</p>
      ${missing?'<p>'+missing+' Bewegungen ohne Zahlungstag nicht eingerechnet.</p>':''}
      ${ahBills.pending()?'<p>Abgleich offen. Zahlen vorläufig.</p>':''}
      <ul>${html.join('')}</ul>`;
  }
  function history(r){
    const entries=(r.finEvents||[]).map(e=>{
      const other=e.other&&find(e.other);
      return `<li>${esc(kinds[e.kind])} · CHF ${chf(e.cents/100)}${other?' · '+esc(rechnungNr(other)):''}
        <small>${esc(e.reason)} · ${esc(e.proof)} · ${esc(formatDateDE(e.day))}
        · beantragt von ${esc(e.submittedName||e.submittedBy)} am ${esc(stamp(e.submittedAt))}
        · freigegeben von ${esc(e.name||e.actor)} am ${esc(stamp(e.at))} · Vorgang ${esc(e.id)}</small></li>`;
    });
    return `<ul>${payments(r).map(p=>movement(r,p)).join('')}${entries.join('')}</ul>`;
  }
  let reviewSeq=0;
  const stateNames={approved:'Freigegeben und gebucht',rejected:'Abgelehnt',withdrawn:'Zurückgezogen',pending:'Offen'};
  function reviewCall(action,input={},live=null){
    if(AH_SYNC.phase!=='ready'||CURRENT_PROFILE?.rolle!=='admin'||AH_SYNC.error||AH_SYNC.conflict)
      throw Error('AH_FIN_SYNC');
    return ahSyncRpc('ah_finance_review',{p_actor:AH_SYNC.actor,p_garage:AH_SYNC.garage,
      p_action:action,p_input:live?{...input,live}:input});
  }
  function warning(error){
    const code=error?.message||'';
    const msg=/AH_FIN_ROLE|AH_ADMIN_REQUIRED/.test(code)?'Keine Berechtigung. Die Freigabe braucht eine andere berechtigte Person.':
      /AH_FIN_AUTHOR/.test(code)?'Das Erfassungsrecht ist nicht mehr gültig. Bitte ablehnen und neu erfassen.':
      /AH_FIN_DECIDED/.test(code)?'Schon entschieden. Bitte aktualisieren.':
      /AH_FIN_DUPLICATE/.test(code)?'Dieser Beleg ist bereits erfasst oder zur Prüfung eingereicht.':
      /AH_BILL_CONFLICT/.test(code)?'Rechnungsnummer oder Belegstand prüfen. Bei einer Änderung neu erfassen.':
      /AH_FIN_CUSTOMER/.test(code)?'Guthaben darf nur für denselben Kunden verwendet werden.':
      /AH_FIN_POLICY/.test(code)?'Historische Mahngebühr fehlt. Zuerst den Originalbeleg prüfen.':
      /AH_FIN_SYNC/.test(code)?'Zuerst den Datenabgleich prüfen.':
      /AH_FIN_/.test(code)?'Betrag, Beleg, Buchungstag und Saldo prüfen.':
      'Keine Bestätigung. Vor einer Wiederholung die Korrekturanträge aktualisieren.';
    showToast(msg,'warning');
    return msg;
  }
  async function lookup(number,live){
    const ref=number.trim().toUpperCase(), match=/^R-\d{2}(\d{4,})$/.exec(ref);
    if(!match)throw Error('AH_BILL_CONFLICT');
    return reviewCall('lookup',{id:Number(match[1]),number:ref},live);
  }
  async function board(live=null){
    const wrap=el('fin-reviews'),panel=el('fin-list');
    const seq=++reviewSeq,epoch=AH_SYNC.epoch;
    if(!wrap.open){panel.replaceChildren();return;}
    delete panel.dataset.mode;
    panel.textContent='Anträge werden geladen …';
    try{
      const data=await reviewCall('state',{},live);
      if(seq!==reviewSeq||epoch!==AH_SYNC.epoch||!wrap.open)return;
      if(data.garage!==(live||AH_SYNC.garage))throw Error('AH_FIN_ROLE');
      const scope={test:'Testbetrieb',standard:'Standardbetrieb',live:'Echtbetrieb'}[data.mode];
      const activeLive=data.mode==='live';
      panel.dataset.mode=data.mode;
      const pending=data.requests.filter(q=>q.status==='pending').length;
      const render=q=>{
        const e=q.entry, own=q.author===AH_SYNC.actor;
        const title=kinds[e.kind]+' · CHF '+chf(e.cents/100);
        const source=rechnungNr({id:e.id,datum:q.date});
        const target=e.target?' → '+rechnungNr({id:e.target,datum:q.targetDate}):'';
        const allow=q.status==='pending'&&data.approve&&!own;
        return `<li data-request="${esc(q.id)}">
          <strong>${esc(source+target)} · ${esc(title)}</strong>
          <p>${esc(formatDateDE(e.day))} · ${esc(e.proof)}${e.method?' · '+esc(e.method):''}${e.account?' · '+esc(e.account):''}</p>
          <p>${esc(e.reason)}</p>
          <small>Erfasst von ${esc(q.authorName||q.author)} · ${esc(stamp(q.created))}</small>
          <p>${esc(stateNames[q.status])}${q.decided?' · '+esc(q.reviewerName||'')+' · '+esc(stamp(q.decided)):''}${q.note?' · '+esc(q.note):''}</p>
          ${q.status==='pending'&&q.stale?'<p>Beleg geändert. Bitte neu erfassen.</p>':''}
          ${q.status==='pending'&&own?'<p>Eine zweite Person muss freigeben.</p><button class="btn btn-secondary" data-decision="withdraw">Zurückziehen</button>':''}
          ${allow?`<div class="fin-buttons">
            ${q.stale?'':'<button class="btn btn-primary" data-decision="approve">'+(activeLive?'Im Echtbetrieb freigeben':'Prüfen und freigeben')+'</button>'}
            <button class="btn btn-secondary" data-decision="reject">Ablehnen</button></div>`:''}
        </li>`;
      };
      panel.innerHTML=`<div class="fin-buttons"><strong>${esc(scope)} · ${pending} offen</strong>
        <button class="btn btn-secondary" id="fin-refresh">Aktualisieren</button>
        ${data.linked||live?`<button class="btn btn-secondary" id="fin-switch">${live?'Zurück zum Testbetrieb':'Finanzkorrekturen im Echtbetrieb'}</button>`:''}
        </div>
        ${activeLive?'<p class="fin-live-note">Hier werden echte Rechnungen bearbeitet.'+(live?' Das übrige CRM bleibt im Testbetrieb.':'')+'</p>':''}
        ${live&&data.enter?`<form id="fin-search"><label>Rechnungsnummer im Echtbetrieb
          <input class="form-input" id="fin-number" placeholder="R-260001" required></label>
          <button class="btn btn-secondary">Korrektur erfassen</button></form>`:''}
        <p>${data.enter?'Erfassung möglich. ':''}${data.approve?'Du kannst Anträge anderer Personen freigeben.':data.enter?'Die Geschäftsleitung gibt separat frei.':'Kein Korrekturrecht in diesem Betrieb.'}</p>
        <ul>${data.requests.map(render).join('')}</ul>`;
      el('fin-refresh').onclick=()=>board(live);
      if(el('fin-switch'))el('fin-switch').onclick=()=>board(live?null:data.linked);
      if(el('fin-search'))el('fin-search').onsubmit=async event=>{
        event.preventDefault();
        try{
          const r=await lookup(el('fin-number').value,live);
          if(seq===reviewSeq&&epoch===AH_SYNC.epoch)await correction(r,null,live);
        }catch(error){if(epoch===AH_SYNC.epoch)warning(error);}
      };
      for(const btn of panel.querySelectorAll('[data-decision]'))btn.onclick=async()=>{
        const action=btn.dataset.decision,id=btn.closest('li').dataset.request;
        const q=data.requests.find(r=>r.id===id),e=q.entry;
        const input={id}, approve=action==='approve';
        if(action==='reject'){
          const note=window.prompt('Weshalb wird dieser Antrag abgelehnt?')?.trim();
          if(!note)return;
          if(note.length<3||note.length>240)return showToast('Bitte 3 bis 240 Zeichen angeben.','warning');
          input.note=note;
        }
        const label=approve?(activeLive?'Im Echtbetrieb buchen':'Freigeben und buchen'):action==='reject'?'Ablehnen':'Zurückziehen';
        const target=e.target?' → '+rechnungNr({id:e.target,datum:q.targetDate}):'';
        const check=[scope,rechnungNr({id:e.id,datum:q.date})+target,kinds[e.kind],'CHF '+chf(e.cents/100),e.proof,formatDateDE(e.day)].join(' · ');
        if(!await appConfirm(label,check,label,true)||seq!==reviewSeq||epoch!==AH_SYNC.epoch||!btn.isConnected)return;
        btn.disabled=true;
        try{
          await reviewCall(action,input,live);
          if(epoch!==AH_SYNC.epoch)return;
          showToast(approve?'Korrektur freigegeben und gebucht.':action==='reject'?'Antrag abgelehnt.':'Antrag zurückgezogen.','success');
          if(approve&&!live){await ahBills.refresh();await ahSyncRefresh();}
          if(seq===reviewSeq&&epoch===AH_SYNC.epoch)await board(live);
        }catch(error){if(epoch===AH_SYNC.epoch)warning(error);}
        finally{btn.disabled=false;}
      };
    }catch(error){
      if(seq===reviewSeq&&epoch===AH_SYNC.epoch)panel.textContent=warning(error);
    }
  }
  async function correction(r,initial,live=null){
    const epoch=AH_SYNC.epoch;
    let policy;
    try{policy=await reviewCall('state',{},live);}
    catch(error){if(epoch===AH_SYNC.epoch)warning(error);return;}
    if(epoch!==AH_SYNC.epoch||policy.garage!==(live||AH_SYNC.garage)||el('fin-correction'))return;
    if(!live&&find(r.id)?._rev!==r._rev)return warning(Error('AH_BILL_CONFLICT'));
    const paid=Number(r.bezahlt||0),due=rSaldo(r,Number(r.fee||0));
    const mi=live?{offen:due>0,offenMitGebuehr:due}:rMahnInfo(r);
    const readOnly=!policy.enter||r.status==='storniert'&&!(r.held&&paid>0);
    const targets=live?[]:db.rechnungen.filter(b=>(!r.held||r.kundeId===b.kundeId)&&b._rev&&!b.geloescht&&b.id!==r.id&&rMahnInfo(b).offen);
    const available=[];
    if(paid>0)available.push('refund',...(live||targets.length?['transfer']:[]));
    if(paid>0&&!r.held){
      available.push('reverse');
      if(!r.minderung&&!r.reduced)available.push('hold');
    }
    if(mi.offen&&rSaldo(r)===0)available.unshift('waive');
    if(rSaldo(r)>0)available.push('loss');
    if(!r.held)available.push('credit','extra');
    const ov=riPaymentOverlay('fin-correction',r,(policy.mode==='live'?'Echtbetrieb · ':policy.mode==='test'?'Testbetrieb · ':'')+rechnungNr(r)+' · Zahlungsverlauf',`
      <strong>Offen CHF ${chf(mi.offenMitGebuehr)}</strong>${live?'<p>Zugeordnet CHF '+chf(paid)+'</p>':summary(r)+history(r)}
      ${policy.mode==='live'?'<p class="fin-live-note">Dieser Antrag betrifft eine echte Rechnung. Die Geschäftsleitung bucht erst nach Prüfung.</p>':''}
      ${!policy.enter?'<p>Keine Berechtigung zur Erfassung in diesem Betrieb.</p>':''}
      ${readOnly?'<div class="ri-pay-actions"><button data-dismiss>Schliessen</button></div>':`
      <form>
        <label for="fin-kind">Korrektur zur Freigabe einreichen</label>
        <select class="form-select" id="fin-kind" required><option value="">Vorgang wählen</option>
          ${available.map(k=>'<option value="'+k+'">'+kinds[k]+'</option>').join('')}</select>
        <p id="fin-help"></p>
        <label hidden>Zielrechnung${live?'<input class="form-input" id="fin-target" required placeholder="R-260001">':`<select class="form-select" id="fin-target" required>
          <option value="">Bitte wählen</option>${targets.map(b=>{
            const k=b.snapshot?.kunde||db.kunden.find(k=>k.id===b.kundeId);
            return `<option value="${esc(b.id)}">${esc(rechnungNr(b))} · ${esc(k?.firma||k?.nachname||'')} · offen CHF ${chf(rMahnInfo(b).offenMitGebuehr)}</option>`;
          }).join('')}</select>`}</label>
        <label hidden>Zahlungsart<select class="form-select" id="fin-method" required>
          <option value="">Bitte wählen</option><option>Bar</option><option>Twint</option><option>Karte</option><option>Überweisung</option>
        </select></label>
        <label hidden>Empfangskonto laut Bankauszug (IBAN)
          <input class="form-input" id="fin-account" required value="${esc(live?'':FIRMA.iban||r.snapshot?.firma?.qr_iban||'')}">
        </label>
        <label>Betrag in CHF<input class="form-input" id="fin-amount" required type="number" inputmode="decimal" min="0.05" step="0.05"></label>
        <label>Buchungstag<input class="form-input" id="fin-booked" type="date" min="${esc(r.datum)}" max="${finToday()}" value="${finToday()}" required></label>
        <label>Begründung<input class="form-input" id="fin-reason" minlength="3" maxlength="240" required></label>
        <label><span id="fin-proof-label">Beleg- oder Entscheidnummer</span><input class="form-input" id="fin-proof" minlength="2" maxlength="100" required></label>
        <label><input type="checkbox" required id="fin-confirm"> ${policy.mode==='live'?'Echtbetrieb bestätigt. ':''}Nachweis und Betrag geprüft</label>
        <div class="ri-pay-actions"><button type="button" data-dismiss>Abbrechen</button><button id="fin-save">Einreichen</button></div>
      </form>`}`);
    if(readOnly)return;
    const form=ov.querySelector('form'),kind=el('fin-kind'),amount=el('fin-amount'),target=el('fin-target'),method=el('fin-method');
    const confirm=el('fin-confirm'),save=el('fin-save');
    let version=0,attempt=null;
    const dismiss=ov.dismiss;
    ov.dismiss=()=>{
      if(save.disabled)return;
      if(!version||window.confirm('Eingaben verwerfen?'))dismiss();
    };
    form.oninput=e=>{version++;if(e.target!==confirm)confirm.checked=false;};
    const account=el('fin-account');
    method.onchange=()=>{
      const bank=kind.value==='extra'&&method.value==='Überweisung';
      account.parentElement.hidden=account.disabled=!bank;
      el('fin-proof-label').textContent=bank?'Bankkennung aus dem Kontoauszug (AcctSvcrRef)':
        ['credit','loss'].includes(kind.value)?'Externe Belegnummer':'Beleg- oder Entscheidnummer';
    };
    kind.onchange=()=>{
      const k=kind.value;
      method.parentElement.hidden=method.disabled=k!=='extra';
      target.parentElement.hidden=target.disabled=k!=='transfer';
      method.onchange();
      el('fin-help').textContent=({
        hold:'Die Rechnung wird storniert. Der ganze zugeordnete Betrag bleibt als Guthaben dieses Kunden erhalten. Es wird kein Geld überwiesen.',
        refund:'Nur bereits ausgeführte Rückzahlungen mit Zahlungsnachweis erfassen. Es wird kein Geld überwiesen.',
        reverse:'Nur für irrtümlich erfasste Zahlungseingänge. Der Eintrag bleibt sichtbar.',
        transfer:'Der Betrag wird gleichzeitig von dieser Rechnung abgezogen und dem Ziel zugeordnet.',
        extra:'Ganzen neuen Eingang mit eindeutiger Belegnummer erfassen. Der Überschuss bleibt als Guthaben sichtbar.',
        credit:'Nur geprüfte externe Gutschriften zuordnen. MWST separat mit der Treuhand klären.',
        loss:'Nur uneinbringliche Forderungen mit externem Abschreibungsbeleg erfassen. MWST separat mit der Treuhand klären.',
        waive:'Der Entscheid betrifft ausschliesslich die noch offene Gebühr.'
      })[k]||'';
      amount.value=k==='waive'?mi.offenMitGebuehr.toFixed(2):k==='hold'?paid.toFixed(2):'';
      amount.readOnly=k==='waive'||k==='hold';
      save.textContent=policy.mode==='live'?'Im Echtbetrieb einreichen':'Zur Freigabe einreichen';
      amount.min=k==='extra'?(mi.offenMitGebuehr+0.05).toFixed(2):'0.05';
      amount.max=k==='extra'?'':String(k==='credit'?roundRp(rBrutto(r)-Number(r.minderung||0)):k==='loss'?rSaldo(r):k==='waive'?mi.offenMitGebuehr:paid);
    };
    if(initial)kind.value=initial;
    kind.onchange();
    form.onsubmit=async event=>{
      event.preventDefault();
      if(save.disabled||!confirm.checked)return;
      const row={id:r.id,rev:r._rev,kind:kind.value,cents:Math.round(amount.valueAsNumber*100),
        day:el('fin-booked').value,reason:el('fin-reason').value.trim(),proof:el('fin-proof').value.trim()};
      if(row.kind==='extra')row.method=method.value;
      if(!account.disabled){
        row.account=account.value.replace(/\s/g,'').toUpperCase();
        if(!firmaCheckIban(row.account).valid)return showToast('IBAN gemäss Bankauszug prüfen.','warning');
      }
      const checked=version;
      save.disabled=true;
      try{
        if(row.kind==='transfer'){
          const dest=live?await lookup(target.value,live):targets.find(b=>b.id===Number(target.value));
          if(!dest)throw Error('AH_BILL_CONFLICT');
          row.target=dest.id;row.targetRev=dest._rev;
        }
        if(!live&&!await fresh(r))return;
        if(epoch!==AH_SYNC.epoch||!ov.isConnected||!confirm.checked||version!==checked)return;
        if(!live&&row.target&&find(row.target)?._rev!==row.targetRev)throw Error('AH_BILL_CONFLICT');
        const body=JSON.stringify(row);
        if(attempt?.body!==body)attempt={body,id:ahSyncUuid()};
        const answer=await reviewCall('submit',{entry:row,id:attempt.id},live);
        if(epoch!==AH_SYNC.epoch)return;
        dismiss();
        showToast(answer.status==='pending'?'Zur Freigabe eingereicht. Noch nicht gebucht.':'Antrag bereits entschieden.','success');
        if(el('fin-reviews').open)await board(live);
      }catch(error){if(epoch===AH_SYNC.epoch)warning(error);}
      finally{save.disabled=false;}
    };
  }
  return {reset,board,track,invalidate,fresh,print,link,guardLinks,summary,daily,detail,correction};
})();
