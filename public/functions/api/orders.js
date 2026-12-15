const J=(d,s=200)=>new Response(JSON.stringify(d),{status:s,headers:{"content-type":"application/json","cache-control":"no-store"}});
const staff=(r,e)=>!!e.STAFF_PIN&&r.headers.get("x-pin")===e.STAFF_PIN;
const body=async r=>{try{return await r.json()}catch(e){return null}};
const cleanTable=v=>String(v||"").replace(/[^0-9A-Za-z]/g,"").slice(0,4);

export async function onRequestPost({request,env}){
  const b=await body(request);if(!b)return J({error:"bad"},400);
  const table=cleanTable(b.table);
  const items=(Array.isArray(b.items)?b.items.slice(0,40):[]).map(i=>({
    n:String(i.n||"").slice(0,60),s:String(i.s||"").slice(0,12),
    q:Math.min(Math.max(parseInt(i.q)||0,0),50),p:Math.max(Number(i.p)||0,0)
  })).filter(i=>i.n&&i.q>0);
  if(!table||!items.length)return J({error:"bad"},400);
  const t=Date.now();
  const c=await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE table_no=? AND t>?").bind(table,t-600000).first();
  if(c&&c.n>=20)return J({error:"too_many"},429);
  const total=items.reduce((a,i)=>a+i.q*i.p,0);
  await env.DB.prepare("INSERT INTO orders(table_no,items,note,total,status,t) VALUES(?,?,?,?,?,?)")
    .bind(table,JSON.stringify(items),String(b.note||"").slice(0,300),total,"new",t).run();
  return J({ok:true});
}

export async function onRequestGet({request,env}){
  if(!staff(request,env))return J({error:"pin"},401);
  const r=await env.DB.prepare("SELECT id,table_no,items,note,total,status,t FROM orders WHERE t>? ORDER BY t DESC LIMIT 100")
    .bind(Date.now()-36*3600*1000).all();
  return J(r.results.map(o=>({id:o.id,table:o.table_no,items:JSON.parse(o.items),note:o.note,total:o.total,status:o.status,t:o.t})));
}

export async function onRequestPatch({request,env}){
  if(!staff(request,env))return J({error:"pin"},401);
  const b=await body(request);
  if(!b||!["new","making","done","served"].includes(b.status))return J({error:"bad"},400);
  await env.DB.prepare("UPDATE orders SET status=? WHERE id=?").bind(b.status,Number(b.id)).run();
  return J({ok:true});
}
