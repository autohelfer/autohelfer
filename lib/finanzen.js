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
    printed=null;viewed=null;
    el('modal-rechnung-detail')?.classList.remove('open');
    el('rd-content')?.replaceChildren();
    el('fin-correction')?.dismiss();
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
    // Der bisherige Generator verwendet das ursprüngliche Rechnungstotal.
    // Sobald das irreführend wäre, den Text direkt aus der Belegrevision bilden.
    const generator=el('btn-ki-gen')?.closest('details');
    if(generator)generator.hidden=!!adjusted;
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
        · erfasst ${esc(stamp(e.at))} · ${esc(e.name||e.actor)} · Vorgang ${esc(e.id)}</small></li>`;
    });
    return `<ul>${payments(r).map(p=>movement(r,p)).join('')}${entries.join('')}</ul>`;
  }
  function correction(r,initial){
    const mi=rMahnInfo(r),paid=Number(r.bezahlt||0);
    const readOnly=r.status==='storniert'&&!(r.held&&paid>0);
    const targets=db.rechnungen.filter(b=>(!r.held||r.kundeId===b.kundeId)&&b._rev&&!b.geloescht&&b.id!==r.id&&rMahnInfo(b).offen);
    const available=[];
    if(paid>0)available.push('refund',...(targets.length?['transfer']:[]));
    if(paid>0&&!r.held){
      available.push('reverse');
      if(!r.minderung)available.push('hold');
    }
    if(mi.offen&&rSaldo(r)===0)available.unshift('waive');
    if(rSaldo(r)>0)available.push('loss');
    if(!r.held)available.push('credit','extra');
    const ov=riPaymentOverlay('fin-correction',r,rechnungNr(r)+' · Zahlungsverlauf',`
      <strong>Offen CHF ${chf(mi.offenMitGebuehr)}</strong>${summary(r)}
      ${history(r)}
      ${readOnly?'<div class="ri-pay-actions"><button data-dismiss>Schliessen</button></div>':`
      <form>
        <label for="fin-kind">Korrektur durch die Leitung</label>
        <select class="form-select" id="fin-kind" required><option value="">Vorgang wählen</option>
          ${available.map(k=>'<option value="'+k+'">'+kinds[k]+'</option>').join('')}</select>
        <p id="fin-help"></p>
        <label hidden>Zielrechnung<select class="form-select" id="fin-target" required>
          <option value="">Bitte wählen</option>${targets.map(b=>{
            const k=b.snapshot?.kunde||db.kunden.find(k=>k.id===b.kundeId);
            return `<option value="${esc(b.id)}">${esc(rechnungNr(b))} · ${esc(k?.firma||k?.nachname||'')} · offen CHF ${chf(rMahnInfo(b).offenMitGebuehr)}</option>`;
          }).join('')}</select></label>
        <label hidden>Zahlungsart<select class="form-select" id="fin-method" required>
          <option value="">Bitte wählen</option><option>Bar</option><option>Twint</option><option>Karte</option><option>Überweisung</option>
        </select></label>
        <label hidden>Empfangskonto laut Bankauszug (IBAN)
          <input class="form-input" id="fin-account" required value="${esc(FIRMA.iban||r.snapshot?.firma?.qr_iban||'')}">
        </label>
        <label>Betrag in CHF<input class="form-input" id="fin-amount" required type="number" inputmode="decimal" min="0.05" step="0.05"></label>
        <label>Buchungstag<input class="form-input" id="fin-booked" type="date" min="${esc(r.datum)}" max="${finToday()}" value="${finToday()}" required></label>
        <label>Begründung<input class="form-input" id="fin-reason" minlength="3" maxlength="240" required></label>
        <label><span id="fin-proof-label">Beleg- oder Entscheidnummer</span><input class="form-input" id="fin-proof" minlength="2" maxlength="100" required></label>
        <label><input type="checkbox" required id="fin-confirm"> Nachweis und Betrag geprüft</label>
        <div class="ri-pay-actions"><button type="button" data-dismiss>Abbrechen</button><button id="fin-save">Buchen</button></div>
      </form>`}`);
    if(readOnly)return;
    const form=ov.querySelector('form'),kind=el('fin-kind'),amount=el('fin-amount'),target=el('fin-target'),method=el('fin-method');
    const confirm=el('fin-confirm'),save=el('fin-save');
    let version=0;
    form.oninput=e=>{version++;if(e.target!==confirm)confirm.checked=false;};
    const account=el('fin-account');
    method.onchange=()=>{
      const bank=kind.value==='extra'&&method.value==='Überweisung';
      account.parentElement.hidden=account.disabled=!bank;
      el('fin-proof-label').textContent=bank?'Bankkennung aus dem Kontoauszug (AcctSvcrRef)':'Beleg- oder Entscheidnummer';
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
        credit:'Nur geprüfte externe Gutschriften zuordnen. Die MWST-Korrektur erfolgt separat.',
        loss:'Nur uneinbringliche Forderungen mit Abschreibungsentscheid. MWST separat prüfen.',
        waive:'Der Entscheid betrifft ausschliesslich die noch offene Gebühr.'
      })[k]||'';
      amount.value=k==='waive'?mi.offenMitGebuehr.toFixed(2):k==='hold'?paid.toFixed(2):'';
      amount.readOnly=k==='waive'||k==='hold';
      save.textContent=k==='hold'?'Stornieren und Guthaben erfassen':'Buchen';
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
      if(row.kind==='transfer'){
        const dest=targets.find(b=>b.id===Number(target.value));
        row.target=dest.id;row.targetRev=dest._rev;
      }
      const checked=version;
      save.disabled=true;
      try{
        if(!await fresh(r)||!ov.isConnected||!confirm.checked||version!==checked)return;
        if(row.target&&find(row.target)?._rev!==row.targetRev){
          ov.dismiss();showToast('Zielrechnung geändert. Zuordnung erneut prüfen.','warning');return;
        }
        if(await ahBills.settle(row))ov.dismiss();
      }finally{save.disabled=false;}
    };
  }
  return {reset,track,invalidate,fresh,print,link,guardLinks,summary,daily,detail,correction};
})();
