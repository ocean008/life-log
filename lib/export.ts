import {listRatings} from './day-store';
import {zipSync,strToU8} from 'fflate';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import {db,listEntries,check,validDay,photos,originals,photoName} from './store';
const scopes={journal:['recap'],money:['money','balance'],meals:['meal'],health:['weight','sleep','exercise','workout'],notes:['note','dream','accomplishment'],all:[]};
export function filtered(scope:string,from:string,to:string){
 check(Object.hasOwn(scopes,scope),'Unknown export filter');
 check((!from||validDay(from))&&(!to||validDay(to))&&(!from||!to||from<=to),'Invalid date range');
 const allowed:string[]=scopes[scope as keyof typeof scopes];
 const entries=listEntries(from||undefined,to||undefined).filter(e=>scope==='all'||allowed.includes(e.kind));
 if(scope==='journal')return entries.filter(e=>e.text!==undefined).map(({id,date,text,source,createdAt})=>({
  id,date,kind:'recap',text,createdAt,source:source&&{file:source.file,sheet:source.sheet,row:source.row,cells:source.cells}
 }));
 return entries;
}
export function exportZip(){
 const entries=listEntries();
 const files:Record<string,Uint8Array>={'entries.json':strToU8(JSON.stringify(entries)),'workouts.json':strToU8('['+db().prepare('SELECT doc FROM hevy').all().map(r=>r.doc).join(',')+']')};
 const ratings=listRatings(undefined,undefined,true);
 if(ratings.length)files['ratings.json']=strToU8(JSON.stringify(ratings));
 for(const e of entries)if(e.photo&&photoName(e.photo))files['photos/'+e.photo]=readFileSync(join(photos,e.photo));
 for(const row of db().prepare('SELECT * FROM migrations').all()){
  const report=JSON.parse(String(row.report));
  files['migration-'+row.id+'.json']=strToU8(String(row.report));
  for (const year of Object.values(report.years ?? {}) as {photoAnchors: {file: string}[]}[]) {
   for (const {file} of year.photoAnchors) {
    check(photoName(file),'Invalid archived photo');
    files['photos/'+file] ??= readFileSync(join(photos,file));
   }
  }
  for(const f of report.originals)files['originals/'+f.archivedAs]=readFileSync(join(originals,f.archivedAs));
 }
 return zipSync(files,{level:1});
}
