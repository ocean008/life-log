'use client';
import {useEffect,useState,useRef,useMemo} from 'react';
import type {DayRating,Rating,Ratings} from './rating';

type Edit={day:string,rating:Rating|null,opId:string,baseRevision:number,conflict?:DayRating};
type Local={saved:Ratings,queue:Edit[]};
const empty:Local={saved:{},queue:[]};
const key='lifelog-ratings-1';
const read=():Local=>JSON.parse(localStorage.getItem(key)??'null')??empty;

export function useRatings(){
 const [data,setData]=useState(empty);
 const [error,setError]=useState('');
 const [ready,setReady]=useState(false);
 const busy=useRef(false);
 function show(next:Local){
  setData(next);setReady(true);
 }
 function mutate(fn:(d:Local)=>void){
  try{
   const d=read();
   fn(d);
   localStorage.setItem(key,JSON.stringify(d));
   show(d);
   setError('');
  }catch{setError('Could not save day ratings on this device.')}
 }
 async function sync(){
  if(!navigator.onLine||busy.current)return;
  busy.current=true;
  try{
   const response=await fetch('/api/ratings',{cache:'no-store',signal:AbortSignal.timeout(12000)});
   if(!response.ok)throw Error();
   const {ratings}=await response.json() as {ratings:DayRating[]};
   mutate(d=>{
    for(const r of ratings)if(!d.saved[r.day]||d.saved[r.day].revision<=r.revision)d.saved[r.day]=r;
   });
   for(;;){
    const d=read();
    const change=d.queue.find(e=>!d.queue.some(other=>other.day===e.day&&other.conflict));
    if(!change)break;
    const result=await fetch('/api/ratings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(change),signal:AbortSignal.timeout(12000)});
    if(!result.ok&&result.status!==409)throw Error();
    const {current,conflict}=await result.json();
    if(!current)throw Error();
    mutate(next=>{
     if(!next.saved[change.day]||next.saved[change.day].revision<=current.revision)next.saved[change.day]=current;
     const op=next.queue.find(e=>e.opId===change.opId);
     if(!op)return;
     if(conflict)op.conflict=current;
     else next.queue=next.queue.filter(e=>e!==op);
    });
    if(read().queue.some(e=>e.opId===change.opId&&!e.conflict))throw Error();
   }
  }catch{setError('Ratings sync unavailable. Retrying automatically.')}
  finally{busy.current=false}
 }
 useEffect(()=>{
  const reload=()=>{try{show(read())}catch{setError('Unable to read saved ratings.')}};
  reload();void sync();
  const refresh=()=>{if(!document.hidden)void sync()};
  const timer=setInterval(refresh,30000);
  window.addEventListener('storage',reload);
  window.addEventListener('online',refresh);
  document.addEventListener('visibilitychange',refresh);
  return ()=>{clearInterval(timer);window.removeEventListener('storage',reload);window.removeEventListener('online',refresh);document.removeEventListener('visibilitychange',refresh)};
 },[]);
 function change(day:string,rating:Rating|null){
  mutate(d=>{
   const previous=d.queue.filter(e=>e.day===day).at(-1);
   const baseRevision=previous?previous.baseRevision+1:d.saved[day]?.revision??0;
   d.queue.push({day,rating,opId:crypto.randomUUID(),baseRevision});
  });
  void sync();
 }
 function resolve(day:string,mine:boolean){
  mutate(d=>{
   const last=d.queue.filter(e=>e.day===day).at(-1);
   const conflict=d.queue.find(e=>e.day===day&&e.conflict)?.conflict;
   if(!last||!conflict)return;
   d.queue=d.queue.filter(e=>e.day!==day);
   if(mine)d.queue.push({day,rating:last.rating,opId:crypto.randomUUID(),baseRevision:conflict.revision});
  });
  void sync();
 }
 const ratings=useMemo(()=>{
  const result={...data.saved};
  for(const e of data.queue)result[e.day]={day:e.day,rating:e.rating,revision:e.baseRevision+1,origin:'manual',updatedAt:'',createdAt:''};
  return result;
 },[data]);
 return {ratings,change,resolve,ready,error,pending:data.queue.length,conflict:data.queue.find(e=>e.conflict)?.conflict};
}
export type RatingState=ReturnType<typeof useRatings>;
