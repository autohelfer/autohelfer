// Rechenbasis der Margenkontrolle. Beträge in Rappen, Ziel in Basispunkten.
(() => {
  'use strict';
  const labels = {parts:'Ersatzteile',tyres:'Reifen',oil:'Schmierstoffe',external:'Fremdleistungen',total:'Gesamtauftrag'};
  const cents = chf => Math.round(chf*100);
  const sale = (p,price=p.preis) => cents(posZwischensumme(p.menge,price,p.rabatt??0));
  function decimal(value,places=2){
    const s=String(value??'').trim().replace(',','.');
    if(!s)return null;
    return /^\d{1,8}(?:\.\d{1,4})?$/.test(s)&&(s.split('.')[1]||'').length<=places ? Number(s) : NaN;
  }
  function category(p){
    if(p.typ==='diverses')return 'external';
    if(/(?:motor|getriebe|hydraulik|motoren)öl|^öl\b|\b\d{1,2}w[- ]?\d{2}\b|schmierstoff/i.test(p.beschreibung))return 'oil';
    if(/(?:reifen|pneu)(?:\b|satz)|\b\d{3}\s*\/\s*\d{2}\s*Z?R\s*\d{2}/i.test(p.beschreibung))return 'tyres';
    return 'parts';
  }
  function amounts(rows){
    const result={net:0,arbeit:0,material:0,diverses:0};
    if(!rows.length)return null;
    for(const p of rows){
      if(!['arbeit','material','diverses'].includes(p.typ)||!String(p.beschreibung||'').trim()||
         p.preisUnbekannt||p.preis==null||p.preis===''||!Number.isFinite(+p.preis)||+p.preis<0||
         !Number.isFinite(+p.menge)||+p.menge<=0||p.rabatt===''||!Number.isFinite(+(p.rabatt??0))||
         +p.rabatt<0||+p.rabatt>100)return null;
      const value=sale(p);
      result[p.typ]+=value;result.net+=value;
      if(!Number.isSafeInteger(result.net))return null;
    }
    return result;
  }
  function margin(net,cost,goal){
    if(!Number.isSafeInteger(net)||net<0||!Number.isSafeInteger(cost)||cost<0)return null;
    const delta=net-cost;
    const result={delta,percent:net?delta*100/net:null,required:null,below:false};
    if(Number.isInteger(goal)&&goal>=0&&goal<10000){
      const factor=BigInt(10000-goal);
      const needed=(BigInt(cost)*10000n+factor-1n)/factor;
      result.below=needed>BigInt(net);
      if(needed<=BigInt(Number.MAX_SAFE_INTEGER))result.required=Number(needed);
    }
    return result;
  }
  // Kleinster Preis je Einheit in 5-Rappen-Schritten, der auch nach beiden
  // Rundungen der Rechnungszeile und dem vereinbarten Rabatt das Ziel erreicht.
  function minimum(p,required){
    if(!Number.isSafeInteger(required)||required<=0||+p.rabatt===100)return null;
    let lo=0,hi=199999999;
    const enough=steps=>sale(p,steps*5/100)>=required;
    if(!enough(hi))return null;
    while(lo<hi){
      const mid=Math.floor((lo+hi)/2);
      if(enough(mid))hi=mid;
      else lo=mid+1;
    }
    return lo*5;
  }
  function costsMatch(job,rows){
    const signature=lines=>JSON.stringify(lines.map(p=>[p.typ,p.beschreibung.trim(),+p.menge,p.einheit||'']));
    return signature(job)===signature(rows);
  }
  // AH-MARGIN-MATH-END

  const allowed=()=>ahSettings.manager()&&CURRENT_PROFILE.aktiv===true&&!_mechMode;
  const scope=()=>JSON.stringify([AH_SYNC.epoch,AH_SYNC.actor,AH_SYNC.garage,m51.live()]);
  const job=id=>db.auftraege.find(a=>a.id===id&&!a.geloescht);
  const valid=a=>a&&a.auftragstyp!=='intern'&&a.typ!=='intern'&&!['storniert','fakturiert'].includes(a.status);
  const dialog=()=>el('mc-dialog');
  let watcher,session=0;
  function reset(){
    ++session;clearInterval(watcher);
    const d=dialog();
    if(d){if(d.open)d.close();d.remove();}
  }
  function buttons(){
    const edit=el('mc-edit'),bill=el('mc-invoice');
    edit.hidden=!allowed()||val('a-auftragstyp')==='intern'||(_editAuftragId!=null&&!valid(job(_editAuftragId)));
    bill.hidden=!allowed()||!val('r-auftrag');
  }
  function formRows(a){
    const rows=[];
    for(const [items,key,prefix] of [[_apos,'positionen','ap'],[_amat,'material','am'],[_adiv,'diverses','ad']]){
      for(const p of items){
        if(!p.beschreibung?.trim())continue;
        const i=p._bmIndex;
        if(a&&p.typ==='material'&&Number.isInteger(i)&&
           (ahPartDeclined(a,key,i)||ahFitState(a,key,i)==='nicht_verbaut')){
          const old=a[key]?.[i];
          if(!old||p.beschreibung!==old.beschreibung||+p.menge!==+old.menge||
            (p.artNr||'')!==(old.artNr||'')||(p.lieferant||'')!==(old.lieferant||''))return null;
          continue;
        }
        rows.push({...p,typ:key==='positionen'?p.typ:key,menge:el(prefix+'menge-'+p._id)?.value,
          preis:el(prefix+'preis-'+p._id)?.value,rabatt:key==='diverses'?0:p.rabatt});
      }
    }
    return rows;
  }
  function source(type,id,cart){
    if(!allowed())return null;
    let a,rows,heading,match=true;
    if(type==='invoice'){
      a=job(Number(val('r-auftrag')));
      if(!el('modal-rechnung').classList.contains('open')||!ahCanInvoice(a)||ahInvoiceSource!==ahInvoiceKey(a))return null;
      if(ahBillExcluded(ahJobLines(a,true),_positionen).length)return null;
      heading='Rechnungsentwurf';
      rows=_positionen.map(p=>({...p,menge:el('pmenge-'+p._id)?.value,preis:el('ppreis-'+p._id)?.value,
        rabatt:el('prab-'+p._id)?.value}));
    }else if(type==='edit'){
      if(!el('modal-auftrag').classList.contains('open')||val('a-auftragstyp')==='intern')return null;
      a=job(_editAuftragId);
      if(_editAuftragId!=null&&(!valid(a)||aeSnapshot?.job?.id!==a.id||ahInvoiceKey(a)!==ahInvoiceKey(aeSnapshot.job)))return null;
      heading=val('a-status')==='offerte'?'Offertentwurf':'Auftragsentwurf';
      rows=formRows(a);
      if(!rows)return null;
      if(a)match=(+val('a-kunde')||null)===(a.kundeId??null)&&(+val('a-fahrzeug')||null)===(a.fahrzeugId??null)&&
        _amat.filter(p=>p.beschreibung?.trim()).every(p=>{
          const old=a.material?.[p._bmIndex];
          return old&&(old.artNr||'')===p.artNr&&(old.lieferant||'')===p.lieferant;
        });
    }else if(type==='sheet'){
      a=job(id);
      if(!valid(a)||!el('ah-sheet').open||Number(el('ah-sheet').querySelector('[data-order]')?.dataset.order)!==id)return null;
      heading=a.status==='offerte'?'Offerte':'Auftrag';
      rows=ahDraftLines(a);
    }else if(type==='cart'){
      if(!el('ah-parts').open||!(rows=cart()))return null;
      heading='AUTEON · Vorschau';
    }else return null;
    const original=a?ahDraftLines(a):[];
    match=!!a&&match&&costsMatch(original,rows);
    const excluded=a?ahJobLines(a,true).excluded.length:0;
    const key=JSON.stringify([heading,a?.id,a?.kundeId,a?.fahrzeugId,a?.status,a?.zeiterfassung,a?.zeitPause,
      a&&ahInvoiceKey(a),match,rows,excluded]);
    return {a,rows,heading,match,original,excluded,key};
  }
  const money=n=>'CHF '+(n/100).toLocaleString('de-CH',{minimumFractionDigits:2,maximumFractionDigits:2});
  function show(result,goal,p){
    if(!result)return 'Kosten offen';
    const {delta,percent,required,below}=result;
    let s=money(delta)+(percent==null?' · kein Erlös':' · '+percent.toFixed(1)+' %');
    if(delta<0)s+=' · Verlust';
    else if(delta===0)s+=' · keine Deckung';
    if(goal!=null&&percent!=null)s+=' · '+(below?'unter Ziel ':'Ziel erreicht ')+goal/100+' %';
    if(below&&p){
      const price=minimum(p,required);
      s+=price==null?' · Preis oder Rabatt prüfen':' · Mindestens '+money(price)+' je Einheit vor Rabatt';
    }else if(below&&required!=null)s+=' · Nettoerlös ab '+money(required);
    return s;
  }
  function report(node,result,goal,p){
    node.textContent=show(result,goal,p);
    node.classList.toggle('mc-alert',!!result&&(result.delta<=0||result.below));
  }

  const input=(id,label)=>'<label>'+label+'<input class="form-input" id="mc-'+id+'" inputmode="decimal" autocomplete="off" maxlength="13" placeholder="offen"></label>';
  function line(p,i){
    const opts=Object.keys(labels).filter(k=>k!=='total').map(k=>
      '<option value="'+k+'"'+(category(p)===k?' selected':'')+'>'+labels[k]+'</option>').join('');
    return '<article><strong>'+esc(p.beschreibung)+'</strong>'+
      '<small>'+esc(p.menge)+' × '+money(cents(+p.preis))+(+p.rabatt?' · '+esc(p.rabatt)+' % Rabatt':'')+' · Netto '+money(sale(p))+'</small>'+
      '<div class="mc-grid"><label>Warengruppe<select class="form-select" id="mc-class-'+i+'">'+opts+'</select></label>'+
      input('unit-'+i,'Einkauf je Einheit · CHF')+'</div><output id="mc-result-'+i+'"></output></article>';
  }
  function panel(state,net,values,cart){
    let {rows,heading,excluded,match,a}=state;
    const items=rows.filter(p=>p.typ!=='arbeit');
    const d=document.createElement('dialog');
    d.id='mc-dialog';d.setAttribute('aria-labelledby','mc-title');
    d.innerHTML='<header><h2 id="mc-title" tabindex="-1" autofocus>Marge prüfen</h2>'+
      '<button class="btn btn-secondary" type="button" id="mc-close">Schliessen</button></header>'+
      '<section><small>'+heading+' · Intern · exkl. MwSt</small>'+
      (cart?'<p>Alle zuordenbaren CHF-Positionen mit Verkaufspreis. Keine Umrechnung von Fremdwährungen.</p>':
       '<div class="mc-summary"><b>Nettoerlös '+money(net.net)+'</b><small>Arbeit '+money(net.arbeit)+' · Material '+money(net.material)+' · Diverses '+money(net.diverses)+'</small>'+
       '<span>Deckungsbeitrag</span><output id="mc-total"></output><span>Materialmarge</span><output id="mc-material"></output></div>'+
       (excluded?'<p>Abgelehnt oder nicht verbaut · '+excluded+' Position(en) ausgelassen.</p>':'')+
       '<p id="mc-drift"></p>'+
       '<details id="mc-costs"'+(!values||values.labour==null?' open':'')+'><summary>Direkte Kosten · CHF</summary>'+
       '<p>'+(values?'Auftragskosten als Ausgangswert. Bitte prüfen, ob sie noch aktuell sind.':
         a&&!match?'Positionen oder Zuordnung geändert. Kosten bitte neu prüfen.':
         a&&!ahCost.costsReady?'Kostenabgleich offen. Hier ist nur eine Schätzung möglich.':'Keine Auftragskosten hinterlegt.')+'</p>'+
       '<div class="mc-grid">'+input('mat','Einkauf Material total')+input('lab','Arbeitskosten total')+input('ext','Weitere direkte Kosten')+'</div>'+
       '<small>Bei fehlenden Kosten bleibt die Berechnung offen. Bei kostenfreien Leistungen 0 eingeben. Fremdleistungen unter weiteren direkten Kosten einschliessen.</small></details>')+
      '<details id="mc-goals"><summary>Mindestmargen festlegen</summary><p>Je Warengruppe und für den Gesamtauftrag in %. Leer lassen für kein Ziel.</p>'+
      '<fieldset disabled><div class="mc-grid">'+Object.entries(labels).map(([key,label])=>input('goal-'+key,label)).join('')+
      '</div><button type="button" class="btn btn-primary" id="mc-save">Ziele für Garage speichern</button></fieldset></details>'+
      '<small id="mc-status" role="status">Ziele werden geladen …</small>'+
      (items.length?'<h3>Einzelpositionen</h3><small>Gruppe prüfen. Einzelpreise dienen nur dem Vergleich. Die Kosten für den Gesamtauftrag stehen separat.</small>'+items.map(line).join(''):'')+
      '<p>Nur ausdrücklich gespeicherte Ziele bleiben erhalten. Diese Prüfung ändert weder Preise noch Belege.</p></section>';
    document.body.append(d);
    if(values){
      for(const [k,v] of Object.entries({mat:values.material,ext:values.external,lab:values.labour})){
        if(v!=null)el('mc-'+k).value=(v/100).toFixed(2);
      }
    }
    if(!cart&&match&&amounts(state.original)){
      const delta=net.net-amounts(state.original).net;
      if(delta)el('mc-drift').textContent='Nach Preis oder Rabatt '+money(Math.abs(delta))+(delta<0?' weniger':' mehr')+' als im gespeicherten Auftrag.';
    }
    items.forEach((p,i)=>{if(p.unitCost!=null)el('mc-unit-'+i).value=String(p.unitCost);});
    el('mc-close').onclick=reset;
    d.onclose=()=>{if(d===dialog())reset();};
    d.onkeydown=e=>e.stopPropagation();
    d.showModal();
    return {d,items};
  }

  function read(id,places=2){
    const field=el('mc-'+id),v=decimal(field.value,places);
    field.setAttribute('aria-invalid',String(Number.isNaN(v)));
    return v;
  }
  function goals(){
    const result={};
    for(const k of Object.keys(labels)){
      const v=read('goal-'+k);
      if(v==null)continue;
      if(!Number.isFinite(v)||v>=100){
        el('mc-goal-'+k).setAttribute('aria-invalid','true');
        return null;
      }
      result[k]=cents(v);
    }
    return result;
  }
  function calculate(net,items,cart,target){
    const material=items.filter(p=>p.typ==='material');
    const costs=[];
    items.forEach((p,i)=>{
      const price=read('unit-'+i,4),choice=el('mc-class-'+i).value;
      const goal=target?.[choice];
      const cost=Number.isFinite(price)?cents(posZwischensumme(p.menge,price,0)):null;
      if(p.typ==='material')costs.push(cost);
      const result=el('mc-result-'+i);
      if(price==null&&!cart&&material.length===1&&p.typ==='material'&&Number.isFinite(read('mat'))){
        report(result,margin(sale(p),cents(read('mat')),goal),goal,p);
        result.textContent+=' · mit Materialeinkauf total';
      }else report(result,margin(sale(p),cost,goal),goal,p);
    });
    if(cart)return;
    const mat=read('mat'),lab=read('lab'),ext=read('ext');
    const sum=costs.length&&costs.every(Number.isSafeInteger)?costs.reduce((n,v)=>n+v,0):null;
    const purchase=mat===null?sum:cents(mat);
    const complete=Number.isSafeInteger(purchase)&&Number.isFinite(lab)&&Number.isFinite(ext);
    const total=complete?purchase+cents(lab)+cents(ext):null;
    report(el('mc-total'),margin(net.net,total,target?.total),target?.total);
    report(el('mc-material'),margin(net.material,purchase));
    if(mat===null&&sum!=null)el('mc-material').textContent+=' · mit Einzelpreisen';
    if(Number.isFinite(mat)&&sum!=null&&sum!==purchase){
      el('mc-material').textContent+=' · Einzelpreise ergeben '+money(sum)+'. Für die Summe gilt das Kostenfeld.';
      el('mc-material').classList.add('mc-alert');
    }
    if(!material.length&&purchase===0)el('mc-material').textContent='Kein Material';
  }

  async function open(type,id,cart){
    if(!allowed())return;
    reset();
    const initial=source(type,id,cart);
    if(!initial){showToast('Auftrag oder Teil geändert. Bitte Zuordnung und Einbaustatus prüfen.','warning');return;}
    const net=amounts(initial.rows);
    if(!net){
      showToast(cart?'Zuerst für mindestens eine zuordenbare CHF-Position den Verkaufspreis angeben.':
        'Bitte Beschreibung, Menge, Preis und Rabatt vervollständigen.','warning');
      return;
    }
    const ticket=session,owner=scope();
    const valid=()=>ticket===session&&scope()===owner&&source(type,id,cart)?.key===initial.key;
    const identity={p_garage:AH_SYNC.garage,p_actor:AH_SYNC.actor};
    const request=args=>ahSyncRpc('ah_margin_targets',{...identity,...args});
    const targets=request({}).catch(()=>null);
    if(initial.match)await ahCost.refresh();
    if(!valid())return;
    const version=ahCost.version;
    const values=initial.match?ahCost.checkInputs(initial.a):null;
    const {d,items}=panel(initial,net,values,cart);
    function current(){
      if(d.open&&valid()&&(!initial.match||ahCost.version===version))return true;
      if(session===ticket)reset();
      return false;
    }
    watcher=setInterval(current,400);
    const status=el('mc-status'),save=el('mc-save'),fields=d.querySelector('fieldset');
    let revision=null,dirty=false;
    function update(){
      if(!current())return;
      const target=goals();
      calculate(net,items,cart,target);
      save.disabled=!target||!dirty||revision==null;
      if(dirty)status.textContent=target?'Geänderte Ziele sind noch nicht gespeichert.':'Ziele von 0 bis 99.99 % oder leer eingeben.';
    }
    d.oninput=e=>{
      if(fields.contains(e.target))dirty=true;
      update();
    };
    function accept(data){
      if(data?.garage!==identity.p_garage||!Number.isInteger(data.revision)||data.revision<0||
        !data.targets||Array.isArray(data.targets)||typeof data.targets!=='object'||
        !Object.entries(data.targets).every(([k,v])=>Object.hasOwn(labels,k)&&Number.isInteger(v)&&v>=0&&v<10000))return false;
      revision=data.revision;
      for(const k of Object.keys(labels))el('mc-goal-'+k).value=data.targets[k]==null?'':String(data.targets[k]/100);
      dirty=false;fields.disabled=false;
      status.textContent=Object.keys(data.targets).length?'Gespeicherte Ziele dieser Garage.':'Noch keine Mindestmargen hinterlegt.';
      update();
      return true;
    }
    save.onclick=async()=>{
      const next=goals();
      if(!current()||!next||save.disabled||fields.disabled||revision==null)return;
      fields.disabled=true;status.textContent='Ziele werden gespeichert …';
      try{
        const result=await request({p_revision:revision,p_targets:next});
        if(!current())return;
        if(!accept(result))throw Error('AH_MARGIN_RESPONSE');
        status.textContent='Ziele für diese Garage gespeichert.';
      }catch(error){
        if(!current())return;
        const conflict=/AH_MARGIN_CONFLICT/.test(error.message);
        fields.disabled=conflict;
        status.textContent=conflict?'Ziele anderswo geändert. Prüfung schliessen und neu öffnen.':'Speicherung nicht bestätigt. Bitte erneut prüfen.';
      }
    };
    update();
    const data=await targets;
    if(!current())return;
    if(!accept(data)){
      status.textContent='Ziele nicht verfügbar. Berechnung ohne Zielvergleich.';
      fields.disabled=true;
    }
  }
  el('mc-invoice').onclick=()=>open('invoice');
  el('mc-edit').onclick=()=>open('edit');
  window.addEventListener('pagehide',reset);
  globalThis.ahMargin={buttons,open,reset,allowed};
})();
