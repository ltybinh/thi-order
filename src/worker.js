const J=(d,s=200)=>new Response(JSON.stringify(d),{status:s,headers:{"content-type":"application/json","cache-control":"no-store"}});
const staff=(r,e)=>{const p=String(e.STAFF_PIN==null?"":e.STAFF_PIN).trim();return p!==""&&String(r.headers.get("x-pin")||"").trim()===p};
const body=async r=>{try{return await r.json()}catch(e){return null}};
async function who(r){
  const ip=r.headers.get("cf-connecting-ip")||"x";
  const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(ip+"thi"));
  return [...new Uint8Array(d)].slice(0,4).map(x=>x.toString(16).padStart(2,"0")).join("");
}
const cleanTable=v=>String(v||"").replace(/[^0-9A-Za-z]/g,"").slice(0,4);

async function orders(request,env){
  const m=request.method;
  if(m==="POST"){
    const b=await body(request);if(!b)return J({error:"bad"},400);
    const table=await who(request);
    const items=(Array.isArray(b.items)?b.items.slice(0,40):[]).map(i=>{
      const x=i.x?1:0,p=Number(i.p)||0;
      return {
        n:String(i.n||"").slice(0,60),s:String(i.s||"").slice(0,12),
        q:Math.min(Math.max(parseInt(i.q)||0,0),50),
        p:x?Math.max(Math.min(p,1000),-1000):Math.max(p,0),
        x:x||undefined,
        t:(Array.isArray(i.t)?i.t.slice(0,6):[]).map(y=>String(y).slice(0,30))
      };
    }).filter(i=>i.n&&i.q>0);
    if(!table||!items.length)return J({error:"bad"},400);
    const t=Date.now();
    const c=await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE table_no=? AND t>?").bind(table,t-600000).first();
    if(c&&c.n>=10)return J({error:"too_many"},429);
    const total=items.reduce((a,i)=>a+i.q*i.p,0);
    await env.DB.prepare("INSERT INTO orders(table_no,items,note,total,status,t) VALUES(?,?,?,?,?,?)")
      .bind(table,JSON.stringify(items),String(b.note||"").slice(0,700),total,"new",t).run();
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

const OFF=7*3600000,DAY=86400000;
const fmt=x=>{const z=new Date(x);return String(z.getUTCDate()).padStart(2,"0")+"/"+String(z.getUTCMonth()+1).padStart(2,"0")};
function span(range,day){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day))day=new Date(Date.now()+OFF).toISOString().slice(0,10);
  const [y,m,d]=day.split("-").map(Number);
  let a=Date.UTC(y,m-1,d),b=a+DAY,label;
  if(range==="week"){const dow=(new Date(a).getUTCDay()+6)%7;a-=dow*DAY;b=a+7*DAY;label=fmt(a)+" - "+fmt(b-DAY)+"/"+new Date(a).getUTCFullYear()}
  else if(range==="month"){a=Date.UTC(y,m-1,1);b=Date.UTC(y,m,1);label="Tháng "+m+"/"+y}
  else if(range==="year"){a=Date.UTC(y,0,1);b=Date.UTC(y+1,0,1);label="Năm "+y}
  else{range="day";label=fmt(a)+"/"+y}
  return {range,a,b,label,start:a-OFF,end:b-OFF};
}

async function stats(request,env){
  if(request.method!=="GET")return J({error:"method"},405);
  if(!staff(request,env))return J({error:"pin"},401);
  const u=new URL(request.url),sp=span(u.searchParams.get("range"),u.searchParams.get("day")||"");
  const r=await env.DB.prepare("SELECT items,total,t FROM orders WHERE t>=? AND t<? LIMIT 20000").bind(sp.start,sp.end).all();
  const n=sp.range==="day"?24:sp.range==="week"?7:sp.range==="year"?12:Math.round((sp.b-sp.a)/DAY);
  const series=Array.from({length:n},(_,i)=>({l:sp.range==="day"?i+"h":sp.range==="year"?"T"+(i+1):sp.range==="week"?fmt(sp.a+i*DAY):String(i+1),v:0}));
  let revenue=0;const per={};
  r.results.forEach(o=>{
    revenue+=o.total||0;
    const loc=o.t+OFF;
    const i=sp.range==="day"?new Date(loc).getUTCHours():sp.range==="year"?new Date(loc).getUTCMonth():Math.floor((loc-sp.a)/DAY);
    if(series[i])series[i].v+=o.total||0;
    let its=[];try{its=JSON.parse(o.items)}catch(e){}
    its.forEach(x=>{if(x.x)return;const p=per[x.n]||(per[x.n]={n:x.n,q:0,rev:0});p.q+=x.q;p.rev+=x.q*x.p});
  });
  let expense=0;
  try{const e=await env.DB.prepare("SELECT COALESCE(SUM(amount),0) AS s FROM expenses WHERE t>=? AND t<?").bind(sp.start,sp.end).first();expense=e?e.s:0}catch(e){}
  const top=Object.values(per).sort((x,y)=>y.q-x.q).slice(0,10);
  return J({label:sp.label,range:sp.range,orders:r.results.length,revenue,expense,series,top});
}

async function expenses(request,env){
  if(!staff(request,env))return J({error:"pin"},401);
  const m=request.method,u=new URL(request.url);
  if(m==="GET"){
    const sp=span(u.searchParams.get("range"),u.searchParams.get("day")||"");
    const r=await env.DB.prepare("SELECT id,note,amount,t FROM expenses WHERE t>=? AND t<? ORDER BY t DESC LIMIT 200").bind(sp.start,sp.end).all();
    return J(r.results);
  }
  const b=await body(request);if(!b)return J({error:"bad"},400);
  if(m==="POST"){
    const amount=Number(b.amount),note=String(b.note||"").slice(0,100);
    if(!note||!(amount>0)||amount>1e7)return J({error:"bad"},400);
    const sp=span("day",String(b.day||"")),now=Date.now();
    const t=now>=sp.start&&now<sp.end?now:sp.start+12*3600000;
    await env.DB.prepare("INSERT INTO expenses(note,amount,t) VALUES(?,?,?)").bind(note,amount,t).run();
    return J({ok:true});
  }
  if(m==="DELETE"){
    await env.DB.prepare("DELETE FROM expenses WHERE id=?").bind(Number(b.id)).run();
    return J({ok:true});
  }
  return J({error:"method"},405);
}

export default {
  async fetch(request,env){
    const p=new URL(request.url).pathname;
    try{
      if(p==="/api/orders")return await orders(request,env);
      if(p==="/api/calls")return await calls(request,env);
      if(p==="/api/stats")return await stats(request,env);
      if(p==="/api/expenses")return await expenses(request,env);
    }catch(e){return J({error:"server"},500)}
    return env.ASSETS.fetch(request);
  }
};
