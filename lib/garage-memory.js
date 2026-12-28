/* Garage memory: read-only projection of existing records, never a second archive. */
(function(root){
'use strict';
const rows=x=>Array.isArray(x)?x.filter(x=>x&&typeof x==='object'):[];
const id=x=>Number.isSafeInteger(x)&&x>0;
const str=x=>typeof x==='string'?x.trim():'';
const norm=x=>str(x).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const date=x=>{if(!/^\d{4}-\d\d-\d\d$/.test(x||''))return false;const d=new Date(x+'T12:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===x;};
const stop=new Set('was wann wie wo wer welche welcher welches welchen haben hatten wir wurde wurden die der das den dem ein eine einem einen ist sind bei mit im in am vom von zu zum zur und oder schon einmal zuletzt letzte letzten diesem diesen dieses fahrzeug auto garage gedachtnis suche such zeige mir uber nach frage bitte ahnliche vergleichbare fall falle fehlerbild dokumentierte erinnerung warum weshalb gab gibt beim damals auch noch nicht ausgefuhrt erledigt wissen konnen kannst aller festgestellt gemacht dokumentiert letzte letzten welches welchem betroffen kunden haben hatten wir bereits problem probleme fehlern'.split(' '));
const tokens=q=>[...new Set(norm(q).split(' ').filter(w=>w.length>=3&&!stop.has(w)))].slice(0,12);
const label=v=>[v.kennzeichen,v.marke,v.modell].map(str).filter(Boolean).join(' · ');
const name=k=>str(k.firma)||[str(k.vorname),str(k.nachname)].filter(Boolean).join(' ');
const done=a=>['fertig','erledigt','freigegeben','fakturiert'].includes(a.status);
// Preserve duplicate IDs until uniqueness has been established, including deleted or stale records.
const belongs=(o,garage)=>!!o&&[o.garageId,o.garage_id].every(g=>g==null||g===garage);
function validRows(list,garage){
  const map=new Map();
  for(const o of rows(list))if(id(o.id))map.set(o.id,map.has(o.id)?null:o);
  return new Map([...map].filter(([,o])=>belongs(o,garage)&&!o.geloescht&&o.status!=='inaktiv'&&o.aktiv!==false));
}
function records(db,garage){
  if(!str(garage)||!belongs(db,garage))return null;
  const people=validRows(db.kunden,garage),cars=validRows(db.fahrzeuge,garage),jobs=validRows(db.auftraege,garage);
  const vins=new Map();
  for(const v of cars.values()){const vin=norm(v.vin).replace(/ /g,'');if(vin)vins.set(vin,(vins.get(vin)||0)+1);}
  for(const [key,v] of cars){const vin=norm(v.vin).replace(/ /g,'');if(!people.has(v.kundeId)||(vin&&vins.get(vin)!==1))cars.delete(key);}
  for(const [key,a] of jobs){
    const v=cars.get(a.fahrzeugId),r=a.fahrzeugannahme;
    if(!v||v.kundeId!==a.kundeId||!date(a.datum)||a.schnellinfo||a.typ==='intern'||a.auftragstyp==='intern'||
       !done(a)&&!['offen','geplant','in_arbeit'].includes(a.status)||
       r&&(!belongs(r,garage)||r.fid!==v.id||r.kid!==a.kundeId||r.job!==a.id))jobs.delete(key);
  }
  return {people,cars,jobs};
}
const exact=x=>str(x).replace(/\s+/g,' ').toLocaleLowerCase('de-CH');
function recommendations({db,garage,admin,today,fid,kid,exclude,query='',fitted}={}){
  if(admin!==true||!date(today)||!id(fid)||!id(kid))return [];
  const data=records(db,garage),v=data?.cars.get(fid);
  if(!v||v.kundeId!==kid)return [];
  const transferred=rows(v.besitzHistory).some(h=>h.bis||h.kundeId!==kid);
  const same=a=>a?.fahrzeugId===fid&&a.kundeId===kid&&a.datum<=today;
  const past=[...data.jobs.values()].filter(a=>same(a)&&done(a));
  const terms=tokens(query),results=[];
  for(const p of validRows(v.offenePunkte,garage).values()){
    if(p.erledigt!==false||!date(p.datum)||p.datum>today||!str(p.text)||
        p.kundeId!=null&&p.kundeId!==kid||p.fahrzeugId!=null&&p.fahrzeugId!==fid||
        str(p.vin)&&exact(p.vin)!==exact(v.vin)||!terms.every(t=>norm(p.text).includes(t)))continue;
    const key=exact(p.text),source=data.jobs.get(p.auftragId);
    // An edited or removed finding is not a current recommendation.
    if(p.auftragId!=null){
      if(!same(source)||!done(source)||source.id===exclude||
          !rows(source.maengel).some(m=>belongs(m,garage)&&!m.geloescht&&!m.erledigt&&exact(m.text)===key))continue;
    }else if(transferred&&p.kundeId!==kid)continue;
    // The date alone never proves completion. Use a checked task or an explicitly fitted part.
    const covered=past.some(a=>a.id!==p.auftragId&&a.datum>p.datum&&(!source||a.datum>source.datum)&&(
      rows(a.checkliste).some(c=>belongs(c,garage)&&!c.geloescht&&c.erledigt===true&&exact(c.text)===key)||
      typeof fitted==='function'&&rows(fitted(a)).some(r=>r.status==='verbaut'&&!r.declined&&belongs(r.p,garage)&&
        exact(r.p.beschreibung||r.p.bezeichnung)===key.replace(/ (ersetzen|erneuern|wechseln)$/,''))));
    if(covered)continue;
    results.push({kind:'point',point:p.id,kid,fid,title:'Offene Empfehlung',date:p.datum,text:str(p.text),
      urgent:p.prio==='dringend',status:(p.prio==='dringend'?'Dringend · ':'')+'Fahrzeugakte · Offene Punkte'});
  }
  return results.sort((a,b)=>Number(b.urgent)-Number(a.urgent)||b.date.localeCompare(a.date)).slice(0,40);
}
function vendorNotes({garage,admin,ready,vendors,query=''}={}){
  if(admin!==true||ready!==true||!str(garage))return [];
  const terms=tokens(query);
  return [...validRows(vendors,garage).values()].filter(v=>str(v.name)&&str(v.bemerkung)&&
    terms.every(t=>norm(v.name+' '+v.bemerkung+' '+str(v.kategorie)).includes(t)))
    .map(v=>({kind:'vendor',vendor:v.id,title:str(v.name),status:'Lieferantenstamm · Bemerkung',text:str(v.bemerkung)}))
    .sort((a,b)=>a.title.localeCompare(b.title,'de-CH')).slice(0,40);
}
// Only these technical labels may reach the mechanic view, never source text or private history.
const topics=[
  ['Bremsen',/brems/],['Kühlung',/kuhlmittel|wasserpumpe|kuhler|kuhlung/],['Klimaanlage',/klima/],
  ['Fahrwerk',/fahrwerk|stossdampfer|radlager|lenkung/],['Räder',/reifen|pneu|radwechsel|rader/],
  ['Batterie',/batterie/],['Ölservice',/olwechsel|olservice|olfilter/],['Antrieb',/motor|getriebe|kupplung|antrieb/],
  ['Beleuchtung',/scheinwerfer|beleuchtung|rucklicht/],['Abgasanlage',/partikelfilter|abgas|auspuff/]
];
function mechanicHints({db,garage,actor,profile,employees,today,job}={}){
  if(!date(today)||!str(actor)||profile?.id!==actor||profile.garage_id!==garage||profile.aktiv!==true||
      profile.rolle!=='mechaniker'||!str(profile.vorname)||!str(profile.nachname))return [];
  const who=exact(profile.vorname+' '+profile.nachname);
  const staff=rows(employees).filter(m=>exact(m.vorname+' '+m.nachname)===who);
  if(staff.length!==1||!validRows(employees,garage).has(staff[0].id))return [];
  const worker=staff[0],periods=rows(worker.anstellungen);
  const employed=d=>(periods.length?periods:[worker]).some(p=>(!p.eintritt||date(p.eintritt)&&p.eintritt<=d)&&
    (!p.austritt||date(p.austritt)&&p.austritt>=d));
  const data=records(db,garage),active=data?.jobs.get(job);
  const mine=a=>exact(a.mechanikerName)===who&&(a.mechanikerId==null||String(a.mechanikerId)===String(worker.id))&&employed(a.datum);
  if(!active||done(active)||!employed(today)||!mine(active))return [];
  const out=[];
  for(const a of data.jobs.values()){
    if(!done(a)||!mine(a)||a.datum>=active.datum||a.datum>today||
       a.kundeId!==active.kundeId||a.fahrzeugId!==active.fahrzeugId)continue;
    const labels=items=>topics.filter(([,pattern])=>items.some(c=>belongs(c,garage)&&!c.geloescht&&pattern.test(norm(c.text)))).map(([t])=>t);
    const checks=labels(rows(a.checkliste).filter(c=>c.erledigt===true));
    const findings=labels(rows(a.maengel));
    if(checks.length||findings.length)out.push({date:a.datum,checks,findings});
  }
  return out.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,3);
}
function build({db,garage,admin=false,today,fid=null,kid=null,exclude=null,query='',similar=false}={}){
  if(admin!==true||!str(garage)||!date(today))return [];
  const data=records(db,garage);
  if(!data)return [];
  const {people,cars,jobs}=data;
  if(fid!=null&&(!cars.has(fid)||kid!=null&&cars.get(fid).kundeId!==kid)||kid!=null&&!people.has(kid))return [];
  const current=fid!=null?cars.get(fid):null,targetKid=kid??current?.kundeId;
  const terms=tokens(query),result=[];
  // Cross-vehicle cases deliberately exclude customer identity, notes and contact details.
  function add(row,text,identity='',searchText=text){
    if(!str(text))return;
    const hay=norm(searchText+' '+identity),matched=terms.filter(t=>hay.includes(t)).length;
    if(terms.length&&matched!==terms.length)return;
    if(similar&&!terms.length)return;
    result.push({...row,text:str(text),score:matched});
  }
  if(!similar)for(const k of people.values()){
    if(targetKid!=null&&k.id!==targetKid)continue;
    add({kind:'customer',kid:k.id,title:'Kundenbemerkung · '+name(k),date:date(str(k.updatedAt).slice(0,10))?str(k.updatedAt).slice(0,10):'',status:'Dokumentierte Bemerkung'},k.bemerkungen,name(k));
  }
  for(const a of jobs.values()){
    if(a.id===exclude||a.datum>today)continue;
    const v=cars.get(a.fahrzeugId),k=people.get(a.kundeId);
    if(similar?(!done(a)||v.id===fid):((fid!=null&&v.id!==fid)||(targetKid!=null&&k.id!==targetKid)))continue;
    const technical=[a.beschreibung,...rows(a.positionen).map(p=>p.beschreibung),...rows(a.maengel).map(p=>p.text)].map(str).filter(Boolean);
    const detail=[...technical,...(similar?[]:[a.notizen,a.mechNotizen,...rows(a.werkstattFragen).map(p=>[p.text,p.status].map(str).filter(Boolean).join(' · '))])].map(str).filter(Boolean);
    const content=[...new Set(detail)].join('\n');
    // An open order is evidence of a plan, not proof that the work was performed.
    add({kind:'job',completed:done(a),job:a.id,fid:v.id,kid:k.id,title:similar?[str(v.marke),str(v.modell)].filter(Boolean).join(' '):label(v),date:a.datum,status:similar?'Vergleichsfall · Auftrag abgeschlossen':done(a)?'Auftrag abgeschlossen':'Auftrag offen · keine Ausführungsbestätigung'},content,similar?[v.marke,v.modell].join(' '):label(v)+' '+name(k));
  }
  return result.sort((a,b)=>b.score-a.score||b.date.localeCompare(a.date)||a.kind.localeCompare(b.kind)).slice(0,40);
}
function intent(raw){
  const text=str(raw),n=norm(text);
  const remember=text.match(/^(?:(?:hey|hallo|hoi)\s+)?(?:autohelfer[,: ]+)?(?:merk(?:e)? dir|speichere als erinnerung)\s*[:,-]?\s+(.+)$/i);
  if(remember&&!/^(?:ziel|priorit[aä]t|entscheid)\b/i.test(remember[1]))return {type:'remember',query:remember[1]};
  const question=/\b(?:was|wann|welche|welcher|welchen|wie|wo|gab|zeig|zeige|suche|offene|gibt)\b/.test(n);
  if(/\b(?:lieferant|lieferanten|lieferantenerfahrung|lieferantenerfahrungen|lieferantenwissen)\b/.test(n)&&
      (question||/\b(?:lieferantenerfahrungen|lieferantenwissen)\b/.test(n))&&!/\b(?:bestell\w*|rechnung\w*|bezahlen|erfassen|speichern|anlegen)\b/.test(n))
    return {type:'vendors',query:tokens(n).filter(t=>!['uber','lieferant','lieferanten','lieferantenerfahrungen','lieferantenerfahrung','lieferantenwissen','erfahrungen','erfahrung','unserem','unseren','unsere','steht','notiert','zeig','uns'].includes(t)).join(' ')};
  if(question&&/\b(?:empfehlung|empfehlungen|empfohlen|offene[nr]? punkte)\b/.test(n)&&
      /\b(?:offen|offene|offenen|empfehlungen|empfehlung|ausstehend)\b/.test(n)&&!/\b(?:rechnungen|offerte|termine|kundenradar)\b/.test(n))
    return {type:'points',query:tokens(n).filter(t=>!['empfehlung','empfehlungen','empfohlen','punkte','offene','offenen','offen','ausstehend','zeig','fur','gibt','uns','hier','aktuell','sind'].includes(t)).join(' ')};
  if(/\bwas (?:haben wir|wurde)\b/.test(n)&&/\b(?:letzten mal|letzten besuch|letzten auftrag|letztmals)\b/.test(n)&&/\b(?:gemacht|erledigt|gepruft|ausgefuhrt)\b/.test(n))
    return {type:'search',query:'',lastVisit:true};
  if(/\b(?:garage[n]?gedachtnis|digitales gedachtnis|gedachtnis der garage)\b/.test(n))return {type:'search',query:text.replace(/^(?:zeige? mir |öffne |suche im )?/i,'').replace(/(?:das )?(?:digitale[sn]? )?(?:garagengedächtnis|gedächtnis der garage|gedächtnis)\s*[:,-]?\s*/i,'').trim()};
  if(/\b(?:ahnliche|ahnlichen|vergleichbare|vergleichbaren|dasselbe|gleiches|gleichen)\b/.test(n)&&/\b(?:fall|falle|fehler|fehlerbild|reparatur|problem|fahrzeug)\b/.test(n))return {type:'similar',query:text};
  if(/\b(?:versprochen|zugesagt|vereinbart|vereinbarung|garantie)\b/.test(n)&&/\b(?:was|welche|warum|wann)\b/.test(n))return {type:'promises',query:text};
  if(/\b(?:ersetzt|verbaut|gewechselt|repariert|festgestellt)\b/.test(n)&&/\b(?:was|wann|warum|welche)\b/.test(n)&&/\b(?:letzte|letzten|letztem|wir|wurde|diesem|fahrzeug)\b/.test(n))return {type:'search',query:text};
  if(/\b(?:zuruckgestellt|abgelehnt|empfohlen|kundenwunsch|kundenwunsche)\b/.test(n)&&/\b(?:was|warum|welche|wann)\b/.test(n))return {type:'search',query:text};
  return null;
}
const api=Object.freeze({build,intent,tokens,mechanicHints,recommendations,vendorNotes});
if(typeof module==='object'&&module.exports)module.exports=api;else root.ahGarageMemoryCore=api;
})(typeof globalThis==='object'?globalThis:this);
