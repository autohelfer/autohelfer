// Fahrzeugausweis. Nur Vorschläge und ausgewählte Stammdaten, kein Schreibzugriff.
(() => {
  'use strict';
  const person={vorname:80,nachname:80,firma:120,strasse:120,plz:10,ort:80,geburtsdatum:10};
  const car={kennzeichen:20,vin:17,marke:60,modell:60,typ:60,erstzulassung:10,leistung:8,
    stammnummer:20,typengenehmigung:40,versicherung:60};
  const fuels=['benzin','diesel','hybrid','plug-in-hybrid','elektro','gas','wasserstoff','andere'];
  const text=v=>typeof v==='string'||Number.isFinite(v)?String(v).trim().replace(/\s+/gu,' '):'';
  const word=v=>text(v).normalize('NFC').toLowerCase();
  const equal=(a,b)=>!!word(a)&&word(a)===word(b);
  const vin=v=>text(v).replace(/\s+/g,'').toUpperCase();
  const stem=v=>text(v).replace(/[.\s]/g,'');
  const plate=v=>vin(v).replace(/[.-]/g,'');
  const validVin=v=>/^[A-HJ-NPR-Z\d]{17}$/.test(vin(v));
  const validStem=v=>/^\d{9}$/.test(stem(v));
  const validId=id=>Number.isSafeInteger(id)&&id>0;
  const active=r=>r&&validId(r.id)&&!r.geloescht&&r.status!=='inaktiv';
  const company=c=>c?.kundenArt==='firma'||!!text(c?.firma);
  const day=d=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Zurich'}).format(d);
  const validDate=v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&
    new Date(v).toISOString().slice(0,10)===v;
  function refuse(message,code='INVALID'){throw Object.assign(new Error(message),{code});}

  function pick(input,keys,prefix=''){
    const out={};
    for(const key of Object.keys(keys)){
      const name=prefix+key;
      if(!input||!Object.hasOwn(input,name))continue;
      const value=text(input[name]);
      if(!value)continue;
      if(key==='kennzeichen')out[key]=plate(value);
      else if(key==='vin')out[key]=vin(value);
      else if(key==='stammnummer'&&validStem(value))out[key]=stem(value).replace(/^(...)(...)(...)$/,'$1.$2.$3');
      else out[key]=value;
    }
    return out;
  }
  function fields(raw){
    return {customer:pick(raw,person,'halter_'),vehicle:pick(raw,car)};
  }
  // Nie aus Hubraum, Leistung, Jahrgang oder VIN-Zeichen raten. Nur Vorschläge.
  function fuelSuggestion(f,db){
    const model=text(f.modell).toUpperCase(), type=text(f.typ).toUpperCase();
    const spec=model+' '+type;
    const markers=[];
    if(/\b(?:PHEV|PLUG[ -]?IN[ -]?HYBRID)\b/.test(spec))markers.push('plug-in-hybrid');
    else if(/\b(?:HYBRID|HEV|MHEV|ETSI)\b/.test(spec))markers.push('hybrid');
    if(/\b(?:BEV|ELEKTRO|ELECTRIC)\b/.test(spec))markers.push('elektro');
    if(!markers.includes('hybrid')&&!markers.includes('plug-in-hybrid')){
      if(/\b(?:TDI|HDI|BLUEHDI|CDTI|DCI|CRDI|DIESEL)\b/.test(spec))markers.push('diesel');
      if(/\b(?:TSI|TFSI|BENZIN)\b/.test(spec))markers.push('benzin');
    }
    const approval=word(f.typengenehmigung).replace(/\s/g,'');
    const matches=approval&&/^\d[a-z0-9]{5,7}$/.test(approval)?db.fahrzeuge.filter(r=>active(r)&&
      equal(r.marke,f.marke)&&word(r.typengenehmigung).replace(/\s/g,'')===approval):[];
    const stored=matches.map(r=>word(r.treibstoff));
    const known=stored.length&&stored.every(x=>fuels.includes(x)&&x===stored[0])?stored[0]:'';
    if(matches.length&&!known||new Set(markers).size>1||known&&markers.length&&known!==markers[0])return {value:'',source:'Widersprüchliche Angaben – manuell prüfen'};
    if(known)return {value:known,source:'CRM · gleiche Typengenehmigung'};
    if(markers.length===1)return {value:markers[0],source:'Vorschlag aus Typbezeichnung'};
    return {value:'',source:'Nicht eindeutig – bitte manuell wählen'};
  }
  function sameName(a,b){
    if(company(a)||company(b))return equal(a.firma,b.firma);
    return equal(a.vorname,b.vorname)&&equal(a.nachname,b.nachname);
  }
  function changedIdentity(a,b){
    return ['firma','vorname','nachname','geburtsdatum'].some(key=>
      text(a[key])&&text(b[key])&&!equal(a[key],b[key]))||
      (!!text(a.firma)&&!company(b))||((a.vorname||a.nachname||a.geburtsdatum)&&company(b));
  }
  function personReason(a,b){
    if(!sameName(a,b)||changedIdentity(a,b))return '';
    if(validDate(a.geburtsdatum)&&a.geburtsdatum===b.geburtsdatum)return 'Name und Geburtsdatum';
    if(['strasse','plz','ort'].every(key=>equal(a[key],b[key])))
      return company(a)?'Firma und Adresse':'Name und Adresse';
    return '';
  }
  function consistent(f){
    if(!Object.hasOwn(f,'besitzHistory'))return true;
    const history=f.besitzHistory;
    if(!Array.isArray(history)||history.some(h=>!h||typeof h!=='object'))return false;
    const open=history.filter(h=>!h.bis);
    return !history.length||open.length===1&&open[0].kundeId===f.kundeId;
  }
  function suggest({customer:c={},vehicle:f={}},db){
    const warnings=[],vehicles=[],customers=[];
    const cars=db.fahrzeuge.filter(row=>row&&!row.geloescht);
    const frame=vin(f.vin),serial=stem(f.stammnummer),tag=plate(f.kennzeichen);
    const matchedVin=validVin(frame)?cars.filter(row=>vin(row.vin)===frame):[];
    const matchedStem=validStem(serial)?cars.filter(row=>stem(row.stammnummer)===serial):[];
    const matchedPlate=tag?cars.filter(row=>plate(row.kennzeichen)===tag):[];
    const exact=[...new Set([...matchedVin,...matchedStem])];
    const candidate=exact.length===1?exact[0]:null;
    const conflict=exact.length>1||candidate&&(
      f.vin&&vin(candidate.vin)&&vin(candidate.vin)!==vin(f.vin)||
      f.stammnummer&&stem(candidate.stammnummer)&&stem(candidate.stammnummer)!==stem(f.stammnummer));
    if(conflict)warnings.push('Fahrgestellnummer und Stammnummer prüfen. Keine eindeutige Zuordnung.');
    if(candidate&&(!active(candidate)||!consistent(candidate)))warnings.push('Fahrzeug inaktiv oder Halterhistorie unklar. Bitte die Fahrzeugakte prüfen.');
    const found=!conflict&&active(candidate)&&consistent(candidate)?candidate:null;
    if(matchedPlate.some(row=>row!==found))warnings.push('Kontrollschild bereits erfasst. Wechselschild oder Fahrzeugwechsel prüfen.');
    for(const row of new Set([...exact,...matchedPlate])){
      if(!active(row)||!consistent(row))continue;
      const reason=matchedVin.includes(row)?'Fahrgestellnummer':matchedStem.includes(row)?'Stammnummer':'Nur Kontrollschild';
      vehicles.push({id:row.id,reason});
    }
    const owner=db.kunden.find(row=>active(row)&&row.id===found?.kundeId);
    const strong=[];
    for(const row of db.kunden.filter(active)){
      const reason=personReason(c,row);
      if(reason)strong.push(row);
      if(reason||sameName(c,row)||row===owner||!c.firma&&!c.vorname&&equal(c.nachname,row.nachname))
        customers.push({id:row.id,reason:reason||(owner===row?'Bisheriger Halter':company(row)?'Firma prüfen':'Name prüfen')});
    }
    let customerId=strong.length===1?strong[0].id:null;
    if(strong.length>1)warnings.push('Mehrere Kunden passen. Bitte den Halter auswählen.');
    if(owner&&(changedIdentity(c,owner)||customerId&&customerId!==owner.id))
      warnings.push('Möglicher Halterwechsel. Den bisherigen Kunden nicht überschreiben.');
    else if(!strong.length&&owner&&sameName(c,owner)&&customers.length===1)customerId=owner.id;
    return {customers,vehicles,customerId,vehicleId:found?.id??null,warnings};
  }

  function selected(rows,id,newId,label){
    if(id==null){
      if(!validId(newId)||rows.some(r=>Number(r?.id)===newId))
        refuse(label+' konnte nicht neu erfasst werden. Bitte die Nummer nochmals reservieren.');
      return null;
    }
    const hits=rows.filter(r=>Number(r?.id)===id);
    if(hits.length!==1||!active(hits[0]))refuse(label+' fehlt, ist inaktiv oder nicht eindeutig. Bitte neu auswählen.');
    return hits[0];
  }
  function validate(values,limits,today){
    for(const [key,value] of Object.entries(values)){
      if(!value||value.length>limits[key]||/[<>\u0000-\u001f\u007f]/.test(value))
        refuse('Bitte die Eingaben auf Länge und Sonderzeichen prüfen.');
      if(['geburtsdatum','erstzulassung'].includes(key)&&(!validDate(value)||value>today))
        refuse(key==='geburtsdatum'?'Geburtsdatum prüfen.':'Erstzulassung prüfen.');
    }
    if(values.vin&&!validVin(values.vin))refuse('Fahrgestellnummer prüfen. Erwartet werden 17 Zeichen ohne I, O oder Q.');
    if(values.stammnummer&&!validStem(values.stammnummer))refuse('Stammnummer prüfen. Erwartet werden neun Ziffern.');
    if(values.kennzeichen&&!/^[A-Z0-9]+$/.test(values.kennzeichen))refuse('Kontrollschild prüfen.');
    if(values.leistung&&!/^\d{1,4}([.,]\d{1,2})?$/.test(values.leistung))refuse('Leistung in kW prüfen.');
  }
  function checkCustomer(c,patch,old,rows,options){
    if(old&&changedIdentity(patch,old))
      refuse('Halterdaten weichen ab. Bitte den richtigen Kunden auswählen oder einen neuen Halter erfassen.');
    if(!old&&!c.firma&&(!c.vorname||!c.nachname))refuse('Vorname und Nachname oder Firma ergänzen.');
    if(!old&&c.firma&&(c.vorname||c.nachname||c.geburtsdatum))refuse('Bitte entweder eine Firma oder eine Privatperson erfassen.');
    if(old&&Object.keys(patch).every(key=>patch[key]===old[key]))return;
    const similar=rows.filter(row=>row&&!row.geloescht&&row.id!==c.id&&sameName(c,row));
    if(similar.some(row=>personReason(c,row)))refuse('Dieser Kunde ist bereits erfasst. Bitte den vorhandenen Kunden prüfen.');
    if(!old&&similar.length&&options.confirmCustomer!==true)
      refuse('Gleicher Name bereits erfasst. Handelt es sich um einen anderen Kunden?','CUSTOMER');
  }
  function checkVehicle(f,patch,old,rows,options){
    if(!old&&(!f.kennzeichen||!f.marke))refuse('Kontrollschild und Marke ergänzen.');
    if(old&&!consistent(old))refuse('Die Halterhistorie ist nicht eindeutig. Bitte die Fahrzeugakte prüfen.');
    if(old&&patch.vin&&vin(old.vin)&&vin(old.vin)!==vin(patch.vin))
      refuse('Fahrgestellnummer weicht ab. Bitte das richtige Fahrzeug auswählen.');
    if(old&&patch.stammnummer&&stem(old.stammnummer)&&stem(old.stammnummer)!==stem(patch.stammnummer))
      refuse('Stammnummer weicht ab. Bitte das richtige Fahrzeug auswählen.');
    const others=rows.filter(row=>row&&!row.geloescht&&row.id!==f.id);
    if(others.some(row=>vin(f.vin)&&vin(f.vin)===vin(row.vin)))refuse('Fahrgestellnummer bereits erfasst. Bitte die Fahrzeugakte prüfen.');
    if(others.some(row=>stem(f.stammnummer)&&stem(f.stammnummer)===stem(row.stammnummer)))refuse('Stammnummer bereits erfasst. Bitte die Fahrzeugakte prüfen.');
    if(options.confirmPlate!==true&&plate(f.kennzeichen)!==plate(old?.kennzeichen)&&
       others.some(row=>plate(f.kennzeichen)===plate(row.kennzeichen)))
      refuse('Dieses Kontrollschild ist bereits erfasst. Ist es ein anderes Fahrzeug?','PLATE');
  }
  function assignOwner(f,c,old,today,options){
    if(old?.kundeId===c.id)return;
    if(old?.kundeId!=null&&options.confirmOwner!==true)refuse('Bitte den Halterwechsel ausdrücklich bestätigen.','OWNER');
    const history=f.besitzHistory??[];
    const latest=history.find(h=>!h.bis);
    if(latest)latest.bis=today;
    else if(old?.kundeId){
      const since=Date.parse(old.createdAt);
      history.push({kundeId:old.kundeId,von:Number.isFinite(since)?day(since):today,bis:today});
    }
    history.push({kundeId:c.id,von:today,bis:null});
    Object.assign(f,{kundeId:c.id,besitzHistory:history,fahrerName:'',fahrerMobile:''});
  }
  function build({customer,vehicle},db,options){
    const now=new Date(ahSyncNow()),createdAt=now.toISOString(),today=day(now);
    const oldC=selected(db.kunden,options.customerId,options.newCustomerId,'Kunde');
    const oldF=selected(db.fahrzeuge,options.vehicleId,options.newVehicleId,'Fahrzeug');
    const cp=pick(customer,person),fp=pick(vehicle,car);
    validate(cp,person,today);
    validate(fp,car,today);
    if(vehicle?.treibstoff){
      if(!fuels.includes(vehicle.treibstoff))refuse('Treibstoff bitte aus der Liste auswählen.');
      fp.treibstoff=vehicle.treibstoff;
    }
    const c=Object.assign(oldC?ahSyncCopy(oldC):{id:options.newCustomerId,createdAt,
      kundenArt:cp.firma?'firma':'privat',vorname:'',nachname:'',firma:'',mobile:'',telefon:'',email:''},cp);
    const f=Object.assign(oldF?ahSyncCopy(oldF):{id:options.newVehicleId,createdAt,modell:'',vin:'',erstzulassung:''},fp);
    checkCustomer(c,cp,oldC,db.kunden,options);
    checkVehicle(f,fp,oldF,db.fahrzeuge,options);
    assignOwner(f,c,oldF,today,options);
    const beforeCustomer=ahSyncBusiness(oldC,'kunden'),beforeVehicle=ahSyncBusiness(oldF,'fahrzeuge');
    const operations=ahSyncDiff({kunden:oldC?[oldC]:[],fahrzeuge:oldF?[oldF]:[]},{kunden:[c],fahrzeuge:[f]});
    return {customer:c,vehicle:f,beforeCustomer,beforeVehicle,operations};
  }
  globalThis.ahRegistrationMatch=Object.freeze({fields,suggest,build,fuelSuggestion,fuels:Object.freeze(fuels)});
})();
