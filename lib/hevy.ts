import {join} from 'node:path';
import {existsSync,readFileSync,rmSync} from 'node:fs';
import {atomic,check,db,home,hash,meta,Problem,setMeta,sydney,transaction} from './store';
import type {Entry} from './types';
const keyPath=join(home,'hevy.key');
export const configured=()=>existsSync(keyPath)||!!process.env.HEVY_API_KEY;
export function configure(key:string){
 db();check(typeof key==='string'&&/^[!-~]{8,512}$/.test(key),'Enter your Hevy API key');
 atomic(keyPath,key);setMeta('hevyStatus',{});
}
export function forgetKey(){rmSync(keyPath,{force:true});setMeta('hevyStatus',{})}
type Workout={id:string;title:string;description?:string;start_time:string;end_time:string;exercises?:{title:string;notes?:string;sets?:unknown[]}[]};
export async function syncHevy(send:typeof fetch=fetch){
 const key=existsSync(keyPath)?readFileSync(keyPath,'utf8'):process.env.HEVY_API_KEY;
 check(key,'Set your Hevy key first',409);
 const previous=meta<{completed?:string,count?:number}>('hevyStatus')??{};
 const started=Date.now();
 transaction(()=>{check((meta<number>('hevyLock')||0)<started,'Refresh already running',409);setMeta('hevyLock',started+180000)});
 try{
  const workouts=new Map<string,Workout>();
  for(let page=1;page<=5000;page++){
   check(Date.now()-started<150000,'Hevy refresh timed out',504);
   const res=await send('https://api.hevyapp.com/v1/workouts?page='+page+'&pageSize=10',{cache:'no-store',redirect:'error',headers:{'api-key':key},signal:AbortSignal.timeout(20000)});
   check(res.ok,res.status===401||res.status===403?'Hevy rejected the API key':'Hevy request failed ('+res.status+')',502);
   const info=await res.json();
   check(Array.isArray(info.workouts)&&Number.isInteger(info.page_count)&&info.page_count<=5000,'Unexpected Hevy response',502);
   for(const w of info.workouts){
    check(typeof w.id==='string'&&w.id&&Number.isFinite(Date.parse(w.start_time)),'Invalid Hevy workout',502);
    workouts.set(w.id,w);
   }
   if(page>=info.page_count)break;
  }
  check((existsSync(keyPath)?readFileSync(keyPath,'utf8'):process.env.HEVY_API_KEY)===key,'Key changed while refreshing',409);
  return transaction(d=>{
   const upsert=d.prepare('INSERT INTO entries VALUES (?,?,?,?,?,NULL) ON CONFLICT(id) DO UPDATE SET day=excluded.day,doc=excluded.doc,fingerprint=excluded.fingerprint');
   const raw=d.prepare('INSERT OR REPLACE INTO hevy VALUES(?,?)');
   for(const w of workouts.values()){
    const mins=Math.round((Date.parse(w.end_time)-Date.parse(w.start_time))/60000);
    const text=[w.title,mins>0?mins+' min':'',w.description,...(w.exercises||[]).map(e=>[e.title,e.sets?.length?e.sets.length+' sets':'',e.notes].filter(Boolean).join(' · '))].filter(Boolean).join('\n');
    const entry:Entry={id:'hevy_'+w.id,kind:'workout',category:w.title,text,date:sydney(new Date(w.start_time)),createdAt:w.start_time};
    const doc=JSON.stringify(entry);
    upsert.run(entry.id,entry.date,entry.kind,doc,hash(doc));raw.run(w.id,JSON.stringify(w));
   }
   const state={completed:new Date().toISOString(),count:workouts.size};setMeta('hevyStatus',state);return state;
  });
 }catch(err){
  const safe=err instanceof Problem?err:new Problem('Hevy could not be reached. Check your connection.',502);
  setMeta('hevyStatus',{...previous,error:safe.message,attempt:new Date().toISOString()});throw safe;
 }finally{setMeta('hevyLock',0)}
}
