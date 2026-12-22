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
function credentials(env,{mode,garage}){
  if (!['test','live'].includes(mode) || (mode==='live')!==garage.startsWith('live-')) return null;
  const tenant = garage.replace(/^live-/,'');
  if (!uuid.test(tenant)) return null;
  const key = 'AUTEON_'+mode.toUpperCase()+'_'+tenant.replaceAll('-','').toUpperCase();
  if (mode==='live' && env(key+'_VERIFIED')!=='yes') return null;
  const id=env(key+'_ID'), secret=env(key+'_SECRET');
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

export function createHandler({env,request}){
  return async function handle(req){
    try {
      check(!req.headers.has('origin')||req.headers.get('origin')===origin,'forbidden',403);
      if (req.method==='OPTIONS') return new Response(null,{status:204,headers});
      check(req.method==='POST','method',405);
      const authorization=req.headers.get('authorization')||'';
      check(/^Bearer \S+$/i.test(authorization),'auth',401);
      check(/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''),'input',400);
      const data=await readJSON(req,2048).catch(()=>null);
      const keys=['garage','job','kid','fid','version'];
      check(data && ['status','push','pull'].includes(data.action) &&
        Object.keys(data).every(k=>k==='action'||keys.includes(k)||(data.action==='push'&&k==='preview')) &&
        typeof data.garage==='string' && uuid.test(data.garage.replace(/^live-/,'')) &&
        [data.job,data.kid,data.fid].every(n=>Number.isSafeInteger(n)&&n>0) &&
        typeof data.version==='string' && data.version.length<=100,'input',400);

      const {action,garage,job}=data;
      const send=(url,options={})=>request(url,{method:'GET',...options,
        redirect:'error',signal:AbortSignal.timeout(8000)});
      const backend=env('SUPABASE_URL'), auth={authorization,apikey:env('SUPABASE_ANON_KEY')};
      const user=await send(backend+'/auth/v1/user',{headers:auth});
      check(user.ok,'auth',401);
      const actor=(await readJSON(user)).id;
      check(typeof actor==='string' && uuid.test(actor),'auth',401);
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
      const {mode}=base, client=credentials(env,base);
      const queries=articles(base.material);
      const summary={job,mode,ready:Boolean(client),queries,omitted:base.material.length-queries.length};
      const preview=await digest([mode,garage,job,base.kid,base.fid,base.version,queries]);
      if (action==='status') return reply({...summary,preview});
      if (action==='push') check(data.preview===preview,'stale');
      check(client,'disabled',403);
      check(action!=='push'||queries.length<=20,'limit',422);
      const verify=async claim=>{
        const now=await context(claim);
        check(now.mode===mode && JSON.stringify(base.material)===JSON.stringify(now.material),'stale');
        return now.claimed;
      };

      // OAuth 2.0 client_secret_basic. Ausschliesslich feste AUTEON-Hosts.
      const host=urls[mode];
      const encode=value=>new URLSearchParams({v:value}).toString().slice(2);
      const token=await send(host+'/oauth2/token',{
        method:'POST',headers:{authorization:'Basic '+btoa(encode(client.id)+':'+encode(client.secret)),
          'content-type':'application/x-www-form-urlencoded'},body:'grant_type=client_credentials'
      });
      check(token.ok,'credentials',502);
      const {access_token:access,token_type:type}=await readJSON(token,65536);
      check(typeof access==='string' && /^\S+$/.test(access) && (!type||/^bearer$/i.test(type)),'credentials',502);
      const bearer={authorization:'Bearer '+access,accept:'application/json'};
      async function get(path,optional=false) {
        const r=await send(host+'/v1/'+path,{headers:bearer});
        if (optional && r.status===404) return null;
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
        dms_job_identifier:jobKey,dms_vehicle_identifier:vehicleKey,reference_name:'Autohelfer '+jobKey.slice(-10)
      },jobKey) : await get(lookup,true);
      check(remote,'missing',404);
      check(typeof remote.id==='string' && uuid.test(remote.id) && remote.dms_job_identifier===jobKey &&
        (remote.dms_vehicle_identifier==null||remote.dms_vehicle_identifier===vehicleKey));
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
      try { items=normalizeCart(cart,orders,remoteId); }
      catch { throw new Failure('cart',409); }
      await verify();
      return reply({...summary,remoteId,items});
    } catch (err) {
      // Keine ungeprüften Partnerantworten, Zugangsdaten oder Header zurückgeben.
      return err instanceof Failure ? reply({error:err.message},err.status) : reply({error:'provider'},502);
    }
  };
}
