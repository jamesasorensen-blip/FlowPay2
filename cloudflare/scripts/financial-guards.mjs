// Offline allowlist. No remote operations. Apply to the successor only.
import {guards} from './maintenance-guards.mjs';
const allowed = new Map([
  ['private_banking_sessions',['INSERT','UPDATE']],
  ['fp_core_record',['INSERT','UPDATE','DELETE']],
  ['fp_residual_workspace',['UPDATE']],
  ['fp_finance_request',['INSERT','UPDATE']],
  ['fp_finance_record',['INSERT','UPDATE']],
  ['fp_finance_event',['INSERT']]
]);
export const release = guards.filter(g=>allowed.get(g.table)?.includes(g.name.split('_').at(-1)));
export const retained = guards.filter(g=>!release.includes(g));
if(release.length!==11 || retained.length!==73)throw Error('Unexpected financial guard profile');
export function verifyFinancialGuards(rows){
  const actual=rows.filter(r=>r.type==='trigger'&&r.name.startsWith('maintenance_stop_'));
  if(actual.length!==73||!retained.every(g=>actual.some(r=>r.name===g.name&&r.sql===g.install))||
     rows.some(r=>r.live_leases!==0))throw Error('Invalid financial guard set or active lease');
}
if(import.meta.main){
  if(!['release','restore'].includes(process.argv[2]))throw Error('Specify release or restore');
  for(const g of release)console.log((process.argv[2]==='release'?g.release:g.install)+';');
}
