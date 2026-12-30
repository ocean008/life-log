import {labels,choices,rated,type Ratings} from '@/lib/rating';
import {useEffect,useMemo,useRef,useState} from 'react';
import {exactSearch,searchIdentity,searchableText,terms,type SearchFilters,type SearchMode} from '@/lib/search';
import type {Entry} from '@/lib/types';
import {dateLabel,fullDate} from './log-dates';
import {photoURL,EntryPhoto} from './Records';
import './archive.css';

type Hit={id:string,date:string,fingerprint:string,excerpt:string,type:string}
type Props={ratings:Ratings,day:(date:string)=>void,open:boolean,online:boolean,records:ReadonlyMap<string,Entry[]>,close:()=>void,choose:(e:Entry,photo:boolean)=>void}
async function fingerprint(entry:Entry){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(searchIdentity(entry)));
 return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
}
function snippet(entry:Entry,query:string){
 const text=searchableText(entry);
 const words=terms(query);
 const index=words.map(w=>text.toLowerCase().indexOf(w)).find(i=>i>=0)??0;
 const start=Math.max(0,index-55);
 const part=text.slice(start,start+200);
 const chunks=part.split(/(\s+)/);
 return <>{start>0?'…':''}{chunks.map((c,i)=>words.some(w=>c.toLowerCase().includes(w))?<mark key={i}>{c}</mark>:c)}{start+200<text.length?'…':''}</>
}
export default function ArchiveSearch({ratings,day,open,online,records,close,choose}:Props){
 const dialog=useRef<HTMLDialogElement>(null),list=useRef<HTMLDivElement>(null),scroll=useRef(0);
 const [query,setQuery]=useState(''),[mode,setMode]=useState<SearchMode>('entries');
 const [filters,set]=useState<SearchFilters>({});
 const [limit,more]=useState(50);
 const entries=useMemo(()=>[...records.values()].flat(),[records]);
 const state=useMemo(()=>({entries,query,mode,filters,ratings,online}),[entries,query,mode,filters,ratings,online]);
 const [answer,save]=useState<{state:typeof state,status:string,hits:{entry:Entry,hit:Hit}[]}>();
 const exact=useMemo(()=>open?exactSearch(entries,query,mode,filters,ratings):[],[open,entries,query,mode,filters,ratings]);
 const current=answer?.state===state?answer:undefined;
 useEffect(()=>{
  const el=dialog.current!;
  if(open){el.showModal();el.querySelector('input')?.focus();list.current!.scrollTop=scroll.current}
  else el.close();
 },[open]);
 useEffect(()=>{scroll.current=0;more(50);if(list.current)list.current.scrollTop=0},[query,mode,filters]);
 useEffect(()=>{
  if(!open||!online||!query.trim())return;
  const abort=new AbortController();
  let timer=setTimeout(load,250);
  async function load(){
   try{
    const response=await fetch('/api/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query,mode,filters}),signal:abort.signal,cache:'no-store'});
    if(!response.ok)throw Error();
    const {related,photos,status}=await response.json();
    const hits:{entry:Entry,hit:Hit}[]=[];
    for(const hit of [...related,...photos] as Hit[]){
     const entry=records.get(hit.date)?.find(e=>e.id===hit.id);
     if(entry&&rated(ratings,entry.date,filters.rating)&&!entry.deletedAt&&await fingerprint(entry)===hit.fingerprint)hits.push({entry,hit});
    }
    if(!abort.signal.aborted){
     save({state,status,hits});
     if(status==='indexing'||status==='unavailable')timer=setTimeout(load,6000);
    }
   }catch{
    if(!abort.signal.aborted){save({state,status:'unavailable',hits:[]});timer=setTimeout(load,8000)}
   }
  }
  return ()=>{clearTimeout(timer);abort.abort()};
 },[open,state]);
 function filter(key:keyof SearchFilters,value:string){
  set({...filters,[key]:value===''?undefined:key==='min'||key==='max'?Number(value):value});
 }
 function row(e:Entry,hit?:Hit){
  const photo=hit?.type==='photo'||(!hit&&!!photoURL(e));
  return <button className="match" key={e.id} onClick={()=>{scroll.current=list.current!.scrollTop;choose(e,photo)}}>
   {photo&&<EntryPhoto src={photoURL(e)!}/>}
   <span><b>{dateLabel(e.date,fullDate)} · {e.kind}{ratings[e.date]?.rating?' · '+labels[ratings[e.date].rating!]:''}</b>{hit?hit.excerpt:snippet(e,query)}</span>
  </button>
 }
 return <dialog className="archive" ref={dialog} id="calendar-search" aria-label="Search calendar" onCancel={close} onKeyDown={ev=>{
   if(!['ArrowDown','ArrowUp'].includes(ev.key)||!(ev.target instanceof HTMLButtonElement||ev.target instanceof HTMLInputElement&&ev.target.type==='search'))return;
   const buttons=Array.from(list.current!.querySelectorAll('button'));
   const n=buttons.indexOf(ev.target as HTMLButtonElement)+(ev.key==='ArrowDown'?1:-1);
   ev.preventDefault();
   if(n<0)dialog.current?.querySelector('input')?.focus();else buttons[n]?.focus();
 }}>
 <div className="querybar"><input type="search" maxLength={256} value={query} placeholder="Search records" aria-label="Search records" onChange={e=>setQuery(e.target.value)}/><button onClick={close} aria-label="Close search">Done</button></div>
 <div className="querybar">{(['entries','days'] as const).map(m=><button key={m} aria-pressed={mode===m} onClick={()=>setMode(m)}>{m==='entries'?'Entries':'Days'}</button>)}<button onClick={()=>set({})}>Reset filters</button></div>
 <details><summary>Filters {Object.values(filters).filter(x=>x!==undefined).length||''}</summary>
 <div className="filtergrid">
 <label>Day rating<select aria-label="Day rating" value={filters.rating??''} onChange={e=>filter('rating',e.target.value)}><option value="">All</option>{choices.map(k=><option value={k} key={k}>{labels[k]}</option>)}<option value="unrated">Unrated</option></select></label>
 {(['from','to','kind','category','currency','min','max'] as const).map(key=>{
 const options=key==='kind'||key==='category'||key==='currency'?[...new Set(entries.map(e=>e[key]).filter(Boolean))].sort():null;
 return <label key={key}>{key==='kind'?'Record type':key==='min'?'Min amount':key==='max'?'Max amount':key}
 {options?<select value={filters[key]??''} onChange={e=>filter(key,e.target.value)}><option value="">All</option>{options.map(v=><option key={v}>{v}</option>)}</select>:
 <input type={key==='from'||key==='to'?'date':'number'} step="any" value={filters[key]??''} onChange={e=>filter(key,e.target.value)}/>}</label>
 })}
 </div></details>
 <div className="matches" ref={list}>
 {!query.trim()&&!Object.values(filters).some(x=>x!==undefined)?<p>{mode==='days'?'Words can match different records on the same day.':'Find all words in one record.'}</p>:<>
 <h3>Exact matches · {exact.length}</h3>
 {exact.slice(0,limit).map(g=><section key={g.entries[0]?.id??g.date}>{mode==='days'&&<h4>{dateLabel(g.date,fullDate)}</h4>}{g.entries.length?g.entries.map(e=>row(e)):<button className="match" onClick={()=>{scroll.current=list.current!.scrollTop;day(g.date)}}>{dateLabel(g.date,fullDate)} · {labels[ratings[g.date].rating!]}</button>}</section>)}
 {exact.length>limit&&<button onClick={()=>more(limit+50)}>Show more</button>}
 <p role="status">{!online?'Offline · searching saved records':!query.trim()?'':!current?'Looking for related memories and photos…':current.status==='indexing'?'Indexing · some matches may be missing':current.status!=='ready'?'Related memories and photos unavailable':!current.hits.length?'No approximate matches':''}</p>
 {['text','photo'].map(type=>{
 const group=current?.hits.filter(h=>h.hit.type===type);
 return group?.length?<section key={type}><h3>{type==='text'?'Related memories':'Matching photos'} · approximate</h3>{group.map(({entry,hit})=>row(entry,hit))}</section>:null
 })}
 </>}
 </div></dialog>
}
