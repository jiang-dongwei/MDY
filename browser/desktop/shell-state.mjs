// Shell snapshots are plain data. Keep the last successful delivery per renderer.
export function shellStatePublisher(){
  const delivered=new WeakMap();
  return {
    send(state,recipients,{force=false}={}){
      const signature=JSON.stringify(state);
      for(const wc of recipients){
        if(!wc||wc.isDestroyed()||(!force&&delivered.get(wc)===signature))continue;
        wc.send('desk:state',state);
        delivered.set(wc,signature);
      }
    },
    reset(wc){delivered.delete(wc);}
  };
}