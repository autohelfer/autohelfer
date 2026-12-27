// Lokale Bildauswertung. Der Worker lädt nur die mitgelieferten Modell- und Laufzeitdateien.
'use strict';
importScripts('tyre/ort.wasm.min.js');
ort.env.wasm.numThreads=1;
ort.env.wasm.wasmPaths=new URL('tyre/',self.location.href).href;
ort.env.logLevel='error';
const session=path=>ort.InferenceSession.create(new URL('tyre/'+path,self.location.href).href,
  {executionProviders:['wasm'],graphOptimizationLevel:'all',enableCpuMemArena:false});
let models;
async function predict(net,input,w,h){
  const x=new ort.Tensor('float32',input,[1,3,h,w]);
  const out=await net.run({[net.inputNames[0]]:x});
  return out[net.outputNames[0]];
}
// Lokale Helligkeit und Kontrast getrennt schätzen. Streiflicht auf geprägtem
// Gummi erzeugt bei globaler Schwarzweiss-Umwandlung oft grosse dunkle Löcher.
function prepare(bytes,w,h){
  const size=w*h,lum=new Float32Array(size),enhanced=new Float32Array(size);
  const stride=w+1,area=new Float64Array(stride*(h+1)),squares=new Float64Array(area.length);
  for(let y=0;y<h;y++){
    let sum=0,sq=0;
    for(let x=0;x<w;x++){
      const i=y*w+x,j=(y+1)*stride+x+1;
      const l=lum[i]=(.30*bytes[4*i]+.59*bytes[4*i+1]+.11*bytes[4*i+2]);
      area[j]=area[j-stride]+(sum+=l);
      squares[j]=squares[j-stride]+(sq+=l*l);
    }
  }
  const r=Math.max(9,Math.round(Math.min(w,h)*.055));
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const l=Math.max(0,x-r),u=Math.max(0,y-r),ri=Math.min(w,x+r+1),b=Math.min(h,y+r+1);
    const a=u*stride+l,c=u*stride+ri,d=b*stride+l,e=b*stride+ri,count=(ri-l)*(b-u);
    const mean=(area[e]+area[a]-area[d]-area[c])/count;
    const sd=Math.sqrt(Math.max(0,(squares[e]+squares[a]-squares[d]-squares[c])/count-mean*mean));
    const i=y*w+x;
    enhanced[i]=Math.min(255,Math.max(0,128+58*(lum[i]-mean)/Math.max(7,sd)));
  }
  return [lum,enhanced];
}
function readPixel(src,w,h,x,y){
  x=Math.max(0,Math.min(w-1.001,x));y=Math.max(0,Math.min(h-1.001,y));
  const l=x|0,t=y|0,f=x-l,g=y-t,i=t*w+l;
  return (1-g)*((1-f)*src[i]+f*src[i+1])+g*((1-f)*src[i+w]+f*src[i+w+1]);
}
// Zusammenhängende Schriftbereiche. Die Hauptachse dient zum Geraderichten,
// die tatsächliche Ausdehnung der Maske bestimmt den Ausschnitt.
function boxes(prob,w,h,sw,sh){
  const used=new Uint8Array(prob.length),q=new Int32Array(prob.length),result=[];
  for(let i=0;i<prob.length;i++){
    if(prob[i]<.29||used[i])continue;
    q[0]=i;used[i]=1;
    let n=1,x=0,y=0,xx=0,yy=0,xy=0,sum=0;
    for(let j=0;j<n;j++){
      const k=q[j],a=k%w,b=k/w|0;
      sum+=prob[k];x+=a;y+=b;xx+=a*a;yy+=b*b;xy+=a*b;
      for(let v=Math.max(b-1,0);v<=Math.min(b+1,h-1);v++)
        for(let u=Math.max(a-1,0);u<=Math.min(a+1,w-1);u++){
          const idx=v*w+u;
          if(!used[idx]&&prob[idx]>=.29){q[n++]=idx;used[idx]=1;}
        }
    }
    if(n<26||sum/n<.50)continue;
    x/=n;y/=n;
    const theta=.5*Math.atan2(2*(xy/n-x*y),xx/n-x*x-yy/n+y*y);
    const co=Math.cos(theta),si=Math.sin(theta);
    let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity;
    for(let j=0;j<n;j++){
      const u=q[j]%w-x,v=(q[j]/w|0)-y;
      const a=u*co+v*si,k=v*co-u*si;
      l=Math.min(l,a);r=Math.max(r,a);t=Math.min(t,k);b=Math.max(b,k);
    }
    const length=r-l+1,height=b-t+1;
    if(height<4||length<12||length/height<1.18||length/height>33)continue;
    const cx=(x+(l+r)/2*co-(t+b)/2*si)*sw/w,cy=(y+(l+r)/2*si+(t+b)/2*co)*sh/h;
    const score=Math.sqrt(n)*sum/n/(1+1.2*Math.abs(cy/sh-.5));
    result.push({cx,cy,co,si,length:length*sw/w,height:height*sh/h,score});
  }
  return result.sort((a,b)=>b.score-a.score);
}
async function detect(net,src,w,h){
  const scale=Math.min(2,832/Math.max(w,h)),dw=Math.max(32,Math.round(w*scale/32)*32),dh=Math.max(32,Math.round(h*scale/32)*32);
  const count=dw*dh,planes=new Float32Array(count*3);
  for(let y=0;y<dh;y++)for(let x=0;x<dw;x++){
    const i=y*dw+x,v=readPixel(src,w,h,(x+.5)*w/dw-.5,(y+.5)*h/dh-.5)/255;
    planes[i]=(v-.485)/.229;planes[count+i]=(v-.456)/.224;planes[2*count+i]=(v-.406)/.225;
  }
  const map=await predict(net,planes,dw,dh);
  return boxes(map.data,dw,dh,w,h);
}
// Englisches PP-OCRv4 Alphabet inklusive CTC-Leerzeichen und Abstand.
const chars=['',...Array.from({length:79},(_,i)=>String.fromCharCode(48+i)),
  ...Array.from({length:15},(_,i)=>String.fromCharCode(33+i)),' ',' '];
