import {listRatings} from './day-store';
import {labels,type Ratings} from './rating';
import {createConnection} from 'node:net';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {check,db,hash,home,validDay} from './store';
import {exactSearch,matchesFilters,searchIdentity,searchableText,terms} from './search';
import type {Entry} from './types';

type ResponseData={ready:boolean,hits:[string,string,number,'text'|'photo',number][]};
function queryWorker(query:string){
 return new Promise<ResponseData>((resolve,reject)=>{
  const socket=createConnection(join(home,'search.sock'));
  let data='';
  socket.setTimeout(4000,()=>socket.destroy(new Error('timeout')));
  socket.setEncoding('utf8');
  socket.on('error',reject).on('connect',()=>socket.write(JSON.stringify(query)+'\n'))
    .on('data',chunk=>{data+=chunk;if(data.length>16e6)socket.destroy(new Error('overflow'))})
    .on('end',()=>{try{resolve(JSON.parse(data))}catch{reject()}});
 });
}
export async function searchArchive(input:any){
 const {query,mode='entries',filters:f={},cursor=0}=input;
 check(typeof query==='string'&&query.length<=256&&(terms(query).length>0||Object.keys(f??{}).length>0)&&terms(query).length<=32,'Invalid query');
 check(mode==='entries'||mode==='days','Invalid mode');
 check(Number.isSafeInteger(cursor)&&cursor>=0&&cursor<=1e7,'Invalid page');
 check(f&&typeof f==='object'&&!Array.isArray(f),'Invalid filters');
 for(const [key,val] of Object.entries(f)){
  check(key==='min'||key==='max'?Number.isFinite(val):
    typeof val==='string'&&val.length<=300&&(
     key==='rating'&&(val==='unrated'||Object.hasOwn(labels,val))||key==='category'||(key==='from'||key==='to')&&validDay(val)||
     key==='currency'&&['AUD','USD','THB','LAK'].includes(val)||
     key==='kind'&&'money meal weight recap sleep exercise dream accomplishment note balance workout'.split(' ').includes(val)
    ),'Invalid filter');
 }
 check(!(f.from>f.to||f.min>f.max),'Invalid range');
 const enabled=existsSync(join(home,'search.enabled'));
 const result=enabled&&query.trim()?await queryWorker(query).catch(()=>null):null;
 const ratings:Ratings=Object.fromEntries(listRatings().map(r=>[r.day,r]));
 const current=new Map<string,{entry:Entry,doc:string}>();
 for(const row of db().prepare("SELECT doc FROM entries WHERE json_extract(doc,'$.deletedAt') IS NULL ORDER BY day DESC").iterate()){
  const doc=String(row.doc),entry=JSON.parse(doc) as Entry;
  if(matchesFilters(entry,f,ratings))current.set(entry.id,{entry,doc});
 }
 const seen=new Set<string>();
 function cite(e:Entry,type:string,offset=0){
  seen.add(e.id);
  const text=e.text||searchableText(e);
  const at=Math.max(0,offset-40);
  return {rating:ratings[e.date]?.rating??null,date:e.date,id:e.id,type,excerpt:text.slice(at,at+240),fingerprint:hash(searchIdentity(e))};
 }
 const exact=exactSearch([...current.values()].map(v=>v.entry),query,mode,f,ratings).flatMap(g=>g.entries.length?g.entries.map(e=>cite(e,'exact')):[{
  rating:ratings[g.date].rating,date:g.date,id:'day:'+g.date,type:'rating',excerpt:labels[ratings[g.date].rating!],fingerprint:hash(JSON.stringify(ratings[g.date]))
 }]);
 const related:typeof exact=[],photos:typeof exact=[];
 for(const [id,fp,part,kind] of result?.hits??[]){
  const row=current.get(id);
  if(!row||seen.has(id)||hash(row.doc)!==fp)continue;
  (kind==='photo'?photos:related).push(cite(row.entry,kind,part));
 }
 const end=cursor+40;
 return {status:!query.trim()?'ready':!enabled?'disabled':!result?'unavailable':result.ready?'ready':'indexing',
  exact:exact.slice(cursor,end),related:related.slice(cursor,end),photos:photos.slice(cursor,end),
  cursor:Math.max(exact.length,related.length,photos.length)>end?end:null};
}
