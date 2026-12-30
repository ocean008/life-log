import {db,transaction,check,validDay,sydney} from './store';
import {ratingSchema,labels,type DayRating} from './rating';
const select="SELECT day,rating,revision,createdAt,updatedAt,json_extract(source,'$.origin') AS origin FROM day_ratings";
function init(){
 db().exec(ratingSchema+";CREATE TABLE IF NOT EXISTS rating_ops(id TEXT PRIMARY KEY,request TEXT NOT NULL)");
}
export function listRatings(from='0001-01-01',to='9999-12-31',active=false){
 init();
 return db().prepare(select+' WHERE day BETWEEN ? AND ?'+(active?' AND rating IS NOT NULL':'')+' ORDER BY day DESC').all(from,to) as DayRating[];
}
export function updateRating({day,rating,baseRevision,opId}:any){
 check(validDay(day)&&day>='0001-01-01'&&day<=sydney(),'Invalid day');
 check(rating===null||typeof rating==='string'&&Object.hasOwn(labels,rating),'Invalid rating');
 check(Number.isSafeInteger(baseRevision)&&baseRevision>=0&&typeof opId==='string'&&/^[a-f0-9-]{36}$/i.test(opId),'Invalid change');
 init();
 return transaction(d=>{
  const get=()=>d.prepare(select+' WHERE day=?').get(day) as DayRating|undefined;
  const current=get(),prior=d.prepare('SELECT request FROM rating_ops WHERE id=?').get(opId);
  const request=JSON.stringify([day,rating,baseRevision]);
  if(prior){check(prior.request===request,'Reused operation',409);return {current}}
  if((current?.revision??0)!==baseRevision)return {conflict:true,current:current??null};
  const now=new Date().toISOString();
  d.prepare('INSERT OR REPLACE INTO day_ratings VALUES(?,?,?,?,?,?)').run(day,rating,baseRevision+1,current?.createdAt??now,now,JSON.stringify({origin:'manual'}));
  d.prepare('INSERT INTO rating_ops VALUES(?,?)').run(opId,request);
  return {current:get()};
 });
}
