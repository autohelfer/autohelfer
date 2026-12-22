import { normalizeCart } from './cart.mjs';

const origin = 'https://autohelfer.github.io';
const urls = {test:'https://dms-api-dev.auteon.io',live:'https://dms-api.auteon.io'};
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const headers = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Cache-Control':'no-store', 'Vary':'Origin', 'X-Content-Type-Options':'nosniff'
};
const reply = (body,status=200) => Response.json(body,{status,headers});
class Failure extends Error {
  constructor(message,status=502){ super(message); this.status=status; }
}
function check(condition,code='mismatch',status=409){
  if (!condition) throw new Failure(code,status);
}
async function digest(parts) {
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(parts)));
  return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
}
async function identifier(...parts) {
  return 'ah-'+(await digest(parts)).slice(0,28);
}
function credentials(env,{mode,garage},detect=false){
  if (!['test','live'].includes(mode) || (mode==='live')!==garage.startsWith('live-')) return null;
  const tenant = garage.replace(/^live-/,'');
  if (!uuid.test(tenant)) return null;
  const key = 'AUTEON_'+mode.toUpperCase()+'_'+tenant.replaceAll('-','').toUpperCase();
  const id=env(key+'_ID'), secret=env(key+'_SECRET');
  if (detect) return !!(id||secret);
  if (mode==='live' && env(key+'_VERIFIED')!=='yes') return null;
  return id && secret ? {id,secret} : null;
}
// Keine Freitexte aus dem Browser und keine geratenen Mengen. Auch Leerzeichen
// dürfen eine doppelte Artikelnummer nicht zu zwei verschiedenen Suchen machen.
function articles(material){
  const rows=material.map(p=>{
    const query=String(p.artNr??'').trim();
    const key=query.toUpperCase().replace(/\s/g,'');
    const qty=String(p.menge??'').trim();
    const valid=(!p.bestellStatus||p.bestellStatus==='offen') &&
      /^[A-Za-z0-9][A-Za-z0-9 ._+\/-]{0,99}$/.test(query) && /\d/.test(query) &&
      !/^[A-HJ-NPR-Z0-9]{17}$/.test(key) && /^[1-9]\d{0,3}$/.test(qty);
    return {key,query,requested_quantity:Number(qty),valid};
  });
  const counts=new Map();
  for (const row of rows) counts.set(row.key,(counts.get(row.key)||0)+1);
  return rows.filter(row=>row.valid && counts.get(row.key)===1)
    .map(({query,requested_quantity})=>({query,requested_quantity}));
}

// Nur serverseitig geprüfte Fahrzeugdaten. Kein Kennzeichen, Kundenname oder
// Freitext in der Auftragsreferenz, die Händler auf ihre Etiketten drucken.
function vehiclePreview(ctx){
  const {vin,vinProblem:problem,reference,job}=ctx;
  if (vin===undefined && problem===undefined && reference===undefined) return null;
  check(typeof problem==='boolean' && typeof vin==='string' &&
    (vin===''||(!problem&&/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)&&!/^(.)\1+$/.test(vin))));
  check(typeof reference==='string' && (reference==='Autohelfer '+job ||
    (/^[AO]-\d{2}/.test(reference) && reference.slice(4)===String(job).padStart(4,'0'))));
  return {vin,problem,reference};
}

