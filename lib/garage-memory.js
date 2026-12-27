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
function build({db,garage,admin=false,today,fid=null,kid=null,exclude=null,query='',similar=false}={}){
  if(admin!==true||!str(garage)||!date(today))return [];
  const local=o=>o&&[o.garageId,o.garage_id].every(x=>x==null||x===garage);
  if(!local(db))return [];
  const active=o=>local(o)&&id(o.id)&&!o.geloescht&&o.status!=='inaktiv';
  const unique=list=>{const all=rows(list),map=new Map();for(const o of all){if(!id(o.id))continue;map.set(o.id,map.has(o.id)?null:o);}return new Map([...map].filter(([,o])=>active(o)));};
  const people=unique(db.kunden),cars=unique(db.fahrzeuge),jobs=unique(db.auftraege);
  const vins=new Map();
  for(const v of cars.values()){const vin=norm(v.vin).replace(/ /g,'');if(vin)vins.set(vin,(vins.get(vin)||0)+1);}
  for(const [key,v] of cars){const vin=norm(v.vin).replace(/ /g,'');if(!people.has(v.kundeId)||(vin&&vins.get(vin)!==1))cars.delete(key);}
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
    if(a.id===exclude||a.schnellinfo||a.typ==='intern'||a.auftragstyp==='intern'||['offerte','storniert'].includes(a.status)||!date(a.datum)||a.datum>today||!cars.has(a.fahrzeugId))continue;
    const v=cars.get(a.fahrzeugId),k=people.get(a.kundeId);
    if(!k||v.kundeId!==a.kundeId||a.fahrzeugannahme&&(a.fahrzeugannahme.fid!==v.id||a.fahrzeugannahme.kid!==k.id||a.fahrzeugannahme.job!==a.id))continue;
    if(similar?(!done(a)||v.id===fid):((fid!=null&&v.id!==fid)||(targetKid!=null&&k.id!==targetKid)))continue;
    const technical=[a.beschreibung,...rows(a.positionen).map(p=>p.beschreibung),...rows(a.maengel).map(p=>p.text)].map(str).filter(Boolean);
    const detail=[...technical,...(similar?[]:[a.notizen,a.mechNotizen,...rows(a.werkstattFragen).map(p=>[p.text,p.status].map(str).filter(Boolean).join(' · '))])].map(str).filter(Boolean);
    const content=[...new Set(detail)].join('\n');
    // An open order is evidence of a plan, not proof that the work was performed.
    add({kind:'job',job:a.id,fid:v.id,kid:k.id,title:similar?[str(v.marke),str(v.modell)].filter(Boolean).join(' '):label(v),date:a.datum,status:similar?'Vergleichsfall · Auftrag abgeschlossen':done(a)?'Auftrag abgeschlossen':'Auftrag offen · keine Ausführungsbestätigung'},content,similar?[v.marke,v.modell].join(' '):label(v)+' '+name(k));
  }
  return result.sort((a,b)=>b.score-a.score||b.date.localeCompare(a.date)||a.kind.localeCompare(b.kind)).slice(0,40);
}
function intent(raw){
  const text=str(raw),n=norm(text);
  const remember=text.match(/^(?:(?:hey|hallo|hoi)\s+)?(?:autohelfer[,: ]+)?(?:merk(?:e)? dir|speichere als erinnerung)\s*[:,-]?\s+(.+)$/i);
  if(remember&&!/^(?:ziel|priorit[aä]t|entscheid)\b/i.test(remember[1]))return {type:'remember',query:remember[1]};
  if(/\b(?:garage[n]?gedachtnis|digitales gedachtnis|gedachtnis der garage)\b/.test(n))return {type:'search',query:text.replace(/^(?:zeige? mir |öffne |suche im )?/i,'').replace(/(?:das )?(?:digitale[sn]? )?(?:garagengedächtnis|gedächtnis der garage|gedächtnis)\s*[:,-]?\s*/i,'').trim()};
  if(/\b(?:ahnliche|ahnlichen|vergleichbare|vergleichbaren|dasselbe|gleiches|gleichen)\b/.test(n)&&/\b(?:fall|falle|fehler|fehlerbild|reparatur|problem|fahrzeug)\b/.test(n))return {type:'similar',query:text};
  if(/\b(?:versprochen|zugesagt|vereinbart|vereinbarung|garantie)\b/.test(n)&&/\b(?:was|welche|warum|wann)\b/.test(n))return {type:'promises',query:text};
  if(/\b(?:ersetzt|verbaut|gewechselt|repariert|festgestellt)\b/.test(n)&&/\b(?:was|wann|warum|welche)\b/.test(n)&&/\b(?:letzte|letzten|letztem|wir|wurde|diesem|fahrzeug)\b/.test(n))return {type:'search',query:text};
  if(/\b(?:zuruckgestellt|abgelehnt|empfohlen|kundenwunsch|kundenwunsche)\b/.test(n)&&/\b(?:was|warum|welche|wann)\b/.test(n))return {type:'search',query:text};
  return null;
}
const api=Object.freeze({build,intent,tokens});
if(typeof module==='object'&&module.exports)module.exports=api;else root.ahGarageMemoryCore=api;
})(typeof globalThis==='object'?globalThis:this);
