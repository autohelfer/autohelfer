/* Kundenradar: transparent calculations over the current garage's documented sources. */
(function(root){
'use strict';
const DAY=86400000,asDay=x=>{if(typeof x!=='string')return '';const d=x.slice(0,10);if(!/^\d{4}-\d\d-\d\d$/.test(d))return '';const n=new Date(d+'T12:00:00Z');return Number.isFinite(+n)&&n.toISOString().slice(0,10)===d?d:'';};
const plus=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*DAY).toISOString().slice(0,10);
const delta=(a,b)=>Math.round((Date.parse(a)-Date.parse(b))/DAY);
const list=x=>Array.isArray(x)?x.filter(v=>v&&typeof v==='object'):[];
const id=x=>Number.isSafeInteger(x)&&x>0;
const text=x=>typeof x==='string'?x.trim():'';
const median=x=>{const a=[...x].sort((a,b)=>a-b),i=Math.floor(a.length/2);return a.length%2?a[i]:(a[i-1]+a[i])/2;};
const done=a=>['erledigt','freigegeben','fakturiert'].includes(a.status);
const validJob=a=>!a.schnellinfo&&a.auftragstyp!=='intern'&&a.typ!=='intern'&&!['offerte','storniert'].includes(a.status);
const tyreWork=a=>/\b(?:radwechsel|reifenwechsel|räderwechsel|raederwechsel|sommerreifen montiert|winterreifen montiert)\b/i.test([a.beschreibung,...list(a.positionen).map(p=>p.beschreibung)].filter(Boolean).join(' '));
const plate=s=>text(s).toUpperCase().replace(/[^A-Z0-9]/g,'');
const serviceWork=a=>a.service===true||/\b(?:service|wartung|inspektion|jahresservice|fahrzeugservice|motoroelwechsel|motorölwechsel|oelwechsel|maintenance)\b/i.test(
 [a.beschreibung,...list(a.positionen).filter(p=>p.typ==='arbeit').map(p=>p.beschreibung)].join(' '));
function destination(ch,s){
 if(ch==='mail')return text(s).toLowerCase();
 const digits=text(s).replace(/\D/g,'').replace(/^00/,'').replace(/^410(?=7\d{8}$)/,'41');
 return /^0?7[5-9]\d{7}$/.test(digits)?'41'+digits.slice(-9):digits;
}
const season=d=>{const m=+d.slice(5,7);return m>=3&&m<=5?'spring':m>=9&&m<=11?'autumn':null;};
const name=k=>text(k.firma)||[text(k.vorname),text(k.nachname)].filter(Boolean).join(' ')||'Kunde prüfen';
const carName=v=>[text(v.kennzeichen),text(v.marke),text(v.modell)].filter(Boolean).join(' ');
const resultEmpty=()=>({early:0,overdue:0,high:0,insufficient:0,rows:[],recovered:[],revenue:null,riskRevenue:null});
const outcomeNames={appointment:'Termin vereinbart',later:'Später kontaktieren',sold:'Fahrzeug verkauft',moved:'Weggezogen',switched:'Garage gewechselt',no_reply:'Keine Rückmeldung',stop:'Keine weitere Kundenradar-Ansprache',reached:'Gespräch geführt'};
const states=Object.keys(outcomeNames);
function validOutcome(v,today){
 return v&&typeof v==='object'&&v.version===1&&states.includes(v.status)&&asDay(v.at)===v.at&&v.at<=today&&asDay(v.baseline)===v.baseline&&v.baseline<=v.at&&id(v.fid)&&
  (v.until===''||asDay(v.until)===v.until&&v.until>=v.at)&&typeof v.actor==='string'&&v.actor.length>0;
}
function classify(days,tolerance,today,expected){
 const late=delta(today,expected);
 if(late < -Math.min(30,Math.max(14,Math.round(days*.13))))return null;
 return {level:late>=Math.max(30,Math.round(days*.30),tolerance*2)?'high':late>=Math.max(3,tolerance)?'overdue':'early',late};
}
function build({db,garage,admin=false,today,profiles={},contacts=null,tires=[],billsReady=false}={}){
 const empty=resultEmpty(),local=o=>o&&[o.garageId,o.garage_id].every(x=>x==null||x===garage);
 if(admin!==true||!text(garage)||asDay(today)!==today||!local(db)||!profiles||typeof profiles!=='object')return empty;
 const active=o=>local(o)&&id(o.id)&&!o.geloescht&&o.status!=='inaktiv';
 function unique(v){const map=new Map();for(const o of list(v)){if(!id(o.id))continue;map.set(o.id,map.has(o.id)?null:o);}return map;}
 const persons=unique(db.kunden),cars=unique(db.fahrzeuge),jobs=unique(db.auftraege),bills=unique(db.rechnungen);
 const countVIN=new Map();
 for(const v of cars.values()){const vin=text(v?.vin).toUpperCase().replace(/\s/g,'');if(active(v)&&vin)countVIN.set(vin,(countVIN.get(vin)||0)+1);}
 const owned=new Map(),invalid=new Set(),history=new Map(),blocked=new Set(),proposals=list(contacts?.proposals),dues=list(contacts?.dues);
 for(const v of cars.values()){
   if(!active(v)||!active(persons.get(v.kundeId)))continue;
   const vin=text(v.vin).toUpperCase().replace(/\s/g,'');
   if(vin&&countVIN.get(vin)!==1){invalid.add(v.kundeId);continue;}
   if(v.besitzHistory!=null){
     const current=list(v.besitzHistory).filter(h=>!h.bis);
     if(!Array.isArray(v.besitzHistory)||v.besitzHistory.length&&(current.length!==1||current[0].kundeId!==v.kundeId||
       current[0].von!=null&&(!asDay(current[0].von)||asDay(current[0].von)>today))){invalid.add(v.kundeId);continue;}
   }
   if(!owned.has(v.kundeId))owned.set(v.kundeId,[]);owned.get(v.kundeId).push(v);
 }
 // A pending job still counts before the receptionist completes the guest profile.
 const guests=[];
 for(const a of list(db.auftraege)){
   if(!local(a)||a.geloescht||a.auftragstyp==='intern'||a.typ==='intern'||!['offen','geplant','in_arbeit','fertig'].includes(a.status))continue;
   if(id(a.kundeId))blocked.add(a.kundeId);
   const owner=cars.get(a.fahrzeugId)?.kundeId;
   if(owner)blocked.add(owner);
   if(!a.fahrzeugId&&a.schnellinfo)guests.push(plate(a.schnellinfo));
 }
 // Respect a stop recorded under a second profile for the same address.
 const destinations={wa:new Set(),mail:new Set()};
 function stop(ch,c){
   if(c?.state!=='stop'||!['wa','mail'].includes(ch))return;
   const dest=destination(ch,c.dest);if(dest)destinations[ch].add(dest);
 }
 for(const record of Object.values(profiles))for(const ch of ['wa','mail'])stop(ch,record?.data?.[ch]);
 for(const c of list(contacts?.consents))stop(c.channel,c);
 const known=new Map();
 for(const a of jobs.values()){
   if(!a||!local(a)||!active(persons.get(a.kundeId))||a.geloescht||!validJob(a))continue;
   const d=asDay(a.datum),v=cars.get(a.fahrzeugId);
   if(!done(a))continue;
   if(!d||d>today){invalid.add(a.kundeId);continue;}
   if(!v||!local(v)||v.kundeId!==a.kundeId||v.geloescht){if(delta(today,d)<400)invalid.add(a.kundeId);continue;}
   if(a.fahrzeugannahme&&(a.fahrzeugannahme.kid!==a.kundeId||a.fahrzeugannahme.fid!==a.fahrzeugId||a.fahrzeugannahme.job!==a.id)){invalid.add(a.kundeId);continue;}
   if(!history.has(a.kundeId))history.set(a.kundeId,[]);
   history.get(a.kundeId).push({a,day:d,vehicle:v.id});known.set(a.id,a);
 }
 // Ambiguous orders must never create a false absence.
 for(const a of list(db.auftraege))if(!jobs.get(a.id)&&validJob(a)&&!a.geloescht&&id(a.kundeId))invalid.add(a.kundeId);
 const invoiceRows=[];
 if(billsReady)for(const b of bills.values()){
   if(!b||!local(b)||b.geloescht||!['bezahlt','ausstehend','mahnung'].includes(b.status))continue;
   const a=known.get(b.auftragId),d=asDay(b.datum);
   if(!a||a.kundeId!==b.kundeId||a.fahrzeugId!==b.fahrzeugId||!d||d>today||
      !/^\d+(?:\.\d{1,2})?$/.test(String(b.total)))continue;
   const cents=Math.round(Number(b.total)*100);
   if(Number.isSafeInteger(cents)&&cents>0)invoiceRows.push({kid:a.kundeId,job:a.id,day:d,cents,visit:asDay(a.datum)});
 }
 const billCount=new Map();for(const b of invoiceRows)billCount.set(b.job,(billCount.get(b.job)||0)+1);
 const invoices=invoiceRows.filter(b=>billCount.get(b.job)===1);
 let riskCents=0,recoveryCents=0;
 for(const [kid,vv] of owned){
   if(invalid.has(kid))continue;
   const k=persons.get(kid),records=(history.get(kid)||[]).sort((a,b)=>a.day.localeCompare(b.day)||a.a.id-b.a.id);
   if(!records.length){empty.insufficient++;continue;}
   const visits=[];
   for(const r of records){if(!visits.length||delta(r.day,visits.at(-1).day)>=14)visits.push(r);else{visits[visits.length-1]=r;}}
   const last=records.at(-1),p=profiles['a:'+kid]?.data||{},outcome=p.customerRadar;
   if(outcome&&!validOutcome(outcome,today))continue;
   // A later real visit is not an attribution claim; it is a documented return after contact.
   const contactDays=proposals.filter(r=>r.customer===kid&&r.topic==='customer_radar'&&r.status==='confirmed'&&asDay(r.confirmedAt)).map(r=>asDay(r.confirmedAt));
   if(outcome&&['reached','appointment'].includes(outcome.status))contactDays.push(outcome.at);
   const contactsBeforeReturn=contactDays.filter(d=>d<last.day&&delta(last.day,d)<=90).sort();
   if(contactsBeforeReturn.length&&delta(today,last.day)<=90){
     const c=contactsBeforeReturn.at(-1),revenue=invoices.filter(b=>b.kid===kid&&b.visit>c&&delta(b.visit,c)<=90).reduce((n,b)=>n+b.cents,0);
     empty.recovered.push({kid,name:name(k),contact:c,visit:last.day,revenue:billsReady?revenue/100:null});
     recoveryCents+=revenue;
   }
   if(blocked.has(kid)||p.recallAfter&&(!asDay(p.recallAfter)||p.recallAfter>today)||p.gapPauseUntil&&(!asDay(p.gapPauseUntil)||p.gapPauseUntil>today))continue;
   if(vv.some(v=>{const n=plate(v.kennzeichen);return n&&guests.some(g=>g.includes(n));}))continue;
   const stopped=ch=>p[ch]?.state==='stop'||destinations[ch].has(destination(ch,ch==='wa'?k.mobile||k.telefon:k.email))||
     list(contacts?.consents).some(c=>c.customer===kid&&c.state==='stop'&&c.channel===ch);
   if(stopped('wa')&&stopped('mail'))continue;
   if(outcome&&(outcome.status==='stop'||['sold','moved','switched'].includes(outcome.status)&&outcome.baseline===last.day||outcome.baseline===last.day&&outcome.until>today))continue;
   if(proposals.some(r=>r.customer===kid&&(
     r.status==='confirmed'&&asDay(r.confirmedAt)&&delta(today,asDay(r.confirmedAt))<30||
     r.status==='claimed'||r.current!==false&&['marketing','appointment_invite'].includes(r.purpose)&&(
       r.status==='deferred'&&(!asDay(r.deferUntil)||asDay(r.deferUntil)>today)||['approved','draft'].includes(r.status)))))continue;
   if(list(p.log).some(x=>asDay(x.at)&&delta(today,asDay(x.at))<30))continue;
   const activeCar=vv.find(v=>v.id===last.vehicle)||vv[0];
   let candidates=[],intervals=[];
   for(let i=1;i<visits.length;i++){const n=delta(visits[i].day,visits[i-1].day);if(n>=21&&n<=850)intervals.push(n);else intervals=[];}
   intervals=intervals.slice(-6);
   if(intervals.length>=2){
     const typical=Math.round(median(intervals)),spread=Math.max(...intervals)-Math.min(...intervals);
     if(spread<=Math.max(Math.min(30,Math.round(typical*.25)),typical*.45)){
       const expected=plus(last.day,typical),c=classify(typical,Math.min(30,Math.round(spread/2)),today,expected);
       if(c)candidates.push({...c,expected,interval:typical,fid:activeCar.id,reason:'Besuchsintervall aus '+intervals.length+' vergleichbaren Abständen',source:'cadence'});
     }else empty.insufficient++;
   }else empty.insufficient++;
   for(const v of vv){
     const rr=records.filter(r=>r.vehicle===v.id),recent=rr.at(-1);
     const wheel=list(tires).some(w=>local(w)&&w.kundeId===kid&&w.fahrzeugId===v.id&&!w.geloescht&&w.status==='eingelagert');
     // Seasonal recurring visits require two confirmed same-season changes, not merely a stored set.
     if(wheel&&delta(today,last.day)>=30)for(const target of ['spring','autumn']){
       const ss=rr.filter(r=>tyreWork(r.a)&&season(r.day)===target),lastSeason=ss.at(-1),prior=ss.find(r=>lastSeason&&r.day.slice(0,4)===String(+lastSeason.day.slice(0,4)-1));
       if(!prior||delta(lastSeason.day,prior.day)<300||delta(lastSeason.day,prior.day)>430)continue;
       const year=String(+lastSeason.day.slice(0,4)+1),mmdd=lastSeason.day.slice(4),expected=asDay(year+mmdd)||year+'-02-28';
       if(recent?.day>=expected||delta(today,expected)>150)continue;
       const c=classify(365,10,today,expected);if(c)candidates.push({...c,expected,interval:365,fid:v.id,season:target,reason:'Eingelagerte Räder · wiederkehrender Saisonwechsel',source:'tyres'});
     }
     // Only verified service dates, not inferred service suggestions.
     const ds=dues.filter(d=>local(d)&&d.vehicle===v.id&&d.customer===kid&&d.topic==='service');
     if(ds.length===1&&ds[0].state==='date'&&asDay(ds[0].due)===ds[0].due&&(!recent||recent.day<ds[0].due)){
       const expected=ds[0].due,c=classify(365,7,today,expected);
       // Reuse the current server decision, including services done before the due date.
       const checks=proposals.filter(p=>p.current!==false&&p.purpose==='appointment_invite'&&p.topic==='service'&&p.vehicle===v.id);
       if(checks.length){
         if(checks.length!==1||checks[0].customer!==kid||checks[0].dueId!==ds[0].id||checks[0].due!==expected||checks[0].status!=='proposal')continue;
       }else if(rr.some(r=>r.day>=plus(expected,-30)&&serviceWork(r.a)))continue;
       if(c&&delta(today,expected)<=365)candidates.push({...c,expected,interval:365,fid:v.id,reason:'Bestätigter Service-Terminbedarf',source:'service'});
     }
   }
   if(!candidates.length)continue;
   const rank={high:3,overdue:2,early:1};candidates.sort((a,b)=>rank[b.level]-rank[a.level]||b.late-a.late);
   const c=candidates[0],v=vv.find(v=>v.id===c.fid),old=invoices.filter(b=>b.kid===kid&&b.day>=plus(last.day,-365)&&b.day<=last.day).reduce((n,b)=>n+b.cents,0);
   const row={...c,kid,name:name(k),car:carName(v),last:last.day,visits:visits.length,baseline:last.day,historical:billsReady?old/100:null,
      daysSince:delta(today,last.day),tireStored:list(tires).some(w=>local(w)&&w.kundeId===kid&&w.fahrzeugId===v.id&&!w.geloescht&&w.status==='eingelagert'),wa:!stopped('wa'),mail:!stopped('mail')};
   empty.rows.push(row);empty[c.level]++;riskCents+=old;
 }
 empty.rows.sort((a,b)=>({high:3,overdue:2,early:1}[b.level]-{high:3,overdue:2,early:1}[a.level])||b.late-a.late||(b.historical||0)-(a.historical||0)||a.kid-b.kid);
 empty.recovered.sort((a,b)=>b.visit.localeCompare(a.visit));
 empty.revenue=billsReady?recoveryCents/100:null;empty.riskRevenue=billsReady?riskCents/100:null;return empty;
}
function outcome(old,row,status,today,actor,days=30){
 if(!states.includes(status)||!id(row?.fid)||!asDay(row.baseline)||!asDay(today)||row.baseline>today||!text(actor))return null;
 if(old&&!validOutcome(old,today))return null;
 const forever=['stop','sold','moved','switched'].includes(status);
 const until=forever?'':plus(today,Math.max(7,Math.min(180,Number.isSafeInteger(days)?days:30)));
 return {version:1,status,at:today,baseline:row.baseline,fid:row.fid,actor,until};
}
function intent(t){return /\bkundenradar\b|\b(?:verlorene|auffallige|inaktive) kunden\b|kundenruckgewinn|stammkunden.*(?:nicht mehr|weggeblieben)|welche.*kunden.*(?:diese woche kontaktieren|nicht mehr.*(?:gekommen|kommen)|(?:reifen|rader).*seit.*herbst)/.test(String(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase());}
const api={build,outcome,intent,outcomeNames,asDay,plus,delta};
if(typeof module==='object'&&module.exports)module.exports=api;else root.ahCustomerRadarCore=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
