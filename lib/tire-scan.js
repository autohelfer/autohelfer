// Autohelfer · lokaler Reifenassistent. Entwurf bis zur vorhandenen Auftragsbestätigung.
(() => {
  'use strict';
  const path=new URL('tire-worker.js',document.currentScript.src).href;
  let worker=null,pending=null;
  const stop=()=>{
    if(worker)worker.terminate();worker=null;
    if(pending){const reject=pending;pending=null;reject(Error('cancelled'));}
  };
  function read(canvas,mode){
    if(pending)throw Error('busy');
    const {width,height}=canvas;
    const buffer=canvas.getContext('2d').getImageData(0,0,width,height).data.buffer;
    worker??=new Worker(path);
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>{fail();},75000);
      const fail=()=>{clearTimeout(timeout);pending=null;stop();reject(Error('vision'));};
      pending=e=>{clearTimeout(timeout);reject(e);};
      worker.onerror=fail;
      worker.onmessage=({data})=>{
        if(!Array.isArray(data?.lines))return fail();
        clearTimeout(timeout);pending=null;resolve(data.lines);
      };
      try{worker.postMessage({width,height,buffer,mode},[buffer]);}catch{fail();}
    });
  }
  globalThis.ahTireVision={read};
  const fields=['brand','model','size','index'];
  const positions=['Vorne links','Vorne rechts','Hinten links','Hinten rechts'];
  const codes=['VL','VR','HL','HR'];
  const known=(r,s)=>{
    const get=key=>{
      const sync=key==='hersteller'||key==='modell'?r?.herstellerSyncHinten:r?.groesseSyncHinten;
      return String(r?.[key+s]||((s&&sync===true&&r[key])||'')).trim();
    };
    const xl=r?.['xl'+s]??(s&&r?.groesseSyncHinten===true&&r?.xl);
    const size=get('breite')&&get('quer')&&get('rad')?get('breite')+'/'+get('quer')+' R'+get('rad').replace(/^R/i,''):'';
    return {brand:get('hersteller'),model:get('modell'),size,
      index:get('lastindex')&&get('speedindex')?get('lastindex')+get('speedindex')+(xl?' XL':''):''};
  };
  const text=t=>[t.brand,t.model,t.size,t.index].filter(Boolean).join(' ');
  const same=(a,b)=>fields.every(k=>a[k].toUpperCase()===b[k].toUpperCase());
  const brief=scan=>[same(scan.front,scan.rear)?text(scan.front):'Vorne '+text(scan.front)+' · hinten '+text(scan.rear),
    scan.dots.some(Boolean)?'DOT '+scan.dots.map((v,i)=>codes[i]+' '+(v||'–')).join(' · '):''].filter(Boolean).join('\n');
  const key=()=>JSON.stringify([AH_SYNC.epoch,AH_SYNC.garage,AH_SYNC.actor,CURRENT_PROFILE?.rolle,ahStorage.live]);
  let active=null;
  function reset(){active?.end();stop();}
  function open({parent,job,record,scan,profiles,need,valid,apply,context}){
    if(active||!parent.open||!valid()||AH_SYNC.phase!=='ready')return;
    const scope=key(),panel=document.createElement('dialog');
    panel.id='ts-dialog';panel.setAttribute('aria-labelledby','ts-title');
    const $=name=>panel.querySelector('#ts-'+name);
    const show=(id,visible)=>$(id).hidden=!visible;
    const saved=[known(record,''),known(record,'H')];
    const tires=scan?[{...scan.front},{...scan.rear}]:saved.map(t=>({...t}));
    const dots=scan?[...scan.dots]:codes.map(c=>String(record?.['dot'+c]||''));
    const car=db.fahrzeuge.find(v=>v.id===job.fahrzeugId);
    let side=0,target=-1,stage='',retake=false,stream=null,sequence=0,dirty=false;
    let dotReview=false,fromCamera=false,source=null,turn=0,working=false;
    const current=()=>active?.panel===panel&&panel.open&&parent.open&&scope===key()&&valid();
    const message=value=>{$('message').textContent=value;show('message',!!value);};
    const warning=value=>{$('error').textContent=value;show('error',!!value);};
    function clearCamera(){
      if(stream)for(const track of stream.getTracks())track.stop();
      stream=null;$('video').srcObject=null;show('view',false);show('take',false);
    }
    function clearPhoto(){
      source=null;turn=0;
      $('photo').width=$('photo').height=1;
      $('input').value='';show('photo-box',false);
    }
    function end(){
      if(active?.panel!==panel)return;
      sequence++;stop();clearCamera();clearPhoto();
      clearInterval(timer);document.removeEventListener('visibilitychange',visibility);
      active=null;panel.close();panel.remove();
    }
    function visibility(){
      if(document.hidden&&stream){sequence++;pending(false);clearCamera();message('Kamera pausiert. Zum Fortfahren erneut öffnen.');}
    }
    function close(){if(!dirty||confirm('Ungespeicherte Eingaben des Scanners verwerfen?'))end();}
    panel.innerHTML='<header><div><span id="ts-car"></span><h2 id="ts-title">Reifen scannen</h2></div>'+
      '<button id="ts-close" type="button">Schliessen</button></header>'+
      '<div id="ts-body"><p id="ts-context"></p>'+
      '<div id="ts-saved" hidden><b>Bekannter Radsatz</b><div id="ts-details"></div>'+
        '<button type="button" id="ts-keep">Satz stimmt · Messwerte erfassen</button></div>'+
      '<div id="ts-capture">'+
        '<div id="ts-view" hidden><video muted autoplay playsinline id="ts-video"></video><div class="ts-frame"></div></div>'+
        '<div id="ts-photo-box" hidden><canvas id="ts-photo" aria-label="Foto zur Prüfung"></canvas>'+
        '<div class="ts-pair"><button id="ts-rotate" type="button">Drehen</button><button id="ts-analyse" type="button" class="ts-main">Auslesen</button></div></div>'+
        '<p id="ts-guide"></p><button type="button" id="ts-take" class="ts-main" hidden>Aufnehmen und auslesen</button>'+
        '<div class="ts-pair"><button type="button" id="ts-camera" class="ts-main">Kamera öffnen</button>'+
        '<button type="button" id="ts-file">Foto wählen</button></div>'+
        '<input type="file" id="ts-input" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" hidden>'+
        '<div class="ts-hint">Das Bild bleibt auf diesem Gerät. Beim ersten Scan werden rund 21 MB für die Erkennung geladen.</div>'+
        '<button id="ts-manual" type="button">Manuell erfassen</button></div>'+
      '<div id="ts-review" hidden><canvas id="ts-compare" hidden aria-label="Reifenfoto zum Vergleichen"></canvas><div class="ts-pair">'+
        '<label>Dimension<input id="ts-size" maxlength="18" placeholder="225/45 R18" autocapitalize="characters"></label>'+
        '<label>Index und XL<input id="ts-index" maxlength="14" placeholder="95Y XL" autocapitalize="characters"></label></div>'+
        '<div class="ts-pair"><label>Marke<input id="ts-brand" maxlength="48" placeholder="Marke prüfen"></label>'+
        '<label>Modell<input id="ts-model" maxlength="64" placeholder="Optional"></label></div>'+
        '<div class="ts-pair"><label>DOT <span id="ts-position"></span><input id="ts-date" maxlength="4" inputmode="numeric" placeholder="WWJJ"></label>'+
        '<button type="button" id="ts-rescan">DOT nachscannen</button></div>'+
        '<button type="button" id="ts-more">Weitere Beschriftung scannen</button>'+
        '<div class="ts-hint">Marke, Modell, Dimension und Index auf den übrigen Rädern vergleichen. DOT und Profil bleiben pro Rad getrennt.</div>'+
        '<button type="button" id="ts-same" class="ts-main">Alle vier geprüft · gleich</button>'+
        '<button type="button" id="ts-front">Nur vorne · hinten scannen</button></div>'+
      '<div id="ts-values" hidden><div id="ts-result"></div>'+
        '<div id="ts-grid"><div class="ts-grid ts-hint"><span>Rad</span><span>Profil mm</span><span>DOT</span><span></span></div>'+
        positions.map((p,i)=>'<div class="ts-grid"><span>'+p+'</span><input id="ts-mm-'+i+'" aria-label="'+p+' Profil in mm" inputmode="decimal" placeholder="–" maxlength="5">'+
        '<input id="ts-dot-'+i+'" inputmode="numeric" aria-label="'+p+' DOT Woche und Jahr" placeholder="WWJJ" maxlength="4">'+
        '<button type="button" data-dot="'+i+'" aria-label="DOT '+p+' scannen">Scan</button></div>').join('')+
        '</div><label>Ersatzbedarf laut Mechaniker<select id="ts-need"><option value="">Noch nicht beurteilt</option>'+
        '<option value="no">Kein Ersatz nötig</option><option value="front">2 Reifen vorne</option><option value="rear">2 Reifen hinten</option><option value="all">Alle 4 Reifen</option></select></label>'+
        '<div class="ts-hint">Profiltiefe mit dem Messgerät prüfen. Offene Messwerte im Auftrag ergänzen. Keine automatische Bestellung.</div>'+
        '<button type="button" class="ts-main" id="ts-apply">Befund übernehmen</button></div>'+
      '<div id="ts-message" role="status" hidden></div><div id="ts-error" role="alert" hidden></div>'+
      '<button type="button" id="ts-back" hidden>Zurück</button></div>';
    document.body.append(panel);
    active={panel,end};
    const timer=setInterval(()=>{if(!current())end();},300);
    panel.oncancel=e=>{e.preventDefault();close();};
    panel.onclose=end;panel.onclick=e=>{if(e.target===panel)close();};
    panel.oninput=e=>{if(e.target!==$('input'))dirty=true;};
    $('close').onclick=close;
    $('car').textContent=[car?.marke,car?.modell,car?.kennzeichen].filter(Boolean).join(' · ')||'Auftrag '+auftragNr(job);
    $('need').value=need||'';
    for(let i=0;i<4;i++)$('mm-'+i).value=profiles[i]||'';
    document.addEventListener('visibilitychange',visibility);
    function pending(b){
      working=b;
      for(const id of ['camera','file','take','rotate','analyse','manual'])$(id).disabled=b;
    }
    function step(next){
      const preview=$('compare'),photo=$('photo');
      if(next==='review'&&source&&target<0){
        preview.width=photo.width;preview.height=photo.height;
        preview.getContext('2d').drawImage(photo,0,0);show('compare',true);
      }else{
        preview.width=preview.height=1;show('compare',false);
      }
      sequence++;pending(false);clearCamera();clearPhoto();message('');warning('');
      stage=next;
      show('capture',stage==='capture');show('review',stage==='review');show('values',stage==='values');
      show('saved',stage==='capture'&&target<0&&!side&&!retake&&tires.every(t=>t.brand&&t.size));
      show('back',stage!=='capture'||retake||!!side||target>=0);
      $('title').textContent=next==='values'?'Reifenbefund':target>=0?'DOT · '+positions[target]:positions[side*2]+' · '+(next==='review'?'Prüfen':'Scannen');
      $('context').textContent=context;
      if(stage==='capture'){
        $('details').textContent=brief({front:tires[0],rear:tires[1],dots});
        $('guide').textContent=target>=0?'Die vier Ziffern am Ende der DOT-Kennung gerade und bildfüllend aufnehmen.':'Reifenflanke nah und möglichst waagrecht ausrichten. Fehlende Angaben kannst Du separat scannen.';
        $('manual').textContent=target>=0?'DOT manuell eintragen':'Manuell erfassen';
      }else if(stage==='review'){
        for(const k of fields)$(k).value=tires[side][k];
        $('position').textContent=positions[side*2].toLowerCase();
        $('date').value=dots[2*side];
        $('same').textContent=side?'Hinten links und rechts geprüft · gleich':'Alle vier geprüft · gleich';
        show('front',side===0);
      }else{
        $('result').textContent=brief({front:tires[0],rear:tires[1],dots:[]});
        dots.forEach((v,i)=>$('dot-'+i).value=v);
      }
      panel.scrollTop=0;
    }
    function values(){
      target=-1;retake=false;step('values');
    }
    function remember(){
      for(const k of fields)tires[side][k]=$(k).value.trim();
      dots[2*side]=$('date').value.trim();
    }
    function rememberDots(){for(let i=0;i<4;i++)dots[i]=$('dot-'+i).value.trim();}
    function validTire(t){
      const size=t.size.toUpperCase().replace(/\s/g,'').match(/^([1-4]\d\d)\/([1-9]\d)Z?R?([12]\dC?)$/);
      t.index=t.index.toUpperCase().replace(/\s+/g,'').replace(/XL$/,' XL');
      if(!size)return 'Bitte Dimension prüfen, z. B. 225/45 R18.';
      t.size=size[1]+'/'+size[2]+' R'+size[3];
      if(!t.brand||t.brand.length>48||t.model.length>64||/[<>&"\u0000-\u001f]/.test(t.brand+t.model))return 'Marke und Modell prüfen.';
      if(t.index&&!/^[1-9]\d{1,2}(\/[1-9]\d{1,2})?[LMNPQRSTUHVWY]( XL)?$/.test(t.index))return 'Index prüfen, z. B. 95Y XL, oder offen lassen.';
      return '';
    }
    function checkSide(){
      remember();const err=validTire(tires[side]);warning(err);return !err;
    }
    function compare(){
      return saved.some((old,i)=>fields.some(k=>old[k]&&tires[i][k]&&old[k].toUpperCase()!==tires[i][k].toUpperCase()));
    }
    $('keep').onclick=()=>{side=same(tires[0],tires[1])?0:1;values();};
    function afterDot(){
      const i=target;
      if(dotReview){dotReview=false;target=-1;step('review');$('date').focus();}
      else{values();$('dot-'+i).focus();}
    }
    $('rescan').onclick=()=>{remember();dotReview=true;target=2*side;step('capture');};
    $('manual').onclick=()=>{if(target>=0)afterDot();else step('review');};
    $('more').onclick=()=>{remember();retake=true;step('capture');};
    $('front').onclick=()=>{if(checkSide()){side=1;retake=false;step('capture');}};
    $('same').onclick=()=>{
      if(!checkSide())return;
      if(!side)tires[1]={...tires[0]};
      if(compare()){warning('Abweichung zum gespeicherten Radsatz. Zuordnung prüfen oder einen neuen Satz wählen.');return;}
      values();
    };
    panel.querySelectorAll('[data-dot]').forEach(b=>b.onclick=()=>{
      rememberDots();target=Number(b.dataset.dot);step('capture');
    });
    $('back').onclick=()=>{
      if(working)stop();
      if(target>=0){afterDot();return;}
      if(stage==='values'){rememberDots();step('review');return;}
      if(stage==='review'){remember();retake=false;step('capture');return;}
      if(!retake)side=0;
      retake=false;step('review');
    };
    $('apply').onclick=()=>{
      if(!current())return end();
      rememberDots();
      const err=validTire(tires[0])||validTire(tires[1]);
      if(err||compare()){warning(err||'Diese Beschriftung passt nicht zum gewählten Satz.');return;}
      const mm=positions.map((p,i)=>$('mm-'+i).value.trim().replace(',','.'));
      for(let i=0;i<4;i++){
        if(mm[i]&&(!/^\d{1,2}(\.\d{1,2})?$/.test(mm[i])||Number(mm[i])>20)){
          warning('Bitte 0 bis 20 mm eintragen.');$('mm-'+i).focus();return;
        }
        if(dots[i]&&!ahTireRead.validDOT(dots[i])){
          warning('DOT prüfen · Kalenderwoche und Jahr, z. B. 1824. Bei Unklarheit leer lassen.');$('dot-'+i).focus();return;
        }
      }
      apply({front:tires[0],rear:tires[1],dots},mm,$('need').value);
      end();
    };
    async function startCamera(){
      if(working||!current())return;
      clearPhoto();clearCamera();pending(true);message('Kamera wird geöffnet …');warning('');
      const token=++sequence;
      try{
        const video=$('video');
        const media=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}}});
        if(!current()||token!==sequence||document.hidden){media.getTracks().forEach(t=>t.stop());return;}
        stream=media;video.srcObject=media;video.muted=true;show('view',true);
        await video.play();
        if(!current()||token!==sequence)return;
        show('take',true);message('');
      }catch{
        if(current()&&token===sequence){clearCamera();message('Kamerazugriff nicht verfügbar. Foto wählen oder manuell erfassen.');}
      }finally{if(current()&&token===sequence)pending(false);}
    }
    function sample(img,w,h){
      if(!w||!h||w<32||h<32||w*h>60000000)throw Error('invalid');
      const factor=Math.min(1,1440/Math.max(w,h));
      source=document.createElement('canvas');source.width=Math.round(w*factor);source.height=Math.round(h*factor);
      source.getContext('2d').drawImage(img,0,0,source.width,source.height);
      turn=0;clearCamera();draw();
    }
    function draw(){
      const canvas=$('photo'),w=source.width,h=source.height,rotated=turn%2;
      canvas.width=rotated?h:w;canvas.height=rotated?w:h;
      const c=canvas.getContext('2d');
      c.translate(canvas.width/2,canvas.height/2);c.rotate(-Math.PI*turn/2);
      c.drawImage(source,-w/2,-h/2);
      show('photo-box',true);
    }
    $('camera').onclick=startCamera;
    $('file').onclick=()=>{if(working)return;clearCamera();$('input').value='';$('input').click();};
    $('input').onchange=async()=>{
      const file=$('input').files?.[0];if(!current()||!file||working)return;
      clearPhoto();warning('');message('');
      if(!/^image\/(png|jpe?g|webp|heic|heif)$/i.test(file.type)||file.size>22*1024*1024){
        warning('Bitte ein Reifenfoto bis 22 MB auswählen.');return;
      }
      const token=++sequence,url=URL.createObjectURL(file);
      pending(true);
      try{
        const image=new Image();image.src=url;await image.decode();
        if(current()&&token===sequence)sample(image,image.naturalWidth,image.naturalHeight);
      }catch{if(current()&&token===sequence)warning('Bild nicht lesbar. Bitte erneut als JPEG aufnehmen.');}
      finally{URL.revokeObjectURL(url);if(current()&&token===sequence)pending(false);}
    };
    $('rotate').onclick=()=>{if(source&&!working){turn=(turn+1)%4;draw();}};
    $('take').onclick=()=>{
      const video=$('video');
      try{sample(video,video.videoWidth,video.videoHeight);void analyse();}
      catch{warning('Kamera noch nicht bereit. Bitte das Bild erneut aufnehmen.');}
    };
    $('analyse').onclick=()=>void analyse();
    async function analyse(){
      if(!source||!current()||working)return;
      const token=++sequence;
      pending(true);warning('');message('Reifenbeschriftung wird auf dem Gerät gelesen …');
      try{
        const lines=await ahTireVision.read($('photo'),target>=0?'dot':'side');
        if(!current()||token!==sequence)return;
        if(target>=0){
          const value=ahTireRead.parseDOT(lines);
          if(!value){message('DOT nicht eindeutig. Nur die letzten vier Ziffern näher aufnehmen oder manuell eintragen.');return;}
          const i=target;
          if(!dots[i]||dots[i]===value||confirm('DOT '+dots[i]+' durch '+value+' ersetzen?')){dots[i]=value;dirty=true;}
          afterDot();return;
        }
        const result=ahTireRead.parse(lines),t=tires[side];
        const warnings=[...result.conflicts];
        for(const k of fields){
          if(!result[k])continue;
          if(t[k]&&t[k].toUpperCase()!==result[k].toUpperCase()){warnings.push(k);t[k]='';}
          else t[k]=result[k];
        }
        if(warnings.includes('size'))t.index='';
        if(warnings.includes('brand')||(t.brand&&t.model&&ahTireRead.parse([t.brand,t.model]).conflicts.includes('model'))){
          t.model='';warnings.push('model');
        }
        if(result.dot){
          if(!dots[2*side])dots[2*side]=result.dot;
          else if(dots[2*side]!==result.dot){
            if(window.confirm('Bisherige DOT '+dots[2*side]+' durch '+result.dot+' ersetzen?'))dots[2*side]=result.dot;
            warnings.push('dot');
          }
        }
        step('review');
        if(warnings.length){
          const labels={size:'Dimension',brand:'Marke',model:'Modell',index:'Index',dot:'DOT'};
          warning('Abweichende Lesungen. Bitte prüfen · '+[...new Set(warnings)].map(k=>labels[k]).join(', '));
        }
        else if(!fields.some(k=>result[k])&&!result.dot)message('Keine eindeutige Beschriftung. Näher aufnehmen oder von Hand ergänzen.');
        else message('Vorschlag prüfen. Fehlende Angaben bleiben offen.');
      }catch{
        if(current()&&token===sequence)warning('Bilderkennung nicht verfügbar. Verbindung prüfen oder manuell erfassen.');
      }finally{if(current()&&token===sequence)pending(false);}
    }
    panel.showModal();step('capture');
  }
  globalThis.ahTireScan={open,brief,reset};
})();
