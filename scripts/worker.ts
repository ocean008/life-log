import {configured,syncHevy} from '../lib/hevy';
import {db,meta,setMeta,sydney} from '../lib/store';
import {snapshot} from '../lib/backups';
let busy=false;
async function tick(){
 if(busy)return;
 busy=true;
 try{
  db();
  const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Australia/Sydney',hour:'2-digit',hourCycle:'h23'}).format());
  if(hour>=2&&!meta<{id:string}>('snapshot')?.id.startsWith(sydney())){
   try{await snapshot()}catch{setMeta('backupError','Snapshot failed. Retrying in five minutes.')}
  }
  const status=meta<{completed?:string;attempt?:string}>('hevyStatus');
  const last=Date.parse(status?.attempt||status?.completed||'')||0;
  if(configured()&&Date.now()-last>=3600000)await syncHevy();
 }catch{console.error('Worker check failed. Retrying automatically.')}finally{busy=false}
}
void tick();setInterval(tick,300000);
