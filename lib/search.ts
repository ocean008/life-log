import {rated,type RatingFilter,type Ratings} from './rating';
import type { Entry } from './types';
export type SearchFilters = {rating?:RatingFilter;from?:string;to?:string;kind?:Entry['kind'];category?:string;currency?:string;min?:number;max?:number};
export type SearchMode = 'entries'|'days';
export function terms(query:string){return query.normalize('NFKC').toLocaleLowerCase('en').trim().split(/\s+/u).filter(Boolean)}
const format=new Intl.DateTimeFormat("en-AU",{weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"UTC"});
export function searchableText(e:Entry){
 const date=new Date(e.date+'T12:00:00Z');
 const label=Number.isFinite(date.getTime())?format.format(date):'';
 return [e.date,label,e.kind,e.text,e.meal,e.category,e.currency,e.direction,e.amount,e.kg,e.kcal,e.photo||e.photoData?'photo':undefined].filter(v=>v!==undefined).join(' ');
}
// Stable allowlist: no source cells, paths, revision or ingestion metadata.
// Retain the photo reference only in the private freshness identity, never an excerpt.
export function searchIdentity(e:Entry){return JSON.stringify([e.id,e.date,e.kind,e.text??null,e.meal??null,e.category??null,e.currency??null,e.direction??null,e.amount??null,e.kg??null,e.kcal??null,e.photo??null,e.photoData??null,e.deletedAt??null])}
export function matchesFilters(e:Entry,f:SearchFilters={},ratings:Ratings={}){
 return rated(ratings,e.date,f.rating)&&!e.deletedAt&&(!f.from||e.date>=f.from)&&(!f.to||e.date<=f.to)&&(!f.kind||e.kind===f.kind)&&(!f.category||e.category===f.category)&&(!f.currency||e.currency===f.currency)&&(f.min===undefined||(e.amount!==undefined&&e.amount>=f.min))&&(f.max===undefined||(e.amount!==undefined&&e.amount<=f.max));
}
export function exactSearch(entries:readonly Entry[],query:string,mode:SearchMode='entries',filters:SearchFilters={},ratings:Ratings={}){
 const words=terms(query),filtered=entries.filter(e=>matchesFilters(e,filters,ratings)).sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id));
 if(!words.length){
  if(!Object.values(filters).some(v=>v!==undefined))return [];
  const days=new Map<string,Entry[]>();
  for(const e of filtered)days.set(e.date,[...(days.get(e.date)||[]),e]);
  const groups=mode==='days'?[...days].map(([date,entries])=>({date,entries})):filtered.map(e=>({date:e.date,entries:[e]}));
  if(!filters.kind&&!filters.category&&!filters.currency&&filters.min===undefined&&filters.max===undefined){
   for(const {day,rating} of Object.values(ratings)){
    if(rating&&!days.has(day)&&rated(ratings,day,filters.rating)&&(!filters.from||day>=filters.from)&&(!filters.to||day<=filters.to))groups.push({date:day,entries:[]});
   }
  }
  return groups.sort((a,b)=>b.date.localeCompare(a.date));
 }
 const cache=new Map<Entry,string>();
 const text=(e:Entry)=>{if(!cache.has(e))cache.set(e,searchableText(e).normalize('NFKC').toLowerCase());return cache.get(e)!};
 if(mode==='entries')return filtered.filter(e=>words.every(w=>text(e).includes(w))).map(e=>({date:e.date,entries:[e]}));
 const days=new Map<string,Entry[]>();
 for(const e of filtered)days.set(e.date,[...(days.get(e.date)||[]),e]);
 return [...days].flatMap(([date,es])=>words.every(w=>es.some(e=>text(e).includes(w)))?[{date,entries:es.filter(e=>words.some(w=>text(e).includes(w)))}]:[]);
}
