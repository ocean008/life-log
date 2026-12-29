import { DatabaseSync } from 'node:sqlite';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { createHash,randomUUID } from 'node:crypto';

import type {Entry} from './types';
export const home=process.env.LIFELOG_HOME || join(homedir(),'Library','Application Support','LifeLog');
export const dbPath=join(home,'life.sqlite');
export const photos=join(home,'photos'), originals=join(home,'originals'), stage=join(home,'stage');
export const hash=(data:string|Buffer)=>createHash('sha256').update(data).digest('hex');
export function privateDir(dir:string){mkdirSync(dir,{recursive:true,mode:0o700});chmodSync(dir,0o700)}
export function atomic(path:string,data:Buffer|string){
 const tmp=path+'.'+randomUUID()+'.tmp';
 try{writeFileSync(tmp,data,{mode:0o600,flag:'wx',flush:true});renameSync(tmp,path)}finally{rmSync(tmp,{force:true})}
}
export class Problem extends Error {constructor(message:string,public status=400){super(message)}}
export class ChangeConflict extends Problem {
 constructor(message:string,public current:Entry){super(message,409)}
}
export function check(ok:unknown,msg:string,status=400):asserts ok{if(!ok)throw new Problem(msg,status)}
let connection:DatabaseSync|undefined;
export function db(){
 if(connection)return connection;
 [home,photos,originals].forEach(privateDir);
 const d=new DatabaseSync(dbPath);
 chmodSync(dbPath,0o600);
 d.exec(`PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS entries(id TEXT PRIMARY KEY, day TEXT NOT NULL, kind TEXT NOT NULL, doc TEXT NOT NULL CHECK(json_valid(doc)), fingerprint TEXT NOT NULL, capture TEXT UNIQUE);
 CREATE INDEX IF NOT EXISTS by_day ON entries(day,kind);
 CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS hevy(id TEXT PRIMARY KEY,doc TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS migrations(id TEXT PRIMARY KEY,completed TEXT NOT NULL,report TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS entry_changes(op_id TEXT PRIMARY KEY,entry_id TEXT NOT NULL REFERENCES entries(id),related_id TEXT REFERENCES entries(id),fingerprint TEXT NOT NULL);
 `); connection=d;return d;
}
export function transaction<T>(work:(d:DatabaseSync)=>T){
 const d=db();d.exec('BEGIN IMMEDIATE');
 try{const result=work(d);d.exec('COMMIT');return result}catch(e){d.exec('ROLLBACK');throw e}
}
export function meta<T=unknown>(key:string):T|null{
 const row=db().prepare('SELECT value FROM meta WHERE key=?').get(key);
 return row?JSON.parse(String(row.value)):null;
}
export function setMeta(key:string,value:unknown){db().prepare('INSERT OR REPLACE INTO meta VALUES (?,?)').run(key,JSON.stringify(value))}
export function sydney(dt=new Date()){return dt.toLocaleDateString('sv-SE',{timeZone:'Australia/Sydney'})}
export function validDay(day:string){
 return typeof day==='string'&&/^\d{4}-\d\d-\d\d$/.test(day)&&Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day;
}
const deletedField="json_extract(doc,'$.deletedAt')";
const activeRows=deletedField+' IS NULL';
const visibleRows='('+activeRows+' OR '+deletedField+' > ?)';
const trashCutoff=()=>new Date(Date.now()-30*24*60*60*1000).toISOString();
export function listEntries(from='0000-01-01',to='9999-12-31'):Entry[]{
 return db().prepare('SELECT doc FROM entries WHERE day BETWEEN ? AND ? AND '+activeRows+' ORDER BY day DESC,rowid DESC').all(from,to).map(r=>JSON.parse(String(r.doc)));
}
export function listEntriesWithTrash(from='0000-01-01',to='9999-12-31'):Entry[]{
 return db().prepare('SELECT doc FROM entries WHERE day BETWEEN ? AND ? AND '+visibleRows+' ORDER BY day DESC,rowid DESC').all(from,to,trashCutoff()).map(r=>JSON.parse(String(r.doc)));
}
export function photoName(n:string){return /^[a-zA-Z0-9_-]+\.(jpe?g|png|webp|gif|heic)$/i.test(n)}
export function readPhoto(name:string){
 check(photoName(name)&&db().prepare("SELECT 1 FROM entries WHERE json_extract(doc,'$.photo') = ? AND "+visibleRows+" LIMIT 1").get(name,trashCutoff())&&existsSync(join(photos,name)),'Photo unavailable',404);
 return readFileSync(join(photos,name));
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function field(v:unknown,max=300){check(typeof v==='string'&&v.length<=max,'Invalid or oversized text');return v}
function editableFields(id:string,input:Record<string,unknown>,current?:Entry){
 const {date,kind,text,kg,kcal,meal,direction,amount,currency,category}=input;
 check(typeof date==='string'&&validDay(date)&&date<=sydney(),'Choose today or an earlier date');
 const basicKind=kind==='meal'||kind==='money'||kind==='recap'||kind==='weight';
 const textKind=kind==='sleep'||kind==='exercise'||kind==='dream'||kind==='accomplishment'||kind==='note';
 check(basicKind||(current&&(textKind||kind==='balance')),'Unsupported entry type');
 check(!current||kind===current.kind,'Keep the original entry type');
 const entry:Entry={id,date,kind};
 if(text!==undefined)entry.text=field(text,100000);
 if(kind==='money'){
  check(direction==='income'||direction==='expense','Choose income or expense');
  check(currency==='AUD'||currency==='THB'||currency==='USD'||currency==='LAK','Choose a currency');
  const preserved=!!current?.source&&amount===current.amount;
  check(typeof amount==='number'&&(preserved||(amount>0&&amount<1e13&&Math.abs(Math.round(amount*100)/100-amount)<1e-7)),'Enter a positive amount with at most two decimal places');
  const label=field(category).trim();check(label,'Choose a category');
  Object.assign(entry,{direction,currency,amount,category:label});
 }else if(kind==='balance'){
  check(currency==='AUD'||currency==='THB'||currency==='USD'||currency==='LAK','Choose a currency');
  check(typeof amount==='number'&&Number.isFinite(amount),'Enter an amount');
  Object.assign(entry,{currency,amount});
 }else if(kind==='meal'){
  if(meal!==undefined)entry.meal=field(meal,80);
  if(kcal!==undefined){check(typeof kcal==='number'&&Number.isSafeInteger(kcal)&&kcal>=0&&kcal<100000,'Use whole, non-negative kcal');entry.kcal=kcal}
  check(entry.text?.trim()||entry.kcal!==undefined||entry.meal?.trim(),'Enter a meal');
 }else if(kind==='weight'){
  check(typeof kg==='number'&&kg>0&&(kg<=2000||(current?.source&&kg===current.kg)),'Enter weight in kilograms');entry.kg=kg;
 }else if(textKind){
  check(entry.text?.trim()||(current?.source&&entry.text===current.text),'Enter text');
 }else{
  check(entry.text?.trim()||current?.photo||input.photoData,'Write a recap or add a photo');
 }
 return entry;
}
const expired=(entry:Entry)=>!!entry.deletedAt&&entry.deletedAt<=trashCutoff();
function currentEntry(doc:unknown){
 const entry=JSON.parse(String(doc)) as Entry;
 check(!expired(entry),'This entry has expired from Recently Deleted',410);
 return entry;
}
function nextCoverTime(d:DatabaseSync,day:string){
 const row=d.prepare("SELECT MAX(json_extract(doc,'$.coverAt')) AS last FROM entries WHERE day=?").get(day);
 const last=typeof row?.last==='string'?Date.parse(row.last):0;
 return new Date(Math.max(Date.now(),last+1)).toISOString();
}
export async function capture(input:Record<string,unknown>){
 const {id,photoData,makeCover}=input;
 check(typeof id==='string'&&uuid.test(id),'Use a new UUID for this entry');
 check(makeCover===undefined||typeof makeCover==='boolean','Invalid cover option');
 const entry=editableFields(id,input);
 const {date,kind}=entry;
 let bytes:Buffer|undefined;
 if(kind==='recap'){
  if(photoData!==undefined){
   check(typeof photoData==='string'&&/^data:image\/jpeg;base64,(?:(?:[A-Za-z0-9+/]{4})+|(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=))$/.test(photoData),'Use a JPEG photo');
   bytes=Buffer.from(photoData.slice(23),'base64');
   check(bytes.length>0&&bytes.length<=50000,'Photo must be at most 50,000 bytes',413);
   try{
    const {default:sharp}=await import('sharp');
    const pic=sharp(bytes,{limitInputPixels:18000000,failOn:'error'});
    const m=await pic.metadata();check(m.format==='jpeg','Invalid JPEG');
    await pic.resize({width:16,height:16}).raw().toBuffer();
   }catch{throw new Problem('Photo could not be decoded')}
   entry.photo=hash(bytes)+'.jpg';
  }
 }
 if(input.createdAt!==undefined){
  const stamp=input.createdAt;
  check(typeof stamp==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(stamp)&&validDay(stamp.slice(0,10))&&Number.isFinite(Date.parse(stamp)),'Invalid capture time');
  entry.createdAt=new Date(stamp).toISOString();
 }
 check(!makeCover||entry.photo,'Add a photo to set a cover');
 // The creation fingerprint must continue to match captures queued before revisions.
 const fp=hash(JSON.stringify(makeCover?{...entry,makeCover}:entry));
 return transaction(d=>{
  const old=d.prepare('SELECT doc,fingerprint FROM entries WHERE id=?').get(id);
  if(old){check(old.fingerprint===fp,'This ID was already saved with other content',409);return currentEntry(old.doc)}
  entry.createdAt??=new Date().toISOString();
  entry.revision=0;
  if(makeCover)entry.coverAt=nextCoverTime(d,date);
  d.prepare('INSERT INTO entries VALUES (?,?,?,?,?,NULL)').run(id,date,kind,JSON.stringify(entry),fp);
  if(entry.photo&&bytes)atomic(join(photos,entry.photo),bytes);
  return entry;
 });
}

export function applyChange(input:Record<string,unknown>):{entry:Entry;related?:Entry}{
 const {opId,id,baseRevision,action,draft}=input;
 check(typeof opId==='string'&&uuid.test(opId),'Use a new UUID for this change');
 check(typeof id==='string'&&id.length>0&&id.length<=256,'Invalid entry ID');
 check(typeof baseRevision==='number'&&Number.isSafeInteger(baseRevision)&&baseRevision>=0,'Invalid entry revision');
 check(action==='edit'||action==='delete'||action==='restore'||action==='removePhoto'||action==='cover','Unknown change');
 let fields:Record<string,unknown>|undefined;
 if(action==='edit'){
  check(draft&&typeof draft==='object'&&!Array.isArray(draft),'Provide the edited entry');
  fields=draft as Record<string,unknown>;
  check(fields.photo===undefined&&fields.photoData===undefined,'Use the separate photo controls');
 }
 const editFields=fields&&Object.fromEntries(Object.entries(fields).sort(([a],[b])=>a.localeCompare(b)));
 const fingerprint=hash(JSON.stringify({id,baseRevision,action,draft:editFields}));

 return transaction(d=>{
  const row=d.prepare('SELECT doc FROM entries WHERE id=?').get(id);
  check(row,'Entry not found',404);
  const current=currentEntry(row.doc);
  check(current.kind!=='workout'&&!current.id.startsWith('hevy_'),'Hevy workouts can be edited in Hevy',403);
  const replay=d.prepare('SELECT fingerprint,related_id FROM entry_changes WHERE op_id=?').get(opId);
  if(replay){
   check(replay.fingerprint===fingerprint,'This change ID was already used',409);
   const detached=replay.related_id&&d.prepare('SELECT doc FROM entries WHERE id=?').get(replay.related_id);
   const related=detached?JSON.parse(String(detached.doc)) as Entry:undefined;
   return {entry:current,related:related&&!expired(related)?related:undefined};
  }
  const revision=current.revision??0;
  if(revision!==baseRevision)throw new ChangeConflict('This entry changed on another device',current);
  if(current.deletedAt&&action!=='restore')throw new ChangeConflict('Restore this entry before changing it',current);
  if(!current.deletedAt&&action==='restore')throw new ChangeConflict('This entry is already active',current);

  const updated=fields?{
   ...editableFields(id,fields,current),
   source:current.source,
   photo:current.photo,
   createdAt:current.createdAt,
   coverAt:current.coverAt,
  }:{...current};
  updated.revision=revision+1;
  const now=new Date().toISOString();
  let related:Entry|undefined;
  switch(action){
   case 'delete':
    updated.deletedAt=now;
    break;
   case 'restore':
    delete updated.deletedAt;
    break;
   case 'cover':
    check(current.photo,'This entry has no photo');
    updated.coverAt=nextCoverTime(d,current.date);
    break;
   case 'removePhoto': {
    check(current.photo,'This entry has no photo');
    if(current.kind==='recap'&&!current.text?.trim()){
     updated.deletedAt=now;
     break;
    }
    related={
     id:opId,date:current.date,kind:'recap',photo:current.photo,source:current.source,
     createdAt:current.createdAt,deletedAt:now,revision:0,
    };
    const doc=JSON.stringify(related);
    check(!d.prepare('SELECT 1 FROM entries WHERE id=?').get(opId),'This change ID is already an entry ID',409);
    d.prepare('INSERT INTO entries VALUES (?,?,?,?,?,NULL)').run(opId,related.date,related.kind,doc,hash(doc));
    delete updated.photo;
    delete updated.coverAt;
    break;
   }
  }
  const doc=JSON.stringify(updated);
  d.prepare('UPDATE entries SET day=?,kind=?,doc=? WHERE id=?').run(updated.date,updated.kind,doc,id);
  d.prepare('INSERT INTO entry_changes VALUES (?,?,?,?)').run(opId,id,related?.id??null,fingerprint);
  return {entry:JSON.parse(doc) as Entry,related};
 });
}
