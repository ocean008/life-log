import {backup, DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {atomic,check,db,hash,home,meta,originals,photoName,photos,privateDir,setMeta,sydney} from './store';
export const snapshots=join(home,'snapshots');
type Manifest={created:string;files:Record<string,string>;count:number};
function refs(database:string) {
 const d=new DatabaseSync(database,{readOnly:true});
 try{
  check(d.prepare('PRAGMA integrity_check').get()?.integrity_check==='ok','Snapshot database failed integrity check');
  const files=d.prepare("SELECT DISTINCT json_extract(doc,'$.photo') AS name FROM entries WHERE json_extract(doc,'$.photo') IS NOT NULL").all().map(r=>String(r.name));
  const count=Number(d.prepare('SELECT COUNT(*) AS n FROM entries').get()?.n);
  const expected = new Map<string,string>();
  for (const row of d.prepare('SELECT report FROM migrations').all()) {
   const report = JSON.parse(String(row.report));
   for (const o of report.originals) expected.set('originals/'+o.archivedAs,o.sha256);
   for (const y of Object.values(report.years ?? {}) as {photoAnchors:{file:string;sha256:string}[]}[]) {
    for (const a of y.photoAnchors) expected.set('photos/'+a.file,a.sha256);
   }
  }
  for (const f of files) if (/^[a-f0-9]{64}\.jpg$/.test(f)) expected.set('photos/'+f,f.slice(0,64));
  const allPhotos = new Set(files);
  for (const path of expected.keys()) {
   if (path.startsWith('photos/')) allPhotos.add(path.slice('photos/'.length));
  }
  return {files:[...allPhotos],count,expected};
 }finally{d.close()}
}
export function verify(dir:string){
 const manifest:Manifest=JSON.parse(readFileSync(join(dir,'manifest.json'),'utf8'));
 for(const [name,digest] of Object.entries(manifest.files)){
  check(/^(life\.sqlite|(?:originals|photos)\/[^/]+)$/.test(name)&&!name.includes('..'),'Bad snapshot name');
  check(hash(readFileSync(join(dir,name)))===digest,'Backup checksum mismatch');
 }
 check(manifest.files['life.sqlite'],'Backup database missing');
 const {files,count,expected}=refs(join(dir,'life.sqlite'));
 for(const [name,digest] of expected)check(!!digest&&manifest.files[name]===digest,'Snapshot is incomplete');
 check(count===manifest.count&&files.every(f=>photoName(f)&&manifest.files['photos/'+f]),'Snapshot is incomplete');
 return manifest;
}
export async function snapshot(){
 db();privateDir(snapshots);
 const id=sydney()+'-'+Date.now(), tmp=join(snapshots,'.building-'+randomUUID());
 privateDir(tmp);
 try{
  const dest=join(tmp,'life.sqlite');
  await backup(db(),dest);
  const freeze=new DatabaseSync(dest);freeze.exec('PRAGMA journal_mode=DELETE');freeze.close();
  const {count,files}=refs(dest);
  const manifest:Manifest={created:new Date().toISOString(),count,files:{'life.sqlite':hash(readFileSync(dest))}};
  for(const [folder,src,names] of [['photos',photos,files],['originals',originals,readdirSync(originals)]] as const){
   privateDir(join(tmp,folder));
   for(const name of names){
    check(!name.includes('/')&&!name.includes('..')&&!name.startsWith('.')&&statSync(join(src,name)).isFile(),'Invalid archive member');
    const path=join(tmp,folder,name);
    copyFileSync(join(src,name),path);manifest.files[folder+'/'+name]=hash(readFileSync(path));
   }
  }
  atomic(join(tmp,'manifest.json'),JSON.stringify(manifest));
  verify(tmp);renameSync(tmp,join(snapshots,id));
  setMeta('snapshot',{id,created:manifest.created,count});
  setMeta('backupError',null);
  return id;
 }finally{rmSync(tmp,{recursive:true,force:true})}
}
export function restore(dir:string,target:string){
 check(!existsSync(target),'Restore destination must be new');
 const manifest=verify(dir);mkdirSync(target,{mode:0o700});
 for(const folder of ['photos','originals'])privateDir(join(target,folder));
 for(const name of [...Object.keys(manifest.files),'manifest.json'])copyFileSync(join(dir,name),join(target,name));
 return verify(target);
}
export function unconfirmed(){
 if(!existsSync(snapshots))return [];
 return readdirSync(snapshots).filter(n=>/^\d{4}-\d\d-\d\d-\d{13}$/.test(n)&&!meta('copied:'+n)).sort();
}
export function acknowledge(id:string,digest:string){
 check(unconfirmed().includes(id),'Unknown or already copied snapshot');
 const path=join(snapshots,id);check(hash(readFileSync(join(path,'manifest.json')))===digest,'Copy receipt mismatch');
 const completed=new Date().toISOString();setMeta('copied:'+id,completed);setMeta('lastCopy',{id,completed});
}
