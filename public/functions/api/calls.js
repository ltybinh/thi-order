const J=(d,s=200)=>new Response(JSON.stringify(d),{status:s,headers:{"content-type":"application/json","cache-control":"no-store"}});
const staff=(r,e)=>!!e.STAFF_PIN&&r.headers.get("x-pin")===e.STAFF_PIN;
const body=async r=>{try{return await r.json()}catch(e){return null}};
const cleanTable=v=>String(v||"").replace(/[^0-9A-Za-z]/g,"").slice(0,4);

export async function onRequestPost({request,env}){
  const b=await body(request);if(!b)return J({error:"bad"},400);
  const table=cleanTable(b.table);if(!table)return J({error:"bad"},400);
  const t=Date.now();
  const c=await env.DB.prepare("SELECT COUNT(*) AS n FROM calls WHERE table_no=? AND t>?").bind(table,t-60000).first();
  if(c&&c.n>=3)return J({error:"too_many"},429);
  await env.DB.prepare("INSERT INTO calls(table_no,done,t) VALUES(?,0,?)").bind(table,t).run();
  return J({ok:true});
}

export async function onRequestGet({request,env}){
  if(!staff(request,env))return J({error:"pin"},401);
  const r=await env.DB.prepare("SELECT id,table_no,t FROM calls WHERE done=0 ORDER BY t ASC LIMIT 50").all();
  return J(r.results.map(c=>({id:c.id,table:c.table_no,t:c.t})));
}

export async function onRequestPatch({request,env}){
  if(!staff(request,env))return J({error:"pin"},401);
  const b=await body(request);if(!b)return J({error:"bad"},400);
  await env.DB.prepare("UPDATE calls SET done=1 WHERE id=?").bind(Number(b.id)).run();
  return J({ok:true});
}
