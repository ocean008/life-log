import {acknowledge,restore,snapshot,unconfirmed,verify} from '../lib/backups';
async function main(){
 const [op,a,b]=process.argv.slice(2);
 switch(op){
  case 'list': console.log(JSON.stringify(unconfirmed()));break;
  case 'ack': acknowledge(a,b);break;
  case 'verify': console.log('Verified entries',verify(a).count);break;
  case 'restore': console.log('Restored entries',restore(a,b).count);break;
  case undefined:case 'snapshot':console.log(await snapshot());break;
  default:throw new Error('Unknown backup operation');
 }
}
main().catch(()=>{console.error('Backup operation failed. Check the private destination, integrity and available space.');process.exitCode=1});
