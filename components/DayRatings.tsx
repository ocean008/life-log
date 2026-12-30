import {Check} from 'lucide-react';
import {labels,choices,type Rating,type Ratings} from '@/lib/rating';
import type {RatingState} from '@/lib/useRatings';
import {dateLabel,fullDate} from './log-dates';
import './ratings.css';

export function DayRatings({day,state}:{day:string,state:RatingState}){
 const current=state.ratings[day]?.rating;
 const conflict=state.conflict;
 const name=(r?:Rating|null)=>r?labels[r]:'Unrated';
 return <div className="day-ratings">
  <div role="group" aria-label="Day rating" className="rating-options">
   {choices.map(value=><button key={value} data-rating={value} aria-pressed={current===value}
    disabled={!state.ready||conflict?.day===day} onClick={()=>state.change(day,current===value?null:value)}>
    <i aria-hidden="true">{current===value&&<Check size={12} strokeWidth={3}/>}</i>{labels[value]}</button>)}
  </div>
  {(state.error||state.pending>0)&&<small role="status">{state.error||'Rating pending sync'}</small>}
  {conflict&&<section role="alert" className="rating-conflict">
   <strong>Day rating changed · {dateLabel(conflict.day,fullDate)}</strong>
   <button onClick={()=>state.resolve(conflict.day,true)}>Keep mine · {name(state.ratings[conflict.day].rating)}</button>
   <button onClick={()=>state.resolve(conflict.day,false)}>Use synced · {name(conflict.rating)}</button>
  </section>}
 </div>
}
export function Counts({month,ratings}:{month:string,ratings:Ratings}){
 const days=Object.values(ratings).filter(d=>d.day.startsWith(month));
 return <div className="rating-counts" role="group" aria-label="Monthly ratings">{choices.map(k=><span key={k} data-rating={k}><i/>{labels[k]} <b>{days.filter(d=>d.rating===k).length}</b></span>)}</div>
}
