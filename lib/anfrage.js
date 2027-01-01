'use strict';
(()=>{
  const text={
    title:['Termin anfragen','Demander un rendez-vous','Richiedi un appuntamento'],
    intro:['Die Garage prüft deinen Wunsch und meldet sich bei dir. Erst nach ihrer Bestätigung ist der Termin reserviert.',
      'Le garage examine ta demande et te contacte. Le rendez-vous est réservé uniquement après sa confirmation.',
      'L’officina verifica la tua richiesta e ti contatta. L’appuntamento è riservato solo dopo la sua conferma.'],
    job:['Fahrzeug und Arbeit','Véhicule et travaux','Veicolo e intervento'],
    vehicle:['Marke und Modell','Marque et modèle','Marca e modello'],
    vehicleHint:['z. B. VW Golf','p. ex. VW Golf','p. es. VW Golf'],
    plate:['Kontrollschild (optional)','Plaque (facultatif)','Targa (facoltativa)'],
    work:['Was braucht dein Fahrzeug?','De quoi ton véhicule a-t-il besoin ?','Di cosa ha bisogno il veicolo?'],
    wheels:['Radwechsel','Changement de roues','Cambio ruote'],
    service:['Service','Entretien','Servizio'],
    inspection:['MFK','Expertise','Collaudo'],
    repair:['Reparatur','Réparation','Riparazione'],
    workHint:['Auswählen oder selbst beschreiben','Choisir ou décrire les travaux','Scegli o descrivi il lavoro'],
    when:['Wann passt es dir?','Quand es-tu disponible ?','Quando ti va bene?'],
    window:['Wunschtermin','Date et heure souhaitées','Data e ora desiderate'],
    windowHint:['z. B. Dienstagvormittag','p. ex. mardi matin','p. es. martedì mattina'],
    alternative:['Alternative (optional)','Autre créneau (facultatif)','Alternativa (facoltativa)'],
    altHint:['z. B. Freitag ab 14 Uhr','p. ex. vendredi dès 14 h','p. es. venerdì dalle 14'],
    loaner:['Ich brauche einen Ersatzwagen.','J’ai besoin d’un véhicule de remplacement.','Ho bisogno di un veicolo sostitutivo.'],
    contact:['Wie erreichen wir dich?','Comment te joindre ?','Come possiamo contattarti?'],
    name:['Vor- und Nachname','Prénom et nom','Nome e cognome'],
    channel:['Eine Telefonnummer oder eine E-Mail-Adresse genügt.','Un numéro de téléphone ou une adresse e-mail suffit.','Basta un numero di telefono o un indirizzo e-mail.'],
    phone:['Telefon','Téléphone','Telefono'],
    email:['E-Mail','E-mail','E-mail'],
    note:['Bemerkung (optional)','Remarque (facultatif)','Nota (facoltativa)'],
    noteHint:['Bitte keine vertraulichen Angaben','Évite les données confidentielles','Evita i dati riservati'],
    privacy:['Datenschutz und Aufbewahrung','Protection et conservation des données','Protezione e conservazione dei dati'],
    retention:['Die Garage nutzt deine Angaben für diese Anfrage. Du erteilst keine Werbeeinwilligung. Die Garage löscht die Anfrage innerhalb von 30 Tagen nach Buchung oder Abschluss, spätestens aber 90 Tage nach Eingang.',
      'Le garage utilise tes données pour traiter cette demande. Tu ne donnes pas ton accord pour recevoir de la publicité. Le garage supprime la demande dans les 30 jours suivant la réservation ou la clôture du dossier et au plus tard 90 jours après réception.',
      'L’officina usa i tuoi dati per questa richiesta. Non dai il consenso alla pubblicità. L’officina cancella la richiesta entro 30 giorni dalla prenotazione o dalla chiusura della pratica e comunque entro 90 giorni dalla ricezione.'],
    consent:['Ich stimme der Bearbeitung meiner Angaben durch die Garage zur Klärung dieser Terminanfrage zu.',
      'J’accepte que le garage traite mes données pour répondre à cette demande de rendez-vous.',
      'Acconsento al trattamento dei miei dati da parte dell’officina per rispondere a questa richiesta di appuntamento.'],
    send:['Terminanfrage senden','Envoyer la demande','Invia la richiesta'],
    sending:['Anfrage wird gesendet …','Envoi de la demande…','Invio della richiesta…'],
    required:['Bitte fülle dieses Feld aus.','Remplis ce champ.','Compila questo campo.'],
    needContact:['Bitte gib deine Telefonnummer oder E-Mail-Adresse an.','Indique ton numéro de téléphone ou ton adresse e-mail.','Inserisci il tuo numero di telefono o indirizzo e-mail.'],
    badPhone:['Bitte gib eine Telefonnummer mit 7 bis 15 Ziffern ein.','Indique un numéro de téléphone de 7 à 15 chiffres.','Inserisci un numero di telefono da 7 a 15 cifre.'],
    badEmail:['Bitte prüfe deine E-Mail-Adresse.','Vérifie ton adresse e-mail.','Controlla l’indirizzo e-mail.'],
    needConsent:['Bitte lies und bestätige die Einwilligung.','Lis et confirme ton consentement.','Leggi e conferma il consenso.'],
    loading:['Anfrage wird geladen …','Chargement de la demande…','Caricamento della richiesta…'],
    unavailable:['Anfrage nicht verfügbar','Demande indisponible','Richiesta non disponibile'],
    ask:['Bitte wende dich direkt an die Garage.','Contacte directement le garage.','Contatta direttamente l’officina.'],
    offline:['Die Seite konnte nicht geladen werden. Bitte versuche es erneut.','Impossible de charger la page. Réessaie.','Impossibile caricare la pagina. Riprova.'],
    retry:['Erneut versuchen','Réessayer','Riprova'],
    unknown:['Der Eingang ist unklar. Versuche es hier erneut oder frage direkt bei der Garage nach.',
      'La réception de la demande est incertaine. Réessaie ici ou contacte le garage.',
      'La ricezione della richiesta è incerta. Riprova qui o contatta l’officina.'],
    invalid:['Bitte prüfe deine Angaben und versuche es erneut.','Vérifie les données et réessaie.','Controlla i dati e riprova.'],
    changed:['Die Angaben der Garage haben sich geändert. Bitte prüfe sie und stimme erneut zu.',
      'Les informations du garage ont changé. Vérifie-les et donne à nouveau ton accord.',
      'Le informazioni dell’officina sono cambiate. Controllale e conferma nuovamente il consenso.'],
    rate:['Zu viele Anfragen. Bitte versuche es später erneut.','Trop de demandes. Réessaie plus tard.','Troppe richieste. Riprova più tardi.'],
    conflict:['Bitte kläre mit der Garage, ob deine Anfrage schon eingegangen ist.',
      'Demande au garage si ta demande est déjà arrivée.',
      'Verifica con l’officina se ha già ricevuto la richiesta.'],
    done:['Anfrage eingegangen','Demande reçue','Richiesta ricevuta'],
    next:['Die Garage meldet sich bei dir. Dein Termin ist noch nicht reserviert.',
      'Le garage te contactera. Ton rendez-vous n’est pas encore réservé.',
      'L’officina ti contatterà. L’appuntamento non è ancora riservato.']
  };
  const el=id=>document.getElementById('aq-'+id);
  const form=el('form'),fields=el('fields'),language=el('lang'),error=el('error');
  const field=key=>form.elements.namedItem(key);
  const names=['name','phone','email','vehicle','work','window','plate','alternative','note'];
  const choices=[...form.querySelectorAll('.aq-choices button')];
  const key=location.hash.slice(1);
  const languages=['de','fr','it'];
  const requested=new URLSearchParams(location.search).get('lang');
  let lang=[requested,...(navigator.languages||[navigator.language]).map(l=>l.slice(0,2))].find(l=>languages.includes(l))||'de';
  const t=id=>text[id][languages.indexOf(lang)];
  let mode='loading',info=null,issue='',request=null,sending=false,dirty=false;
  function languageUpdate(){
    language.value=lang;
    document.documentElement.lang=lang+'-CH';
    document.title=t('title')+' · Autohelfer';
    document.querySelectorAll('[data-text]').forEach(node=>node.textContent=t(node.dataset.text));
    document.querySelectorAll('[data-hint]').forEach(node=>node.placeholder=t(node.dataset.hint));
    paint();
  }
  function paint(){
    const open=mode==='open';
    form.hidden=!open;
    fields.disabled=!open||sending;
    el('send').disabled=fields.disabled;
    el('send').querySelector('span').textContent=t(sending?'sending':issue==='unknown'?'retry':'send');
    el('garage').hidden=!info;
    el('name').textContent=info?.name||'';
    el('contact').textContent=info?.contact||'';
    el('privacy').textContent=info?.privacy||'';
    // Ein individueller Text wird immer im Original angezeigt.
    el('consent').textContent=info?.consent===text.consent[0]?t('consent'):info?.consent||'';
    el('state').hidden=open;
    el('heading').textContent=t(mode==='done'?'done':mode==='loading'?'loading':'unavailable');
    el('info').textContent=open||mode==='loading'?'':t(mode==='done'?'next':mode==='unavailable'?'ask':mode);
    el('retry').hidden=!['rate','offline'].includes(mode);
    error.textContent=issue?t(issue):'';
    error.hidden=!issue;
    markChoices();
  }
  function markChoices(){
    const values=field('work').value.split(', ');
    for(const button of choices)button.setAttribute('aria-pressed',String(text[button.dataset.text].some(value=>values.includes(value))));
  }
  for(const button of choices)button.onclick=()=>{
    const work=field('work'),values=work.value?work.value.split(', '):[];
    const pos=values.findIndex(value=>text[button.dataset.text].includes(value));
    if(pos===-1)values.push(t(button.dataset.text));
    else values.splice(pos,1);
    const next=values.join(', ');
    if(next.length>work.maxLength)return warn('invalid',work);
    work.value=next;
    work.dispatchEvent(new Event('input',{bubbles:true}));
  };
  function warn(code,node){
    issue=code;
    paint();
    if(node){
      const group=node.closest('.aq-pair')||node.closest('label')||node;
      group.before(error);
      node.setAttribute('aria-invalid','true');
      node.setAttribute('aria-errormessage','aq-error');
      node.focus();
      node.scrollIntoView({block:'center'});
    }else error.focus();
  }
  // Gleiche Kontaktformate und Steuerzeichen wie in ah_inquiries.receive.
  const email=/^[a-z0-9_+-]+(\.[a-z0-9_+-]+)*@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;
  const invalidChars=/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]/;
  function validate(){
    const data=Object.fromEntries(names.map(name=>[name,field(name).value.trim()]));
    if(field('website').value)return warn('invalid');
    for(const input of form.elements){
      if(!names.includes(input.name))continue;
      const value=data[input.name];
      if(input.required&&!value)return warn('required',input);
      if(value.length>input.maxLength||invalidChars.test(input.name==='note'?value.replace(/\n/g,''):value)){
        return warn('invalid',input);
      }
    }
    if(!data.phone&&!data.email)return warn('needContact',field('phone'));
    if(data.phone&&(!/^\+?[0-9 ()./-]+$/.test(data.phone)||!/^\d{7,15}$/.test(data.phone.replace(/\D/g,''))))return warn('badPhone',field('phone'));
    if(data.email&&!email.test(data.email))return warn('badEmail',field('email'));
    if(!field('consent').checked)return warn('needConsent',field('consent'));
    return {...data,loaner:field('loaner').checked,consent:true,version:info.version};
  }
  form.oninput=()=>{
    dirty=true;
    if(issue){
      issue='';
      el('send').before(error);
      form.querySelectorAll('[aria-invalid]').forEach(node=>{
        node.removeAttribute('aria-invalid');
        node.removeAttribute('aria-errormessage');
      });
      paint();
    }
    markChoices();
  };
  language.onchange=()=>{lang=language.value;languageUpdate();};

  // Gleicher öffentlicher Projektzugang wie auf der persönlichen Terminseite.
  async function rpc(args){
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),20000);
    try{
      const response=await fetch('https://nkbwylhfmiasikczpmbm.supabase.co/rest/v1/rpc/ah_anfrage_public',{
        method:'POST',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
        headers:{apikey:'sb_publishable_j_Dl4Yf9ESnXWsiHCM8BDQ_6wycGx_8','Content-Type':'application/json'},
        body:JSON.stringify({p_key:key,...args}),signal:controller.signal
      });
      const result=await response.json();
      if(!response.ok)throw Error(/^AH_INQUIRY_(DISABLED|INVALID|VERSION|RATE|RETRY)$/.test(result?.message)?result.message:'offline');
      return result;
    }finally{clearTimeout(timer);}
  }
  const allowed=()=>window.self===window.top&&/^[a-f0-9]{64}$/.test(key)&&location.hash==='#'+key;
  async function load(){
    if(!allowed()){mode='unavailable';paint();return;}
    mode='loading';issue='';paint();
    try{
      const data=await rpc({});
      if(!allowed())return;
      if(!Number.isSafeInteger(data?.version)||data.version<1||
          !['name','contact','privacy','consent'].every(k=>typeof data[k]==='string'&&data[k].trim())){
        mode='unavailable';
      }else{
        if(info){
          field('consent').checked=false;
          form.querySelector('details').open=true;
          issue='changed';
        }
        info=data;mode='open';
      }
    }catch(e){
      mode=e.message==='AH_INQUIRY_RATE'?'rate':/^AH_INQUIRY_/.test(e.message)?'unavailable':'offline';
    }
    paint();
    if(issue)error.focus();
  }
  form.onsubmit=async event=>{
    event.preventDefault();
    if(!allowed()||mode!=='open'||sending)return;
    const data=validate();
    if(!data)return;
    sending=true;issue='';paint();
    try{
      // Auch nach einer verlorenen Antwort gehört jeder Wiederholungsversuch
      // dieses Formulars zur selben Anfrage. Keine Kundendaten im Web Storage.
      request??=crypto.randomUUID();
      const result=await rpc({p_request:request,p_data:data});
      if(!allowed())return;
      if(result?.ok!==true)throw Error('unknown');
      dirty=false;form.reset();mode='done';
    }catch(e){
      if(e.message==='AH_INQUIRY_VERSION')return await load();
      if(e.message==='AH_INQUIRY_DISABLED')mode='unavailable';
      else if(e.message==='AH_INQUIRY_RETRY')mode='conflict';
      else issue=e.message==='AH_INQUIRY_RATE'?'rate':e.message==='AH_INQUIRY_INVALID'?'invalid':'unknown';
    }finally{
      sending=false;paint();
      if(mode!=='open')el('state').focus();
      else if(issue)error.focus();
    }
  };
  el('retry').onclick=load;
  window.addEventListener('beforeunload',event=>{
    if(dirty){event.preventDefault();event.returnValue=true;}
  });
  window.addEventListener('hashchange',()=>{
    dirty=false;form.reset();info=null;mode='unavailable';paint();location.reload();
  });
  form.reset();
  languageUpdate();
  void load();
})();
