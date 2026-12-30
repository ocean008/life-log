import {listRatings,updateRating} from '@/lib/day-store';
import {searchArchive} from '@/lib/archive';
import {applyChange,capture,ChangeConflict,listEntries,listEntriesWithTrash,meta,readPhoto,Problem,check,sydney,validDay} from '@/lib/store';
import {configure,configured,forgetKey,syncHevy} from '@/lib/hevy';
import {exportZip,filtered} from '@/lib/export';
import {unconfirmed} from '@/lib/backups';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'};
const photoTypes:Record<string,string>={png:'image/png',webp:'image/webp',gif:'image/gif',heic:'image/heic'};
const json=(data:unknown,status=200)=>Response.json(data,{status,headers});
function access(req:Request){
 const host=req.headers.get('host')?.toLowerCase()||'';
 const local=/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
 const remote=process.env.LIFELOG_HOST,owner=process.env.LIFELOG_LOGIN;
 // Only loopback listeners are supported. Serve supplies an authenticated identity.
 if(remote||owner){
  check(!!remote&&!!owner&&host===remote&&req.headers.get('tailscale-user-login')===owner,'Access denied',403);
 }else check(local&&!req.headers.has('tailscale-user-login'),'Private host required',403);
 const origin=req.headers.get('origin'),site=req.headers.get('sec-fetch-site');
 check(!site||site==='same-origin'||site==='none','Cross-site access denied',403);
 check(!origin||origin===(local?'http://':'https://')+host,'Origin mismatch',403);
}
async function body(req:Request){
 check(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json','Send JSON',415);
 const reader=req.body?.getReader();check(reader,'Missing request body');
 const chunks:Buffer[]=[];let bytes=0;
 while(true){
  const {done,value}=await reader.read();if(done)break;
  bytes+=value.byteLength;if(bytes>750000){await reader.cancel();throw new Problem('Entry too large',413)}
  chunks.push(Buffer.from(value));
 }
 let input;
 try{input=JSON.parse(Buffer.concat(chunks).toString())}catch{throw new Problem('Invalid JSON')}
 check(input&&typeof input==='object'&&!Array.isArray(input),'Expected an object');return input;
}
async function route(req:Request,context:{params:Promise<{path:string[]}>}){
 try{
  access(req);
  const {path}=await context.params,endpoint=path.join('/');
  if(req.method==='POST'){
   const data=await body(req);
   if(endpoint==='ratings'){const result=updateRating(data);return json(result,result.conflict?409:200)}
   if(endpoint==='search')return json(await searchArchive(data));
   if(endpoint==='entries')return json({entry:await capture(data)});
   if(endpoint==='changes')return json(applyChange(data));
   if(endpoint==='hevy'){
    if(data.forget===true){forgetKey();return json({configured:configured()})}
    if(data.key!==undefined)configure(data.key);
    return json(await syncHevy());
   }
  }else{
   const q=new URL(req.url).searchParams,from=q.get('from')||'',to=q.get('to')||'';
   if(endpoint==='ratings')return json({ratings:listRatings()});
   if(endpoint==='entries'){
    check((!from||validDay(from))&&(!to||validDay(to))&&(!from||!to||from<=to),'Invalid dates');
    const search=q.get('q')?.trim().toLowerCase();
    const list=q.get('includeTrash')==='1'?listEntriesWithTrash:listEntries;
    let entries=list(from||undefined,to||undefined);
    if(search)entries=entries.filter(e=>[e.date,e.text,e.category,e.currency,e.meal,e.kind].join(' ').toLowerCase().includes(search));
    return json({entries});
   }
   if(path[0]==='photos'&&path.length===2){
    const ext=path[1].split('.').pop()?.toLowerCase()||'';
    return new Response(new Uint8Array(readPhoto(path[1])),{headers:{...headers,'Content-Type':photoTypes[ext]||'image/jpeg'}});
   }
   if(endpoint==='settings')return json({configured:configured(),hevy:meta('hevyStatus'),snapshot:meta('snapshot'),lastCopy:meta('lastCopy'),waiting:unconfirmed().length,backupError:meta('backupError')});
   if(endpoint==='export'){
    const scope=q.get('scope')||'journal';
    const entries=filtered(scope,from,to);
    return new Response(JSON.stringify({version:1,scope,entries,...(['journal','all'].includes(scope)?{ratings:listRatings(from||undefined,to||undefined,true)}:{})},null,2),{headers:{...headers,'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="life-log-'+scope+'-'+sydney()+'.json"'}});
   }
   if(endpoint==='full')return new Response(new Uint8Array(exportZip()),{headers:{...headers,'Content-Type':'application/zip','Content-Disposition':'attachment; filename="life-log-'+sydney()+'.zip"'}});
  }
  return json({error:'Not found'},404);
 }catch(e){
  if(e instanceof ChangeConflict)return json({error:e.message,current:e.current},e.status);
  if(e instanceof Problem)return json({error:e.message},e.status);
  return json({error:'The server could not complete this request.'},500);
 }
}
export {route as GET,route as POST};
