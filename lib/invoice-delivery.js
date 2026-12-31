// Versandvorbereitung ohne Maildienst. Keine Speicherung von Rechnungen oder Kontaktdaten im Browser.
'use strict';
globalThis.ahInvoiceDelivery=(()=>{
  function plan(r,info){
    // Ältere Belege können CHF-Werte als Dezimaltext enthalten.
    const amount=v=>typeof v==='string'&&/^-?\d{1,9}(?:\.\d{1,2})?$/.test(v)?Number(v):v;
    const total=amount(r.total),paid=amount(r.bezahlt??0),due=info.offenMitGebuehr,fee=info.gebuehr??0,reduction=amount(r.minderung??0);
    const valid=v=>Number.isFinite(v)&&Math.abs(v)<1e9&&Math.round(v*100)/100===v;
    const cents=v=>Math.round(v*100);
    const history=r.zahlungen??[];
    if(![paid,due,fee,reduction].every(valid)||fee<0||reduction<0||!Array.isArray(history)||
        history.length&&(!history.every(p=>valid(amount(p?.betrag)))||history.reduce((sum,p)=>sum+cents(amount(p.betrag)),0)!==cents(paid))||
        total!=null&&(!valid(total)||total<=0||cents(total)+cents(fee)-cents(paid)-cents(reduction)!==cents(due))||
        r.status==='bezahlt'&&(!paid||reduction||r.waived||info.guthaben||r.total==null)){
      throw Error('Zahlungsstand unklar. Bitte zuerst Zahlungen und Korrekturen prüfen.');
    }
    if(!Number.isSafeInteger(r._rev)||r._rev<=0||r.geloescht||r.held||
        !['ausstehend','mahnung','bezahlt'].includes(r.status)||
        paid<0||due<0||
        (r.status==='bezahlt'?due!==0:!info.offen||!due)){
      throw Error('Beleg oder Saldo unklar. Bitte die Rechnung zuerst abgleichen.');
    }
    if(r.status==='bezahlt')return {due,kind:'paid',note:'Bereits bezahlt. Nur Bestätigung ohne Zahlungsaufforderung.'};
    if(paid>0||reduction||history.length||r.status==='mahnung'||info.stufe>0||fee>0||r.bezahltAm||r.mahnung_log?.length||r.mahnungen?.length){
      return {due,kind:'balance',note:'Nur den offenen Betrag mitteilen. Das Original mit dem vollen QR-Betrag bleibt im Archiv.'};
    }
    if(!r.snapshot?.firma||!r.snapshot?.kunde||!r.qrr||!Number.isFinite(r.total)){
      return {due,kind:'legacy',note:'Beleg ohne vollständige Originaldaten. Nur Text übergeben und Beleg separat prüfen.'};
    }
    return {due,kind:'pdf',note:''};
  }
  // Neutraler Text bleibt beim Wechsel zwischen Datei, Mail-App und WhatsApp korrekt.
  function message(kind,ref,amount,language,du){
    if(language==='fr'){
      if(kind==='paid')return 'Facture '+ref+' réglée. Aucun paiement supplémentaire requis.';
      if(kind==='balance')return 'Le solde de la facture '+ref+' est de '+amount+'.';
      return 'Facture '+ref+' de '+amount+'. Merci de '+(du?'ta':'votre')+' confiance.';
    }
    if(language==='it'){
      if(kind==='paid')return 'Fattura '+ref+' saldata. Nessun ulteriore pagamento richiesto.';
      if(kind==='balance')return 'Il saldo della fattura '+ref+' è di '+amount+'.';
      return 'Fattura '+ref+' di '+amount+'. Grazie per la fiducia.';
    }
    if(kind==='paid')return 'Rechnung '+ref+' ist bezahlt. Vielen Dank für die Zahlung.';
    if(kind==='balance')return 'Für die Rechnung '+ref+' sind noch '+amount+' offen.';
    return 'Rechnung '+ref+' über '+amount+'. Vielen Dank für '+(du?'deinen':'Ihren')+' Auftrag.';
  }

  const utf8=new TextEncoder();
  function base64(bytes){
    let binary='';
    for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
    return btoa(binary);
  }
  const lines=bytes=>base64(bytes).match(/.{1,76}/g).join('\r\n');
  // RFC 2047. Keine UTF-8-Zeichen trennen, jede Kopfzeile bleibt unter 78 Zeichen.
  function subjectHeader(text){
    const words=[];let chunk='';
    for(const c of text){
      if(utf8.encode(chunk+c).length>42){words.push(chunk);chunk='';}
      chunk+=c;
    }
    words.push(chunk);
    return words.map(s=>'=?UTF-8?B?'+base64(utf8.encode(s))+'?=').join('\r\n ');
  }
  function fileName(ref){
    return 'Rechnung-'+String(ref).replace(/[^a-zA-Z0-9_-]/g,'-').slice(0,48);
  }
  function draft({dest,subject,text},ref,pdf){
    if(typeof dest!=='string'||dest.length>254||!/^[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(dest)||
      typeof subject!=='string'||!subject.trim()||subject.length>130||/[\x00-\x1f\x7f]/.test(subject)||
      typeof text!=='string'||!text.trim()||text.length>1500||!(pdf instanceof Uint8Array)||
      String.fromCharCode(...pdf.slice(0,5))!=='%PDF-')throw Error('Adresse, Betreff, Text und PDF prüfen.');
    // Die Trennlinie kann in den beiden Base64-kodierten Teilen nicht vorkommen.
    const boundary='=_Autohelfer_Rechnung',name=fileName(ref)+'.pdf';
    const mime=[
      'X-Unsent: 1','To: '+dest,'Subject: '+subjectHeader(subject),'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="'+boundary+'"','',
      '--'+boundary,'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',
      lines(utf8.encode(text.replace(/\r\n?|\n/g,'\r\n'))),
      '--'+boundary,'Content-Type: application/pdf; name="'+name+'"',
      'Content-Disposition: attachment; filename="'+name+'"','Content-Transfer-Encoding: base64','',
      lines(pdf),'--'+boundary+'--',''
    ].join('\r\n');
    return new Blob([mime],{type:'message/rfc822'});
  }
  function download(envelope,ref,pdf){
    const content=envelope?draft(envelope,ref,pdf):new Blob([pdf],{type:'application/pdf'});
    const link=document.createElement('a');
    link.href=URL.createObjectURL(content);
    link.download=fileName(ref)+(envelope?'.eml':'.pdf');
    document.body.append(link);
    try{link.click();}
    finally{link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),30000);}
  }
  return {plan,message,download,draft};
})();
