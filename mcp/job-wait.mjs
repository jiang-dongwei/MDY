// Desktop-only wakeups. The relay still leases one job at a time to its bridge;
// disconnected observers never cancel, acknowledge, or replay a job.
export function jobWaiters(limit=32){
 const waiting=new Map();
 return {
  wait(key,res,ms){
   if(waiting.size>=limit||res.destroyed)return Promise.resolve();
   return new Promise(resolve=>{
    const timer=setTimeout(finish,ms),token=Symbol();
    function finish(){clearTimeout(timer);waiting.delete(token);res.off('close',finish);resolve();}
    waiting.set(token,{key,finish});res.once('close',finish);
   });
  },
  wake(key){for(const row of waiting.values())if(row.key===key)row.finish();}
 };
}