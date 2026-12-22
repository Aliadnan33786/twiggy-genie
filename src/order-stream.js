import { setTimeout as sleep } from 'node:timers/promises';

// One connection covers the normal 42-second simulation and stays far
// below the Node function time limit. Only short, independent reads run
// at each tick; neither a transaction nor a checked-out DB connection is held.
const maxStreamMs=52000;
const tickMs=2000;
const heartbeatMs=10000;
const terminal=new Set(['DELIVERED','CANCELLED']);

export async function streamOrderStatus(res,{first,read,authorized}) {
  const controller=new AbortController();
  const {signal}=controller;
  const closed=()=>controller.abort();
  const writable=()=>!signal.aborted&&!res.writableEnded&&!res.destroyed;
  const write=(type,payload)=>{
    if(writable())res.write('event: '+type+'\ndata: '+JSON.stringify(payload)+'\n\n');
  };
  const finish=(reason)=>{
    if(writable()){
      write('end',{reason});
      res.end();
    }
    controller.abort();
  };
  let lastStatus=first.status;
  let lastHeartbeat=Date.now();
  res.once('close',closed);
  res.once('error',closed);
  const deadline=setTimeout(()=>finish('reconnect'),maxStreamMs);
  try {
    if(!writable())return;
    res.status(200).set({
      'Content-Type':'text/event-stream; charset=utf-8',
      'Cache-Control':'no-store, no-transform',
      'X-Accel-Buffering':'no',
    });
    res.flushHeaders?.();
    res.write('retry: 2500\n\n');
    write('status',{order_id:first.id,status:first.status});
    if(terminal.has(first.status))return finish('terminal');
    while(writable()){
      await sleep(tickMs,undefined,{signal});
      if(!writable())return;
      const order=await read();
      if(!writable())return;
      if(!order||order.id!==first.id)return finish('unavailable');
      if(order.status!==lastStatus){
        // Revalidate session ownership before sending another authenticated
        // snapshot, so an expired/logout token cannot keep fetching updates.
        if(!await authorized())return finish('session-ended');
        if(!writable())return;
        lastStatus=order.status;
        write('status',{order_id:order.id,status:order.status});
        if(terminal.has(order.status))return finish('terminal');
      }
      if(Date.now()-lastHeartbeat>=heartbeatMs&&writable()){
        res.write(': keepalive\n\n');
        lastHeartbeat=Date.now();
      }
    }
  } catch {
    if(writable())finish('unavailable');
  } finally {
    clearTimeout(deadline);
    res.removeListener('close',closed);
    res.removeListener('error',closed);
  }
}