function decode(out){
  const N=out.dims[2];
  if(N!==chars.length)throw Error('alphabet');
  let s='',last=-1,sum=0,min=1;
  for(let i=0;i<out.data.length;i+=N){
    let id=0;
    for(let j=1;j<N;j++)if(out.data[i+j]>out.data[i+id])id=j;
    if(id&&id!==last){s+=chars[id];sum+=out.data[i+id];min=Math.min(min,out.data[i+id]);}
    last=id;
  }
  return {text:s.trim(),score:sum/(s.length||1),min};
}
async function readLine(net,src,w,h,p,reverse=false){
  const W=p.length+p.height*(p.pad||1.18),H=p.height*(p.zoom||2.06);
  const rw=Math.max(48,Math.min(800,Math.round(48*W/H))),count=rw*48;
  const planes=new Float32Array(count*3);
  for(let y=0;y<48;y++)for(let x=0;x<rw;x++){
    const i=y*rw+x,dx=((x+.5)/rw-.5)*W*(reverse?-1:1),dy=((y+.5)/48-.5)*H*(reverse?-1:1)+(p.curve||0)*((dx/W)**2*4-.35)*p.height;
    const v=readPixel(src,w,h,p.cx+dx*p.co-dy*p.si,p.cy+dy*p.co+dx*p.si)/127.5-1;
    planes[i]=planes[count+i]=planes[2*count+i]=v;
  }
  return decode(await predict(net,planes,rw,48));
}
async function run({width:w,height:h,buffer,mode}){
  if(![w,h].every(n=>Number.isInteger(n)&&n>=32&&n<=1600)||buffer.byteLength!==4*w*h)throw Error('size');
  models??=Promise.all([session('en_PP-OCRv3_det_infer.onnx'),session('en_PP-OCRv4_rec.onnx')]);
  const [det,rec]=await models;
  let src=prepare(new Uint8Array(buffer),w,h);
  let areas=await detect(det,src[0],w,h);
  // Bei hochkant fotografierter Prägung folgt die Textsuche der Leserichtung.
  if(h>w&&Math.abs(areas[0]?.si)>.92){
    src=src.map(plane=>{
      const rotated=new Float32Array(w*h);
      for(let y=0;y<h;y++)for(let x=0;x<w;x++)rotated[(w-1-x)*h+y]=plane[y*w+x];
      return rotated;
    });
    [w,h]=[h,w];areas=await detect(det,src[0],w,h);
  }
  const high=await detect(det,src[1],w,h);
  for(const p of high){
    if(!areas.some(a=>Math.hypot(a.cx-p.cx,a.cy-p.cy)<p.height*.6&&Math.abs(a.length-p.length)<p.height*1.5))areas.push(p);
  }
  areas.sort((a,b)=>b.score-a.score);
  const words=[];
  for(const p of areas.slice(0,8)){
    if(p.height<Math.max(4,areas[0].height*.25))continue;
    const tests=[await readLine(rec,src[0],w,h,p)];
    if(tests[0].score<.965||!tests[0].text)tests.push(await readLine(rec,src[1],w,h,p));
    if(Math.abs(p.si)>.8||tests.every(t=>t.score<.72))tests.push(await readLine(rec,src[0],w,h,p,true));
    // Mit engerem Bildausschnitt und Korrektur für den Bogen der Reifenflanke nachlesen.
    if(tests[0].score<.96&&p.height>=areas[0].height*.3){
      tests.push(await readLine(rec,src[0],w,h,{...p,pad:.8,zoom:1.85}));
      if(p.length>p.height*6&&tests.every(t=>t.score<.93||!/[0-9]{2}$/.test(t.text)))
        tests.push(await readLine(rec,src[0],w,h,{...p,pad:1.7,zoom:2.1,curve:.6}));
      if(tests.every(t=>t.score<.8)&&p.length<10*p.height)
        tests.push(await readLine(rec,src[0],w,h,{...p,pad:2,zoom:2.9,curve:.7}));
    }
    const best=tests.sort((a,b)=>b.score-a.score)[0];
    if(best.score>=.78&&best.text.length>=2&&best.min>.28)words.push({...best,...p});
  }
  const lines=words.map(v=>v.text);
  // Separat geprägter Lastindex nur mit unmittelbar davorstehender Grösse.
  for(const a of words)for(const b of words){
    const dx=b.cx-a.cx,dy=b.cy-a.cy;
    const gap=dx*a.co+dy*a.si-(a.length+b.length)/2;
    if(a!==b&&gap>=-a.height*.35&&gap<3.8*a.height&&Math.abs(dy*a.co-dx*a.si)<1.45*a.height&&
        Math.abs(a.si-b.si)<.48)lines.push(a.text+' '+b.text);
  }
  return lines;
}
self.onmessage=async ({data})=>{
  try{self.postMessage({lines:await run(data)});}
  catch{self.postMessage({error:true});}
};
