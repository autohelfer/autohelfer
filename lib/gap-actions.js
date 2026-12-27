// Werkstatt füllen · Vorschau und ausdrückliche Übergaben über die bestehenden Kontakt- und Terminabläufe.
(() => {
  'use strict';
  const clean=x=>typeof x==='string'?x.replace(/\s+/g,' ').trim():'';
  const fail=(msg='Kunde, Kontakt oder Termin hat sich geändert. Bitte Vorschläge neu laden.')=>{throw Error(msg);};
  const session=()=>ahSettings.manager()&&CURRENT_PROFILE?.aktiv===true&&!_mechMode&&ahSales.allowed()&&
    AH_SYNC.phase==='ready'&&!AH_SYNC.error&&!AH_SYNC.storageError&&!AH_SYNC.conflict&&!AH_SYNC.outbox.length&&
    JSON.stringify([AH_SYNC.epoch,AH_SYNC.actor,AH_SYNC.garage,ahStorage.live]);
  const dial=value=>String(value||'').replace(/[\s().-]/g,'').replace(/^00/,'+');
  const dest=value=>ahSales.contact({mobile:value}).wa;
  function source(c,slot){
    if(!session()||!c||!slot||!['service','mfk','quote','tire'].includes(c.kind)||
       !Number.isInteger(c.minutes)||c.minutes<1||slot.minutes<c.minutes||
       !maDatumGueltig(slot.day)||!rlArrival(slot.start)||!clean(slot.staff)||
       !stTireOwner(db.fahrzeuge,db.kunden,c.customerId,c.vehicleId))fail();
    const k=db.kunden.find(k=>k.id===c.customerId&&!k.geloescht&&k.status!=='inaktiv');
    const f=db.fahrzeuge.find(f=>f.id===c.vehicleId&&!f.geloescht&&f.status!=='inaktiv');
    const a=c.order;
    if(c.kind==='quote'&&!a||a&&(!db.auftraege.includes(a)||a.kundeId!==k.id||a.fahrzeugId!==f.id||
       !['offerte','offen'].includes(a.status)||a.geloescht||a.abgeholtAm||a.auftragstyp==='intern'||a.typ==='intern'))fail();
    return {k,f,a,p:c.profile||{}};
  }
  // Keine Notizen, Kennzeichen, Preise, Namen von Mitarbeitenden oder interne Begründungen im Entwurf.
  function wording(c,slot,{k,f,p,a},lang){
    const name=clean(k.vorname),last=clean(k.nachname),du=!!(p.tone==='du'&&name&&!k.firma);
    const garage=clean(FIRMA.name||CURRENT_GARAGE?.name);
    if(c.kind==='quote'&&!c.accepted){
      return ahQuoteCore.message({customer:k,vehicle:f,profile:p,job:a,garage,slot:{...slot,need:c.minutes},
        stage:c.second?'second':'first'});
    }
    const title=lang==='de'&&['Herr','Frau'].includes(k.anrede)&&last?k.anrede:'';
    const who=k.firma?'':du?name:[title||name,last].filter(Boolean).join(' ');
    const car=[clean(f.marke),clean(f.modell)].filter(Boolean).join(' ');
    const date=new Intl.DateTimeFormat(lang+'-CH',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(slot.day));
    let hi,work,invite,bye,stop;
    if(lang==='fr'){
      hi=du?'Salut':'Bonjour';
      work={service:'entretien',mfk:'préparation à l’expertise',tire:'remplacement des pneus',quote:'travaux convenus'}[c.kind];
      invite='Nous avons un créneau le '+date+' à '+slot.start.replace(':',' h ')+'. Est-ce que cela '+(du?'te':'vous')+' conviendrait ?';
      bye='Meilleures salutations';
      stop='Pour ne plus recevoir d’offres, répondre STOP.';
    }else if(lang==='it'){
      hi=du?'Ciao':'Buongiorno';
      work={service:'tagliando',mfk:'preparazione al collaudo',tire:'sostituzione degli pneumatici',quote:'lavori concordati'}[c.kind];
      invite='Avremmo un posto libero '+date+' alle '+slot.start+'. '+(du?'Ti':'Le')+' andrebbe bene?';
      bye='Cordiali saluti';
      stop='Per non ricevere altre offerte basta rispondere STOP.';
    }else{
      hi=du?'Hallo':'Guten Tag';
      work={service:'der Service',mfk:'die MFK-Vorbereitung',tire:'der Reifenersatz',quote:'der vereinbarte Werkstattbesuch'}[c.kind];
      work='Bei '+(du?'Deinem ':'Ihrem ')+(car||'Fahrzeug')+' steht '+work+' an.';
      invite='Am '+date+' hätten wir um '+slot.start.replace(':','.')+' Uhr einen Termin frei. Würde '+(du?'Dir':'Ihnen')+' das passen?';
      bye='Freundliche Grüsse';
      stop='Keine weiteren Angebote? Antwort mit STOP genügt.';
    }
    if(lang!=='de')work=[car,work.charAt(0).toUpperCase()+work.slice(1)].filter(Boolean).join(' · ');
    return [[hi,who].filter(Boolean).join(' '),work,invite,[bye,garage].filter(Boolean).join('\n'),
      c.kind==='tire'?stop:''].filter(Boolean).join('\n\n');
  }
  function preview(c,slot){
    const s=source(c,slot),{k,f,p}=s;
    const lang=['it','fr'].includes(p.messageLang)?p.messageLang:'de';
    const text=wording(c,slot,s,lang);
    const number=dial(k.mobile||k.telefon);
    const wa=ahSales.contact(k).wa;
    const held=p.recallAfter>garageClock(new Date(ahSyncNow())).day;
    const stopped=p.wa?.state==='stop'||Object.values(c.profiles||{}).some(r=>r.data?.wa?.state==='stop'&&dest(r.data.wa.dest)===wa&&wa)||
      c.contacts?.consents?.some(v=>v.channel==='wa'&&v.state==='stop'&&(String(v.customer)===String(k.id)||wa&&dest(v.dest)===wa));
    const other=db.kunden.some(x=>x.id!==k.id&&!x.geloescht&&x.status!=='inaktiv'&&
      [x.mobile,x.telefon].some(t=>number&&dial(t)===number||wa&&dest(t)===wa));
    const phone=c.phone&&!held&&!stopped&&!other&&/^\+?[1-9]\d{6,14}$|^0\d{6,14}$/.test(number)?number:'';
    let blocked=held?'Wiederkontakt zurückgestellt.':stopped?'Kontaktsperre beachten.':other?'Telefonnummer nicht eindeutig.':
      !wa?'Keine gültige Mobilnummer.':!c.wa||c.accepted?'WhatsApp-Freigabe und Kontaktanlass prüfen.':'';
    if(!blocked&&['service','mfk'].includes(c.kind)){
      const match=c.contacts?.proposals?.find(q=>q.id===c.proposalId&&q.current!==false&&q.purpose==='appointment_invite'&&
        q.topic===c.kind&&q.dueId===c.dueId&&q.due===c.due&&q.channel==='wa'&&
        String(q.customer)===String(k.id)&&String(q.vehicle)===String(f.id));
      if(!match||match.status!=='proposal')blocked='Bestehenden Entwurf oder Kontaktanlass unter Kontaktprüfung prüfen.';
    }
    if(!blocked&&c.kind==='tire'&&(!Number.isSafeInteger(c.setId)||c.setId<1||p.wa?.state!=='ok'||p.wa.dest!==wa))
      blocked='Reifenbefund und WhatsApp-Freigabe prüfen.';
    return {text,lang,phone,wa:blocked?'':wa,blocked};
  }
  const tickets=new WeakMap();
  async function whatsapp(c,slot,review={}){
    const scope=session(),before=preview(c,slot),text=review.text?.trim();
    if(c.review||!review.reviewed||!text||text.length>1800||!before.wa||before.wa!==review.expectedDest||
       typeof review.refresh!=='function'||!review.valid?.())fail('Empfänger, Kontaktwunsch und Text zuerst prüfen.');
    const check=()=>{if(!review.valid()||!scope||scope!==session())fail();};
    let popup;
    try{
      popup=window.open('about:blank','_blank');
      if(!popup)fail('Bitte Pop-ups für WhatsApp erlauben.');
      popup.opener=null;
      const fresh=await review.refresh();
      check();
      if(!fresh||popup.closed)fail();
      const next=fresh===true?c:fresh;
      const after=preview(next,slot);
      if(next.key!==c.key||next.customerId!==c.customerId||next.vehicleId!==c.vehicleId||
         next.kind!==c.kind||next.dueId!==c.dueId||next.due!==c.due||next.setId!==c.setId||
         next.order?.id!==c.order?.id||after.text!==before.text||after.wa!==before.wa||
         !ahGapSlots.fits(slot,next))fail();
      const {k,f,a}=source(next,slot);
      const channel='wa',language=after.lang;
      const input={customer:k.id,vehicle:f.id,channel,language,text,profileKey:'a:'+k.id};
      const proof={reviewed:true,expectedDest:after.wa};
      if(c.kind==='quote'){
        Object.assign(input,{purpose:'job_message',topic:'quote_followup',job:a.id,
          subject:{de:'Rückfrage zur Offerte',it:'Preventivo',fr:'Votre devis'}[language]});
      }else if(c.kind==='tire'){
        const set=loadReifenlager().find(r=>r.id===next.setId&&!r.geloescht&&r.kundeId===k.id&&r.fahrzeugId===f.id);
        if(!set)fail();
        proof.expectedSet=set;
        Object.assign(input,{purpose:'marketing',topic:'tire_damage',setId:set.id,subject:'Reifenofferte'});
      }else{
        Object.assign(input,{purpose:'appointment_invite',topic:c.kind,dueId:c.dueId,due:c.due,
          subject:c.kind==='service'?'Service':'MFK'});
      }
      const ticket=await ahContact.handoff(input,proof);
      check();
      if(popup.closed||!ticket?.id||ticket.channel!==channel||ticket.dest!==after.wa||ticket.text!==text||
         !ahGapSlots.fits(slot,next)||ahSales.contact(source(next,slot).k).wa!==after.wa)fail();
      popup.location.replace('https://wa.me/'+after.wa+'?text='+encodeURIComponent(text));
      popup=null;tickets.set(ticket,scope);
      return ticket;
    }catch(e){
      popup?.close();
      if(/^AH_|^TypeError|^Failed to fetch/i.test(e?.message||''))
        fail('Übergabe nicht bestätigt. Verbindung und Kontaktverlauf prüfen.');
      throw e;
    }
  }
  async function confirm(ticket){
    const scope=tickets.get(ticket);
    if(!scope||scope!==session())fail();
    const result=await ahContact.confirm(ticket);
    tickets.delete(ticket);
    return result;
  }
  function call(c,slot,expectedPhone){
    const {phone}=preview(c,slot);
    if(c.review||!phone||phone!==expectedPhone||!ahGapSlots.fits(slot,c))fail();
    if(!window.confirm('Telefonfreigabe für '+phone+' geprüft und Nummer öffnen?'))return false;
    if(preview(c,slot).phone!==phone||!ahGapSlots.fits(slot,c))fail();
    window.location.href='tel:'+phone;
    return true;
  }
  function book(c,slot,close){
    const {k,f,a}=source(c,slot);
    if(c.review||!ahGapSlots.fits(slot,c))fail();
    if(el('modal-auftrag').classList.contains('open')||el('schnelltermin-overlay').classList.contains('open'))
      fail('Bitte zuerst den offenen Termin oder Auftrag abschliessen.');
    if(close?.()===false)return false;
    if(a){
      ahSheet.close();
      openModal('auftrag',a.id);
      if(!el('modal-auftrag').classList.contains('open')||_editAuftragId!==a.id)fail();
      if(c.accepted&&a.status==='offerte')setVal('a-status','offen');
      setVal('a-datum',slot.day);
      el('a-datum-display').textContent=formatDateDE(slot.day);
      aeChangeDay(a.datum,slot.day);
      setVal('a-abholdatum',slot.day);
      // Alte Uhrzeiten gehören zur bisherigen Planung und würden den Vorschlag verfälschen.
      setVal('a-abholung','');
      for(const [id,value] of [['a-ankunft',slot.start],['a-geplant',String(c.minutes/60)]]){
        const field=el(id);
        const option=Array.from(field.options).find(o=>o.value===value||id==='a-geplant'&&Number(o.value)===Number(value));
        if(!option){
          const extra=new Option(id==='a-geplant'?c.minutes+' Min.':value,value);
          extra.dataset.aeExtra='';field.add(extra);
        }
        field.value=option?.value||value;
      }
      aeWorkers(slot.staff);acPlan.render();aeShowPane('plan');
      showToast(a.status==='offerte'&&!c.accepted?'Offerte geöffnet. Vor der Umwandlung die Zusage prüfen.':
        'Vorschlag prüfen. Der Termin ist noch nicht gespeichert.','info');
    }else{
      const work=c.kind==='tire'?({front:'2 Reifen vorne wechseln',rear:'2 Reifen hinten wechseln',all:'4 Reifen wechseln'}[c.axis]||'Reifenwechsel'):c.title;
      stOpen(slot.day,true);
      Object.assign(_st,{ankunft:slot.start,mechanikerName:slot.staff,beschreibung:work,
        dauer:(c.minutes/60).toFixed(2),durationEdited:true,slot:{day:slot.day,time:slot.start,name:slot.staff}});
      stChooseCustomer(k,f);
    }
    return true;
  }
  globalThis.ahGapActions={preview,whatsapp,confirm,call,book};
})();
