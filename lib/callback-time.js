// Die Terminzeile bleibt auch für Geräte lesbar, die nur den Notiztext anzeigen.
'use strict';
globalThis.ahCallbackTime=(()=>{
  const header=/^Rückruf am (\d{2})\.(\d{2})\.(\d{4}) um (\d{2}):(\d{2}) Uhr \(Schweiz\)(?:\r?\n|$)/;
  const hasPhone=phone=>typeof phone==='string'&&/^\+[1-9]\d{6,14}$/.test(phone);
  const clock=new Intl.DateTimeFormat('de-CH',{timeZone:'Europe/Zurich',hourCycle:'h23',
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});

  function valid(due){
    if(typeof due!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(due))return false;
    const utc=Date.parse(due+'Z');
    if(!Number.isFinite(utc)||new Date(utc).toISOString().slice(0,16)!==due)return false;
    // Die Schweizer Ortsminute muss genau einmal vorkommen. In der Lücke
    // im März trifft weder MEZ noch MESZ zu, im Oktober treffen beide zu.
    const matches=[1,2].filter(offset=>{
      const parts=clock.formatToParts(utc-offset*3600000);
      const {year,month,day,hour,minute}=Object.fromEntries(parts.map(p=>[p.type,p.value]));
      return year+'-'+month+'-'+day+'T'+hour+':'+minute===due;
    });
    return matches.length===1;
  }

  function decode(row){
    const match=hasPhone(row.phone)&&header.exec(row.note);
    if(match){
      const [line,day,month,year,hour,minute]=match;
      const due=year+'-'+month+'-'+day+'T'+hour+':'+minute;
      const note=row.note.slice(line.length);
      if(note.trim()&&valid(due))return {...row,note,due};
    }
    return {...row,due:null};
  }

  function encode({due,note,...data}){
    if(due!=null&&!valid(due))throw Object.assign(Error('AH_CALL_DUE'),{code:'AH_CALL_DUE'});
    if(due!=null&&!hasPhone(data.phone))throw Object.assign(Error('AH_CALL_PHONE'),{code:'AH_CALL_PHONE'});
    if(header.test(note.trim()))throw Object.assign(Error('AH_CALL_RESERVED'),{code:'AH_CALL_RESERVED'});
    const line=due?'Rückruf am '+due.slice(8,10)+'.'+due.slice(5,7)+'.'+due.slice(0,4)+' um '+due.slice(11)+' Uhr (Schweiz)\n':'';
    // PostgreSQL length(text) zählt Unicode-Zeichen, nicht UTF-16-Codeeinheiten.
    const maxLength=700-line.length;
    if(!note.trim()||[...note].length>maxLength){
      throw Object.assign(Error('AH_CALL_LENGTH'),{code:'AH_CALL_LENGTH',maxLength});
    }
    return {...data,note:line+note};
  }
  return {encode,decode,valid};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=globalThis.ahCallbackTime;
