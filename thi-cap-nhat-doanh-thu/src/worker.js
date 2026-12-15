const J=(d,s=200)=>new Response(JSON.stringify(d),{status:s,headers:{"content-type":"application/json","cache-control":"no-store"}});
const staff=(r,e)=>{const p=String(e.STAFF_PIN==null?"":e.STAFF_PIN).trim();return p!==""&&String(r.headers.get("x-pin")||"").trim()===p};
const body=async r=>{try{return await r.json()}catch(e){return null}};
const cleanTable=v=>String(v||"").replace(/[^0-9A-Za-z]/g,"").slice(0,4);

async function orders(request,env){
  const m=request.method;
  if(m==="POST"){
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
  if(!staff(request,env))return J({error:"pin"},401);
  if(m==="GET"){
    const r=await env.DB.prepare("SELECT id,table_no,items,note,total,status,t FROM orders WHERE t>? ORDER BY t DESC LIMIT 100")
      .bind(Date.now()-36*3600*1000).all();
    return J(r.results.map(o=>({id:o.id,table:o.table_no,items:JSON.parse(o.items),note:o.note,total:o.total,status:o.status,t:o.t})));
  }
  if(m==="PATCH"){
    const b=await body(request);
    if(!b||!["new","making","done","served"].includes(b.status))return J({error:"bad"},400);
    await env.DB.prepare("UPDATE orders SET status=? WHERE id=?").bind(b.status,Number(b.id)).run();
    return J({ok:true});
  }
  return J({error:"method"},405);
}

async function calls(request,env){
  const m=request.method;
  if(m==="POST"){
    const b=await body(request);if(!b)return J({error:"bad"},400);
    const table=cleanTable(b.table);if(!table)return J({error:"bad"},400);
    const t=Date.now();
    const c=await env.DB.prepare("SELECT COUNT(*) AS n FROM calls WHERE table_no=? AND t>?").bind(table,t-60000).first();
    if(c&&c.n>=3)return J({error:"too_many"},429);
    await env.DB.prepare("INSERT INTO calls(table_no,done,t) VALUES(?,0,?)").bind(table,t).run();
    return J({ok:true});
  }
  if(!staff(request,env))return J({error:"pin"},401);
  if(m==="GET"){
    const r=await env.DB.prepare("SELECT id,table_no,t FROM calls WHERE done=0 ORDER BY t ASC LIMIT 50").all();
    return J(r.results.map(c=>({id:c.id,table:c.table_no,t:c.t})));
  }
  if(m==="PATCH"){
    const b=await body(request);if(!b)return J({error:"bad"},400);
    await env.DB.prepare("UPDATE calls SET done=1 WHERE id=?").bind(Number(b.id)).run();
    return J({ok:true});
  }
  return J({error:"method"},405);
}

async function stats(request,env){
  if(request.method!=="GET")return J({error:"method"},405);
  if(!staff(request,env))return J({error:"pin"},401);
  const OFF=7*3600000;
  let day=new URL(request.url).searchParams.get("day")||"";
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day))day=new Date(Date.now()+OFF).toISOString().slice(0,10);
  const [y,m,d]=day.split("-").map(Number);
  const start=Date.UTC(y,m-1,d)-OFF,end=start+86400000;
  const r=await env.DB.prepare("SELECT items,total,t FROM orders WHERE t>=? AND t<? LIMIT 3000").bind(start,end).all();
  let revenue=0;const per={},hours=new Array(24).fill(0);
  r.results.forEach(o=>{
    revenue+=o.total||0;
    hours[new Date(o.t+OFF).getUTCHours()]++;
    let its=[];try{its=JSON.parse(o.items)}catch(e){}
    its.forEach(i=>{const x=per[i.n]||(per[i.n]={n:i.n,q:0,rev:0});x.q+=i.q;x.rev+=i.q*i.p});
  });
  const top=Object.values(per).sort((a,b)=>b.q-a.q).slice(0,10);
  return J({day,orders:r.results.length,revenue,top,hours});
}

export default {
  async fetch(request,env){
    const p=new URL(request.url).pathname;
    try{
      if(p==="/api/orders")return await orders(request,env);
      if(p==="/api/calls")return await calls(request,env);
      if(p==="/api/stats")return await stats(request,env);
    }catch(e){return J({error:"server"},500)}
    return env.ASSETS.fetch(request);
  }
};
