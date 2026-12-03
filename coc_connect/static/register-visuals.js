import {element} from "./visuals.js";

function card(title,basis){
  const box=element("section","viz-card register-viz");
  const head=element("header","viz-head");
  head.append(element("h2","",title),element("p","",basis));box.append(head);return box;
}
function tripMonths(rows,openRecord){
  const months=new Map();
  for(const r of rows)for(const key of ["planned","actual"]){
    const distinct=new Set((r.fields[key+"_dates"]||[]).map(d=>d.slice(0,7)));
    for(const month of distinct){
      if(!months.has(month))months.set(month,{planned:[],actual:[]});
      months.get(month)[key].push(r);
    }
  }
  if(!months.size)return;
  const box=card("Survey trips by month","Each trip counts once per month in each series. Select a bar to see its trips.");
  const legend=element("div","viz-legend");
  for(const [label,colour] of [["Planned","#4b8293"],["Actual","#167854"]]){
    const key=element("span"),dot=element("i");dot.style.background=colour;key.append(dot,label);legend.append(key)
  }
  const graph=element("div","trip-months"),details=element("div","month-detail");
  details.setAttribute("aria-live","polite");
  const max=Math.max(...[...months.values()].flatMap(m=>[m.planned.length,m.actual.length]));
  for(const [month,series] of [...months].sort(([a],[b])=>a.localeCompare(b))){
    const col=element("div","trip-month"),bars=element("div","trip-bars");
    const label=new Intl.DateTimeFormat("en-GB",{month:"short",year:"2-digit",timeZone:"UTC"}).format(new Date(month+"-01T00:00:00Z"));
    for(const key of ["planned","actual"]){
      const rs=series[key],b=element("button","trip-bar "+key);
      b.style.height=(rs.length/max*86)+"px";
      if(!rs.length)b.dataset.zero="true";
      b.append(element("span","",String(rs.length)));
      b.setAttribute("aria-label",label+" · "+key+" trips · "+rs.length);b.title=b.getAttribute("aria-label");
      b.onclick=()=>{details.replaceChildren(element("b","",label+" · "+key+" trips ("+rs.length+")"));for(const r of rs){const link=element("button","",r.label);link.onclick=()=>openRecord(r);details.append(link)}};
      bars.append(b)
    }
    col.append(bars,element("small","",label));graph.append(col)
  }
  box.append(legend,graph,details);return box;
}
export function registerVisual(rows,kind,openRecord){
  if(!rows.length)return;
  if(kind==="trip")return tripMonths(rows,openRecord);
  const config={
    sample:["Sample allocation by crop","Crops ranked by recorded target across detailed area allocations.","target",f=>f.crop],
    attendance:["Reported person-days","Historical attendance totals ranked by reported person-days. Verified attendance is shown separately.","reported_person_days",f=>f.officer],
    accommodation:["Recorded room capacity","Facilities ranked by recorded rooms. Availability is recorded separately.","recorded_rooms",(_,r)=>r.label],
    questionnaire:["Questionnaires by crop","Crops ranked by count across officer detail submissions. Subtotals and parallel summaries are excluded.","count",f=>f.crop]
  }[kind];
  if(!config)return;
  const [title,basis,field,group]=config,totals=new Map();
  function add(name,value){
    if(typeof value!=="number"||!Number.isFinite(value))return;
    name=name||"Unreported";totals.set(name,(totals.get(name)||0)+value);
  }
  for(const r of rows){const f=r.fields;
    if(kind==="sample"&&f.record_type!=="detail")continue;
    if(kind==="attendance"&&f.record_type!=="summary")continue;
    if(kind==="questionnaire"){if(f.record_type==="detail")for(const item of f.entries||[])add(item.crop,item.count)}
    else add(group(f,r),f[field]);
  }
  if(!totals.size)return;
  const sorted=[...totals].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])),box=card(title,basis),list=element("div","viz-ranks");
  box.append(list);
  for(const [name,n] of sorted){
    const row=element("div","viz-rank"),bar=element("span","viz-track"),ink=element("i","viz-ink");
    ink.style.width=(100*n/(sorted[0][1]||1))+"%";ink.style.background="#29785a";bar.append(ink);
    row.append(element("span","viz-rank-name",name),element("b","viz-rank-value",n.toLocaleString()),bar);list.append(row)
  }
  return box;
}
