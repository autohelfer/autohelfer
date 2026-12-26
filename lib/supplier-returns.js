// Interne Retouren. Daten nur in der aktuellen Sitzung und erst nach manueller Auswahl laden.
(() => {
  'use strict';
  const money = cents => 'CHF ' + (cents / 100).toLocaleString('de-CH', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const readCents = text => {
    const m = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(String(text).trim());
    return m ? Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')) : 0;
  };
  const balance = r => r.amount_cents - r.credits.reduce((total, c) => total + c.amount_cents, 0);
  const state = r => balance(r) === 0 ? 'Gutgeschrieben' : r.credits.length ? 'Teilweise' : 'Offen';
  const date = iso => iso.split('-').reverse().join('.');
  const day = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Zurich'}).format(ahSyncNow());
  const allowed = () => ahSettings.manager() && CURRENT_PROFILE.aktiv === true;
  const scope = () => JSON.stringify([AH_SYNC.epoch,AH_SYNC.actor,AH_SYNC.garage,m51.live()]);
  const h = s => esc(s);
  const action = (key, label, style = '') =>
    '<button type="button" class="sr-btn '+style+'" data-sr="'+key+'">'+label+'</button>';
  const icon = d => '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+d+'"/></svg>';
  const refresh = icon('M20 10a8 8 0 1 0-1.5 7M20 4v6h-6');
  const arrow = icon('m9 6 6 6-6 6');
  const filterOptions = [['open','Offen'],['paid','Gutgeschrieben'],['all','Alle']];
  let items = [], active = false, filter = 'open', query = '', token = 0, owner = '', busy = false;
  let dialog = null, dirty = false, jobCheck = null;
  const activeScope = () => allowed() && scope() === owner;
  const list = () => el('sr-register');

  function close() {
    dirty = false;
    jobCheck = null;
    if (!active) items=[];
    if (dialog) { dialog.close(); dialog.remove(); dialog = null; }
  }
  function reset() {
    token++; busy = false; owner = ''; active = false; items = []; query = ''; filter = 'open';
    close();
    for (const id of ['sr-register','sr-tabs']) {
      const node=el(id);
      if(node){node.replaceChildren(); node.hidden=true;node.onclick=null;node.oninput=null;}
    }
    el('lieferanten-content').hidden=false;
    const btn=el('btn-new-lieferant');
    if(btn)btn.hidden=false;
  }
  function leave() { if(active&&!dialog)reset(); }
  function mount() {
    if (!allowed()) { reset(); return false; }
    if (owner && !activeScope()) reset();
    const tabs=el('sr-tabs');
    tabs.hidden=false;
    tabs.innerHTML=['Lieferanten','Retouren & Gutschriften'].map((label,i)=>
      '<button type="button" data-tab="'+i+'" aria-pressed="'+(!!i===active)+'">'+label+'</button>').join('');
    tabs.onclick = e => {
      const b=e.target.closest('[data-tab]');
      if (!b || dialog || busy || (b.dataset.tab==='1')===active) return;
      if (active) {reset();renderLieferanten();return;}
      if (!allowed()) return reset();
      active=true; owner=scope();mount();void reload();
    };
    el('lieferanten-content').hidden=active;
    const btn=el('btn-new-lieferant');
    if(btn)btn.hidden=active;
    list().hidden=!active;
    return active;
  }
  function errorText(e) {
    const msg=String(e.message||'');
    if(/AH_RETURN_CONFLICT|AH_RETURN_SOURCE/.test(msg))return 'Diese Retoure ist bereits vorhanden oder wurde geändert. Bitte neu laden und den Stand prüfen.';
    if(/AH_RETURN_DUPLICATE/.test(msg))return 'Diese Gutschriftnummer wurde bei dieser Retoure bereits erfasst.';
    if(/AH_RETURN_AMOUNT/.test(msg))return 'Bitte den Betrag und den offenen Rest prüfen.';
    if(/AH_RETURN_DATE/.test(msg))return 'Bitte das Retouren- und Gutschriftsdatum prüfen.';
    if(/AH_RETURN_INVALID/.test(msg))return 'Bitte die Angaben zur Retoure prüfen.';
    if(e.code==='42501')return 'Für diese Garage fehlt die Berechtigung.';
    return 'Keine Bestätigung erhalten. Bitte den Stand neu laden und vor einer weiteren Buchung prüfen.';
  }
  async function request(kind, data, success, failure, requestId=ahSyncUuid()) {
    if(!activeScope()||busy)return;
    const seq=++token;
    busy=true;
    const valid=()=>seq===token&&activeScope();
    try {
      const reply=await ahSyncRpc('ah_supplier_returns',{p_garage:AH_SYNC.garage,p_actor:AH_SYNC.actor,
        p_action:kind,p_data:data,p_request_id:requestId});
      if(!valid())return;
      if(reply?.garage!==AH_SYNC.garage||!Array.isArray(reply.items))throw Error('scope');
      items=reply.items;
    } catch(e) {
      if(valid()){busy=false;failure(errorText(e));}
      return;
    } finally {
      if(seq===token){busy=false;if(!activeScope())reset();}
    }
    if(valid())success();
  }
  function reload() {
    if(!activeScope()||busy||dialog)return;
    list().innerHTML='<p role="status">Retouren werden geladen …</p>';
    list().onclick=clickList;
    list().oninput=e=>{
      if(e.target.id==='sr-search'&&activeScope()){query=e.target.value;renderRows();}
    };
    return request('list',{},render,message=>{
      list().innerHTML='<p role="alert">'+h(message)+'</p>'+action('reload','Neu laden');
    });
  }
  function render() {
    if(!active||!activeScope())return;
    const open=items.filter(r=>balance(r)>0);
    const total=open.reduce((sum,r)=>sum+balance(r),0);
    list().innerHTML='<div class="sr-head"><div><span>Ausstehende Gutschriften</span><strong>'+money(total)+'</strong>'+
      '<small>'+open.length+(open.length===1?' offene Retoure':' offene Retouren')+'</small></div>'+
      action('new','+ Retoure erfassen','sr-primary')+'</div>'+
      '<div class="sr-controls"><div class="sr-filters">'+filterOptions.map(([k,label])=>
        '<button type="button" aria-pressed="'+(k===filter)+'" data-sr="'+k+'">'+label+'</button>').join('')+
      '</div><div class="sr-query"><input type="search" id="sr-search" aria-label="Retouren durchsuchen" placeholder="Lieferant, Teil oder Beleg" value="'+h(query)+'">'+
      '<button type="button" class="sr-btn" data-sr="reload" aria-label="Neu laden">'+refresh+'</button></div></div>'+
      '<div id="sr-rows"></div>';
    renderRows();
  }
  function renderRows() {
    const q=query.toLowerCase().trim();
    const shown=items.filter(r=>(filter==='all'||(filter==='open')===(balance(r)>0))&&
      [r.supplier,r.article,r.part_no,r.reference,r.note,...r.credits.map(c=>c.number)].some(v=>String(v||'').toLowerCase().includes(q)));
    const cell=(a,b)=>'<span><b>'+h(a)+'</b><small>'+h(b)+'</small></span>';
    el('sr-rows').innerHTML=shown.length?
      '<div class="sr-row sr-labels"><span>Teil / Artikel-Nr.</span><span>Lieferant / Beleg</span><span>Retourniert</span><span>Status</span><span>Betrag</span><span></span></div>'+
      shown.map(r=>'<button type="button" class="sr-row" data-id="'+h(r.id)+'">'+
        cell(r.article,r.part_no)+cell(r.supplier,r.reference)+'<span>'+date(r.returned_on)+'</span>'+
        '<span class="sr-state" data-state="'+state(r)+'">'+state(r)+'</span>'+
        cell(money(balance(r)||r.amount_cents),balance(r)?'offen':'gutgeschrieben')+arrow+'</button>').join(''):
      '<div class="sr-empty">'+(q?'Keine passenden Retouren.':filter==='open'?'Keine offenen Gutschriften.':'Keine Einträge in dieser Ansicht.')+'</div>';
  }
  function clickList(e) {
    if(!activeScope())return reset();
    if(busy||dialog)return;
    const b=e.target.closest('button');
    if(!b)return;
    const kind=b.dataset.sr;
    if(kind==='new')return edit();
    if(kind==='reload')return reload();
    if(filterOptions.some(([k])=>kind===k)){filter=kind;render();return;}
    const item=items.find(r=>r.id===b.dataset.id);
    if(item)detail(item);
  }
  function field(label,key,value='',max=160,attrs='',wide=false) {
    return '<label'+(wide?' class="sr-wide"':'')+'>'+label+'<input name="'+key+'" maxlength="'+max+
      '" value="'+h(value||'')+'" '+attrs+'></label>';
  }
  function amount(label, value) {
    return field(label,'amount_cents',value?(value/100).toFixed(2):'',10,'inputmode="decimal" required placeholder="0.00"');
  }
  function dateField(label,name,value,min='') {
    return field(label,name,value||day(),10,'type="date" required max="'+day()+'"'+(min?' min="'+min+'"':''));
  }
  function cancel() {
    if(busy)return;
    if(!dirty||confirm('Ungespeicherte Änderungen verwerfen?'))close();
  }
  function box(title, body, submitLabel, onSubmit, handler) {
    if(!dialog){
      dialog=document.createElement('dialog');dialog.id='sr-dialog';
      dialog.setAttribute('aria-labelledby','sr-heading');
      document.body.append(dialog);
    }
    dirty=false;
    dialog.innerHTML='<form autocomplete="off"><header><h2 id="sr-heading">'+title+'</h2>'+
      '<button type="button" data-sr="cancel" aria-label="Schliessen">'+icon('M6 6l12 12M18 6 6 18')+'</button></header>'+
      '<div class="sr-body">'+body+'</div><div class="sr-error" role="alert"></div>'+
      '<footer>'+action('cancel',submitLabel?'Abbrechen':'Schliessen')+
      (submitLabel?'<button class="sr-btn sr-primary" type="submit">'+submitLabel+'</button>':'')+'</footer></form>';
    const form=dialog.querySelector('form');
    const error=msg=>{form.querySelector('.sr-error').textContent=msg;};
    const lock=b=>{form.querySelectorAll('button,input,textarea').forEach(el=>el.disabled=b);};
    let pending=null;
    function save(kind,payload) {
      if(busy||!activeScope())return;
      if(jobCheck&&!jobCheck())return error('Das Teil hat sich geändert. Bitte den Auftrag erneut öffnen.');
      const key=JSON.stringify([kind,payload]);
      if(!pending||pending.key!==key)pending={key,id:ahSyncUuid()};
      lock(true);error('Speichern …');
      void request(kind,payload,()=>{
        close();
        if(active){if(kind==='save'){filter='open';query='';}render();}
        else items=[];
        showToast(kind==='save'?'Retoure gespeichert':kind==='undo'?'Gutschrift zurückgenommen':'Gutschrift erfasst','success');
      },msg=>{lock(false);error(msg);},pending.id);
    }
    dialog.oncancel=e=>{e.preventDefault();cancel();};
    dialog.onclick=e=>{
      if(busy)return;
      if(e.target===dialog){
        const rect=dialog.getBoundingClientRect();
        if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)cancel();
        return;
      }
      const k=e.target.closest('[data-sr]')?.dataset.sr;
      if(k==='cancel')return cancel();
      if(k&&handler&&activeScope())handler(k,save);
    };
    form.oninput=()=>{
      dirty=true;error('');
      const submit=form.querySelector('button[type="submit"]');
      if(submit&&submit.dataset.full)submit.textContent=readCents(form.elements.amount_cents.value)===Number(submit.dataset.full)?
        'Als gutgeschrieben markieren':'Teilbetrag erfassen';
    };
    form.onsubmit=e=>{
      e.preventDefault();
      if(!onSubmit||busy||!activeScope())return;
      const values=Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,v.trim()]));
      values.amount_cents=readCents(values.amount_cents);
      if(!values.amount_cents)return error('Bitte einen positiven CHF-Betrag mit höchstens zwei Nachkommastellen eingeben.');
      onSubmit(values,save,error);
    };
    if(!dialog.open)dialog.showModal();
    (form.querySelector('input')||form.querySelector('button')).focus({preventScroll:true});
    return form;
  }
  function edit(r={}) {
    const vendors=loadLieferanten().map(v=>'<option value="'+h(v.name)+'"></option>').join('');
    const id=r.id||ahSyncUuid();
    const fields=field('Lieferant','supplier',r.supplier,160,'required list="sr-suppliers"',true)+
      '<datalist id="sr-suppliers">'+vendors+'</datalist>'+
      field('Teil','article',r.article,240,'required placeholder="z. B. Bremsscheiben vorne"',true)+
      amount('Erwartet in CHF',r.amount_cents)+dateField('Retourniert am','returned_on',r.returned_on)+
      field('Artikel-Nr. (optional)','part_no',r.part_no)+field('Auftrag / Beleg (optional)','reference',r.reference)+
      '<label class="sr-wide">Notiz (optional)<textarea name="note" maxlength="1000" rows="2">'+h(r.note)+'</textarea></label>';
    box(r.id?'Retoure bearbeiten':'Retoure erfassen',
      (r.source_key?'<p>Nur erfassen, wenn das Teil tatsächlich retourniert wurde.</p>':'')+
      '<div class="sr-fields">'+fields+'</div>',
      'Retoure speichern',(data,save,error)=>{
        if(!data.article||!data.supplier)return error('Bitte Lieferant und Teil angeben.');
        save('save',{...data,id,revision:r.revision||0,source_key:r.source_key||''});
      });
  }
  function detail(r) {
    const rest=balance(r);
    const history=r.credits.map(c=>'<li><span>'+date(c.credited_on)+(c.number?' · '+h(c.number):'')+'</span><b>'+money(c.amount_cents)+'</b></li>').join('');
    const body='<small>'+h(r.supplier)+'</small><h3>'+h(r.article)+'</h3>'+
      '<p>'+h([r.part_no,r.reference,'Retoure vom '+date(r.returned_on)].filter(Boolean).join(' · '))+'</p>'+
      (r.note?'<p>'+h(r.note)+'</p>':'')+
      '<div class="sr-totals"><span>Erwartet<b>'+money(r.amount_cents)+'</b></span><span>Gutgeschrieben<b>'+money(r.amount_cents-rest)+'</b></span>'+
      '<span>Offen<b>'+money(rest)+'</b></span></div>'+
      (history?'<ul>'+history+'</ul>'+action('undo','Letzte Gutschrift zurücknehmen','sr-link'):
        action('edit','Retoure bearbeiten','sr-link'))+
      (rest?'<h3>Gutschrift erfassen</h3><div class="sr-fields">'+amount('Betrag in CHF',rest)+
        dateField('Gutschrift vom','credited_on',day(),r.returned_on)+
        field('Gutschrift-Nr. (optional)','number','',120,'',true)+'</div>'+
        '<p>Für eine Teilgutschrift den Betrag anpassen. Die Differenz bleibt offen.</p>':'');
    const key={id:r.id,revision:r.revision};
    const form=box(rest?'Offene Retoure':'Gutgeschrieben',body,rest?'Als gutgeschrieben markieren':'',
      (data,save,error)=>{
        if(!rest||data.amount_cents>rest)return error('Der Betrag übersteigt den offenen Rest von '+money(rest)+'.');
        save('credit',{...key,...data});
      },(k,save)=>{
        if(k==='edit'&&!r.credits.length&&(!dirty||confirm('Eingaben zur Gutschrift verwerfen?')))edit(r);
        if(k==='undo'&&r.credits.length&&confirm('Letzte Gutschrift von '+money(r.credits.at(-1).amount_cents)+' zurücknehmen?'+(dirty?' Die neue Eingabe wird verworfen.':'')))save('undo',key);
      });
    if(rest)form.querySelector('button[type="submit"]').dataset.full=String(rest);
  }
  function candidate(a,src,i) {
    if(!a||a.geloescht)return null;
    const rows=ahFitRows(a);
    const row=rows.find(l=>l.src===src&&l.i===i);
    if(!row||!(row.declined||row.status==='nicht_verbaut'))return null;
    const part=bmPart(a,src,i);
    if(!['bestellt','eingetroffen','retoure'].includes(part?.bestellStatus))return null;
    // Zeilennummern ändern sich beim Sortieren. Falls keine ID vorliegt, gleiche Artikel je Auftrag zählen.
    const identity=p=>JSON.stringify([p.id??null,p.artNr||'',p.id==null?(p.beschreibung||p.bezeichnung||''):'']);
    const ordinal=rows.filter(l=>l.src===src&&l.i<i&&identity(l.p)===identity(row.p)).length;
    const key=JSON.stringify([a.id,src,identity(row.p),ordinal]);
    return {source_key:key,article:part.beschreibung||part.bezeichnung||part.artNr,
      part_no:part.artNr||'',supplier:part.lieferant||'',reference:auftragNr(a)};
  }
  function fromJob(a,src,i) {
    if(busy||dialog||!allowed())return;
    const source=candidate(a,src,i);
    if(!source)return;
    if(source.source_key.length>500)return showToast('Bitte die Retoure unter Lieferanten erfassen.','warning');
    owner=scope();
    const current=()=>JSON.stringify(candidate(db.auftraege.find(v=>v.id===a.id),src,i))===JSON.stringify(source);
    return request('list',{},()=>{
      if(!el('ah-sheet')?.open||el('ah-sheet').querySelector('.ahs-body')?.dataset.order!==String(a.id))return;
      if(!current())return showToast('Auftrag geändert. Bitte erneut öffnen.','warning');
      const existing=items.find(r=>r.source_key===source.source_key);
      if(existing)return detail(existing);
      jobCheck=current;
      edit(source);
    },msg=>showToast(msg,'warning'));
  }
  globalThis.ahReturns={mount,leave,reset,fromJob,allowed};
})();