async function readJSON(response,limit=2_000_000){
  check(Number(response.headers.get('content-length')||0)<=limit,'format',502);
  const stream=response.body?.getReader();
  check(stream,'format',502);
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,body='';
  try {
    for (;;) {
      const {done,value}=await stream.read();
      if (done) break;
      size+=value.byteLength;
      check(size<=limit,'format',502);
      body+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(body+decoder.decode());
  } catch {
    await stream.cancel().catch(()=>{});
    throw new Failure('format',502);
  }
}

async function authorize(send,mode,client){
  // OAuth 2.0 client_secret_basic. Ausschliesslich feste AUTEON-Hosts.
  const encode=value=>new URLSearchParams({v:value}).toString().slice(2);
  const token=await send(urls[mode]+'/oauth2/token',{
    method:'POST',headers:{authorization:'Basic '+btoa(encode(client.id)+':'+encode(client.secret)),
      'content-type':'application/x-www-form-urlencoded'},body:'grant_type=client_credentials'
  });
  check(token.ok,'credentials',502);
  const {access_token:access,token_type:type}=await readJSON(token,65536);
  check(typeof access==='string' && /^\S+$/.test(access) && (type===undefined||(typeof type==='string'&&/^bearer$/i.test(type))),'credentials',502);
  return {authorization:'Bearer '+access,accept:'application/json'};
}

// Nur eine korrekt strukturierte Antwort des DMS gilt als fehlendes Objekt.
async function absent(response){
  const result=await readJSON(response,65536);
  check(String(result?.error?.status)==='404' && typeof result.error.message==='string','format',502);
}

function validSetup(data){
  const fields=['action','garage','mode'];
  if(data.action==='connect'){
    fields.push('client_id','client_secret');
    if(![data.client_id,data.client_secret].every((v,i)=>typeof v==='string' && v &&
        !/[\s\x00-\x1f\x7f]/.test(v) && new TextEncoder().encode(v).length<=(i?2048:512)))return false;
  }
  return ['live','test'].includes(data.mode) && Object.keys(data).every(k=>fields.includes(k));
}

// Die Funktion setzt den Benutzer aus Auth ein. Die DB prüft Inhaber und
// Betriebsart. Service-Schlüssel verlassen den Projekt-Host nie.
async function connection(send,env,actor,garage,mode,action,client){
  const key=env('SUPABASE_SERVICE_ROLE_KEY');
  check(key,'storage',503);
  const res=await send(env('SUPABASE_URL')+'/rest/v1/rpc/ah_auteon_connection',{
    method:'POST',headers:{authorization:'Bearer '+key,apikey:key,'content-type':'application/json'},
    body:JSON.stringify({p_actor:actor,p_garage:garage,p_mode:mode,p_action:action,
      ...(action==='save'?{p_client_id:client.id,p_client_secret:client.secret}:{})})
  });
  check(res.status!==409,'configured',409);
  check(res.ok,res.status===403?'forbidden':'storage',res.status===403?403:503);
  const result=await readJSON(res,16384);
  check(result?.mode===mode && typeof result.configured==='boolean' && typeof result.enabled==='boolean' &&
    (!result.enabled||result.configured) && typeof result.garage==='string' &&
    uuid.test(result.garage.replace(/^live-/,'')) && (mode==='live')===result.garage.startsWith('live-') &&
    (result.garage===garage || (['status','save'].includes(action) && mode==='live' && !garage.startsWith('live-'))));
  return result;
}
async function setup(send,env,actor,data){
  const {garage,mode,action}=data;
  const state=await connection(send,env,actor,garage,mode,'status');
  const preset=credentials(env,state,true);
  if(action==='connection')return reply({configured:preset||state.configured,enabled:preset?!!credentials(env,state):state.enabled,mode});
  check(!state.configured&&!preset,'configured');
  const client={id:data.client_id,secret:data.client_secret};
  const auth=await authorize(send,mode,client);
  // Lesender Funktionstest mit zufälliger, nie vergebener Kennung.
  // Kein Abruf echter Warenkörbe oder Bestellungen, kein Anlegen eines Auftrags.
  const probe=await send(urls[mode]+'/v1/jobByDmsId/'+await identifier('probe',crypto.randomUUID()),{headers:auth});
  check(probe.status===404,'probe',502);
  await absent(probe);
  const saved=await connection(send,env,actor,garage,mode,'save',client);
  check(saved.configured && saved.garage===state.garage && saved.enabled===(mode==='test'),'storage',503);
  return reply({configured:true,enabled:saved.enabled,mode});
}

export function createHandler({env,request}){
  return async function handle(req){
    try {
      check(!req.headers.has('origin')||req.headers.get('origin')===origin,'forbidden',403);
      if (req.method==='OPTIONS') return new Response(null,{status:204,headers});
      check(req.method==='POST','method',405);
      const authorization=req.headers.get('authorization')||'';
      check(/^Bearer \S+$/i.test(authorization),'auth',401);
      check(/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''),'input',400);
      const data=await readJSON(req,4096).catch(()=>null);
      const isSetup=['connection','connect'].includes(data?.action);
      const keys=['garage','job','kid','fid','version'];
      check(typeof data?.garage==='string' && uuid.test(data.garage.replace(/^live-/,'')),'input',400);
      if(isSetup)check(validSetup(data),'input',400);
      else check(['status','push','pull'].includes(data.action) &&
        Object.keys(data).every(k=>k==='action'||keys.includes(k)||
          (data.action==='push'&&(k==='preview'||(k==='vehicle'&&data.vehicle===true)))||
          (data.action==='pull'&&k==='originalCurrency'&&data.originalCurrency===true)) &&
        [data.job,data.kid,data.fid].every(n=>Number.isSafeInteger(n)&&n>0) &&
        typeof data.version==='string' && data.version.length<=100,'input',400);

      const {action,garage,job}=data;
      const send=(url,options={})=>request(url,{method:'GET',...options,
        redirect:'error',signal:AbortSignal.timeout(url.startsWith(urls.test+'/')?30000:8000)});
      const backend=env('SUPABASE_URL'), auth={authorization,apikey:env('SUPABASE_ANON_KEY')};
      const user=await send(backend+'/auth/v1/user',{headers:auth});
      check(user.ok,'auth',401);
      const actor=(await readJSON(user)).id;
      check(typeof actor==='string' && uuid.test(actor),'auth',401);
      if(isSetup)return await setup(send,env,actor,data);
      async function context(claim=null) {
        const res=await send(backend+'/rest/v1/rpc/ah_auteon_context',{
          method:'POST',headers:{...auth,'content-type':'application/json'},
          body:JSON.stringify({p_actor:actor,p_garage:garage,p_job:job,p_claim:claim,...(claim?{p_expected:base}:{})})
        });
        check(res.ok,'forbidden',403);
        const ctx=await readJSON(res);
        check(ctx && keys.every(k=>ctx[k]===data[k]) && Array.isArray(ctx.material),'stale');
        return ctx;
      }
      const base=await context();
      const {mode}=base;
      // Nur die neue Testvorschau kennt Originalwährungen. Alte Clients beschriften
      // alle Beträge mit CHF. Der Server bestimmt die Betriebsart aus der Garage.
      const originalCurrency=data.originalCurrency===true;
      if(originalCurrency)check(mode==='test'&&!garage.startsWith('live-'),'forbidden',403);
      let client=credentials(env,base),ready=!!client;
      if(!client && ['test','live'].includes(mode) && !credentials(env,base,true) && env('SUPABASE_SERVICE_ROLE_KEY')){
        const state=await connection(send,env,actor,garage,mode,action==='status'?'state':'read');
        ready=state.enabled;
        if(ready&&action!=='status'){
          check(state.client_id&&state.client_secret,'storage',503);
          client={id:state.client_id,secret:state.client_secret};
        }
      }
      const queries=articles(base.material);
      const vehicle=vehiclePreview(base);
      const summary={job,mode,ready,queries,omitted:base.material.length-queries.length,...(vehicle?{vehicle}:{})};
      const preview=await digest([mode,garage,job,base.kid,base.fid,base.version,queries,...(vehicle?[vehicle]:[])]);
      if (action==='status') return reply({...summary,preview});
      check(!vehicle?.problem);
      // Ein älteres, noch offenes CRM darf keine VIN ohne sichtbare Vorschau senden.
      if (action==='push') check(data.preview===preview && !!vehicle===(data.vehicle===true),'stale');
      check(client,'disabled',403);
      check(action!=='push'||queries.length<=20,'limit',422);
      const verify=async claim=>{
        const now=await context(claim);
        check(now.mode===mode && JSON.stringify(base.material)===JSON.stringify(now.material) &&
          JSON.stringify(vehiclePreview(now))===JSON.stringify(vehicle),'stale');
        return now.claimed;
      };

      const host=urls[mode],bearer=await authorize(send,mode,client);
      async function get(path,optional=false) {
        const r=await send(host+'/v1/'+path,{headers:bearer});
        if (optional && r.status===404) {await absent(r);return null;}
        check(r.ok,'provider',502);
        const result=await readJSON(r);
        check(result && typeof result==='object' && !result.error && result.success!==false,'format',502);
        return result;
      }
      // Ein Schreibversuch pro DMS-Kennung. Auch nach HTTP-Fehlern nur lesen.
      async function ensure(lookup,path,payload,identifier){
        let resource=await get(lookup,true);
        if (!resource) {
          const claimed=await verify(await digest([mode,garage,job,identifier]));
          if (claimed===true) {
            try {
              const r=await send(host+'/v1/'+path,{method:'POST',
                headers:{...bearer,'content-type':'application/json'},body:JSON.stringify(payload)});
              await r.body?.cancel();
            } catch { /* Auch ein Timeout kann einen erfolgreichen POST bedeuten. */ }
          }
          resource=await get(lookup,true);
          check(resource,'uncertain');
        }
        return resource;
      }

      const scope=[mode,garage,job,base.kid,base.fid];
      const jobKey=await identifier('job',...scope);
      const vehicleKey=await identifier('vehicle',mode,garage,base.kid,base.fid);
      const lookup='jobByDmsId/'+jobKey;
      const remote=action==='push' ? await ensure(lookup,'job',{
        dms_job_identifier:jobKey,dms_vehicle_identifier:vehicleKey,
        reference_name:vehicle?.reference??('Autohelfer '+jobKey.slice(-10)),
        ...(vehicle?.vin?{vehicle_vin:vehicle.vin}:{})
      },jobKey) : await get(lookup,true);
      check(remote,'missing',404);
      check(typeof remote.id==='string' && uuid.test(remote.id) && remote.dms_job_identifier===jobKey &&
        (remote.dms_vehicle_identifier==null||remote.dms_vehicle_identifier===vehicleKey));
      if (vehicle) {
        const reported=remote.vehicle_vin??'';
        check(typeof reported==='string' && reported.replace(/\s/g,'').toUpperCase()===vehicle.vin);
      }
      const remoteId=remote.id,path='job/'+remoteId+'/';
      if (action==='push') {
        check(remote.archived_at==null,'archived');
        for (const item of queries) {
          // Mengenänderungen erzeugen keine zweite Suchposition für denselben Artikel.
          const taskKey=await identifier('task',jobKey,item.query.toUpperCase().replace(/\s/g,''));
          const task=await ensure('searchTaskByDmsId/'+taskKey,path+'addSearchTask',
            {...item,dms_task_identifier:taskKey},taskKey);
          check(typeof task.id==='string' && uuid.test(task.id) && task.job_id===remoteId &&
            task.dms_task_identifier===taskKey && task.query===item.query &&
            Number(task.requested_quantity)===item.requested_quantity);
        }
        await verify();
        return reply({...summary,remoteId});
      }

      const [cart,orders]=await Promise.all([get(path+'cartItems'),get(path+'orders')]);
      let items;
      try { items=normalizeCart(cart,orders,remoteId,jobKey); }
      catch (err) {
        const codes=['currency_missing','currency_conflict','currency_unsupported','purchase_missing','purchase_invalid'];
        throw new Failure(originalCurrency&&codes.includes(err?.code)?err.code:'cart',409);
      }
      check(items.every(item=>item.currency==='CHF'||(originalCurrency&&item.currency==='EUR')),'cart',409);
      await verify();
      return reply({...summary,remoteId,items});
    } catch (err) {
      // Keine ungeprüften Partnerantworten, Zugangsdaten oder Header zurückgeben.
      return err instanceof Failure ? reply({error:err.message},err.status) : reply({error:'provider'},502);
    }
  };
}
