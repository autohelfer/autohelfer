/* Vorhandene Kontaktprüfung auf «Heute» verdichten. Keine eigenen Kontakt- oder Versanddaten. */
const ahEmpfangHinweise=(()=>{
  'use strict';
  const marker=new WeakMap();
  const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
  const valid=day=>/^\d{4}-\d\d-\d\d$/.test(day)&&Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day;
  const titles={service:'Service',mfk:'MFK',wheels:'Radwechsel',appointment:'Termin morgen'};
  const active=x=>x&&!x.geloescht&&!['inaktiv','verkauft','geloescht'].includes(x.status);
  function byId(items){
    const map=new Map();
    for(const item of items||[])if(item?.id!=null){
      const key=String(item.id);
      map.set(key,map.has(key)?null:item);
    }
    return id=>map.get(String(id));
  }
  function ownerStart(f,k,day){
    if(!active(f)||!active(k)||!same(k.id,f.kundeId))return null;
    const history=f.besitzHistory;
    if(history==null||Array.isArray(history)&&!history.length)return '';
    if(!Array.isArray(history)||history.some(x=>!x||!x.kundeId))return null;
    const open=history.filter(x=>!x.bis);
    if(open.length!==1||!same(open[0].kundeId,k.id))return null;
    const from=open[0].von;
    if(!valid(from)||from>day||history.some(x=>x.bis&&(!valid(x.bis)||x.bis>from)))return null;
    return from;
  }
  function requested(p,pending){
    return p?.purpose==='appointment_invite'&&pending.some(x=>same(x.customer,p.customer)&&same(x.vehicle,p.vehicle)&&(!x.topic||x.topic===p.topic));
  }
  function wheelJob(a,setId){
    if(a.geloescht||a.auftragstyp==='intern'||a.typ==='intern'||a.schnellinfo!=null)return false;
    const quick=a.quickService||{};
    if(quick.setId&&!same(quick.setId,setId))return false;
    const text=String(a.beschreibung||'').toLowerCase().replaceAll('ä','ae');
    if(/\b(?:kein\w*|ohne|nicht|nur|empfohlen|abgelehnt|ausstehend|pruefen|prüfen|eventuell|evtl|geplant|offerte|sommer\w*)\b|\?/.test(text))return false;
    return ['rad','reifen'].includes(quick.kind)||/\b(?:winter|komplett)?(?:rad|raeder|reifen|pneu[s]?)\s*(?:wechsel[n]?|gewechselt|tausch|montage|montiert|montieren)\b/.test(text);
  }
  // Nur eine interne Aufforderung zur Prüfung, ohne erfundene Fälligkeit oder neuen Entwurf.
  function autumn(stock,source,state,customer,vehicle,put){
    const day=state.day,year=Number(day.slice(0,4));
    if(day.slice(5)<'11-01')return;
    const sets=byId(stock),winter=new Map(),jobs=new Map(),duplicates=new Set(),known=new Set();
    for(const d of state.dues||[])if(d.topic==='wheels'&&d.state!=='unknown')known.add(String(d.vehicle));
    for(const r of stock){
      if(!active(r)||r.saison!=='winter'||r.status!=='eingelagert')continue;
      const id=String(r.fahrzeugId);
      winter.set(id,winter.has(id)?null:r);
    }
    if(!winter.size)return;
    const vins=new Set(),vin=f=>String(f.vin||'').toUpperCase().replace(/\s/g,'');
    for(const f of source.fahrzeuge)if(active(f)&&vin(f)){
      if(vins.has(vin(f)))duplicates.add(vin(f));
      vins.add(vin(f));
    }
    for(const a of source.auftraege){
      const key=String(a.fahrzeugId);
      if(!winter.has(key))continue;
      if(!jobs.has(key))jobs.set(key,[]);
      jobs.get(key).push(a);
    }
    for(const [id,r] of winter){
      if(!r||!sets(r.id)||known.has(id))continue;
      const f=vehicle(id),k=customer(r.kundeId),start=ownerStart(f,k,day);
      if(start===null||duplicates.has(vin(f))||vin(r)&&vin(r)!==vin(f))continue;
      const seasons=new Set();
      let covered=false;
      for(const a of jobs.get(id)||[]){
        if(!same(a.kundeId,k.id)||!valid(a.datum)||a.datum<start||!wheelJob(a,r.id))continue;
        const y=Number(a.datum.slice(0,4));
        if(['offen','in_arbeit','fertig'].includes(a.status)||a.status==='geplant'&&a.datum>=day){covered=true;break;}
        if(!['erledigt','freigegeben','fakturiert'].includes(a.status)||a.datum>day||a.datum.slice(5)<'09-01')continue;
        if(y===year){covered=true;break;}
        seasons.add(y);
      }
      if(!covered&&seasons.size>=2)put({purpose:'appointment_invite',topic:'wheels',customer:k.id,vehicle:f.id,setId:r.id,due:year+'-11-01'},k,f,'Winterräder','Radsatz prüfen');
    }
  }
  function collect(state,source,stock=[],pending=[]){
    const result=new Map(),day=state?.day;
    if(!valid(day))return [];
    const tomorrow=new Date(Date.parse(day)+86400000).toISOString().slice(0,10);
    const customer=byId(source.kunden),vehicle=byId(source.fahrzeuge),job=byId(source.auftraege),sets=byId(stock),due=byId(state.dues);
    function put(p,k,f,label,next){
      const key=JSON.stringify([String(f.id),p.topic,p.topic==='appointment'?p.job:'']);
      const waiting=requested(p,pending);
      if(result.has(key)&&result.get(key).due<=p.due)return;
      result.set(key,{id:p.id,vehicle:f.id,topic:p.topic,setId:p.setId,due:p.due,label,waiting,
        next:waiting?'Anfrage prüfen':next,name:k.firma||[k.vorname,k.nachname].filter(Boolean).join(' ')||'Kunde prüfen',
        car:[f.kennzeichen,f.marke,f.modell].filter(Boolean).join(' · ')||'Fahrzeug prüfen'});
    }
    for(const p of state.proposals||[]){
      if(!p.id||p.current!==true||!['proposal','draft','approved','review'].includes(p.status))continue;
      if(p.status==='review'&&!/^(Kontaktberechtigung für Zweck und Adresse prüfen|Keine gültige Kontaktadresse)$/.test(p.reason))continue;
      const k=customer(p.customer),f=vehicle(p.vehicle);
      if(ownerStart(f,k,day)===null)continue;
      if(p.purpose==='appointment_invite'){
        const d=due(p.dueId);
        if(!d||d.state!=='date'||d.topic!==p.topic||d.due!==p.due||!same(d.customer,k.id)||!same(d.vehicle,f.id)||
          !valid(p.due)||p.due>day||!['service','mfk','wheels'].includes(p.topic)||p.topic==='service'&&p.due===day)continue;
        if(p.topic==='wheels'){
          if(!same(p.setId||0,d.setId||0))continue;
          const r=sets(p.setId);
          if(p.setId&&(!active(r)||!same(r.kundeId,k.id)||!same(r.fahrzeugId,f.id)||r.status!=='eingelagert'))continue;
          if(r?.saison==='winter'&&(day.slice(5)<'11-01'||!p.due.startsWith(day.slice(0,4))))continue;
        }
      }else if(p.purpose==='appointment_reminder'&&p.topic==='appointment'){
        const a=job(p.job);
        if(!state.settings?.appointmentReminders||!active(a)||!['geplant','offen'].includes(a.status)||
          !same(a.kundeId,k.id)||!same(a.fahrzeugId,f.id)||a.datum!==tomorrow||!/^([01]\d|2[0-3]):[0-5]\d$/.test(a.ankunft)||
          p.due!==tomorrow+' '+a.ankunft||(!a.kundenBuchungAm&&!a.terminBestaetigtAm)||a.eingetroffenAm||a.abgeholtAm||
          p.subject==='Terminbestätigung prüfen')continue;
      }else continue;
      put(p,k,f,titles[p.topic],p.status==='review'?'Berechtigung prüfen':p.topic==='appointment'?'Text und Sprache prüfen':'Vorgang prüfen');
    }
    autumn(stock,source,state,customer,vehicle,put);
    return Array.from(result.values()).sort((a,b)=>Number(b.topic==='appointment')-Number(a.topic==='appointment')||a.due.localeCompare(b.due)||a.name.localeCompare(b.name,'de-CH'));
  }
  function render(n,{rows,problem,bills,go}){
    const key=JSON.stringify([rows,problem,bills]);
    if(n.firstElementChild&&marker.get(n)===key)return;
    marker.set(n,key);
    const expanded=n.querySelector('details')?.open;
    n.replaceChildren();
    n.hidden=!problem&&!rows.length&&!bills;
    if(n.hidden)return;
    function add(host,tag,label,cls){
      const el=document.createElement(tag);
      if(cls)el.className=cls;
      if(label)el.textContent=label;
      host.append(el);
      return el;
    }
    function button(host,label,action,row){
      const btn=add(host,'button',label,'ahe-'+action);
      btn.type='button';
      btn.onclick=()=>go(action,row);
      return btn;
    }
    function entry(host,row){
      const btn=button(host,'','case',row);
      const who=add(btn,'span');
      add(who,'strong',row.name);
      add(who,'small',row.car);
      const when=row.due.slice(0,10).split('-').reverse().join('.')+row.due.slice(10);
      add(btn,'span',row.label+' · '+when);
      add(btn,'b',row.next+' ›');
    }
    const head=add(n,'div',null,'ahe-head');
    if(problem)button(head,problem,'retry');
    else if(rows.length){
      add(head,'strong',rows.length===1?'1 Erinnerung':rows.length+' Erinnerungen');
      button(head,'Alle prüfen','all');
    }
    if(bills)button(head,'Überfällige Rechnungen ›','bills');
    if(rows.length)entry(n,rows[0]);
    if(rows.length>1){
      const rest=add(n,'details');
      rest.open=!!expanded;
      add(rest,'summary',rows.length===2?'Eine weitere Erinnerung':(rows.length-1)+' weitere Erinnerungen');
      for(const row of rows.slice(1))entry(rest,row);
    }
  }
  return {collect,requested,render};
})();
if(typeof module!=='undefined')module.exports=ahEmpfangHinweise;
