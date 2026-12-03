/* Local chart primitives. Every mark is sized from the same rows used for its detail view. */
const nf = new Intl.NumberFormat("en-LK");
const pct = (n,d) => d ? (100*n/d).toLocaleString("en-LK",{maximumFractionDigits:1})+"%" : "—";
const colours=["#177b59","#d9a43c","#6599a7","#8a74ad","#9b7056","#697e5f"];
export function element(tag,cls,text){
  const e=document.createElement(tag);
  if(cls)e.className=cls;
  if(text!==undefined)e.textContent=text;
  return e;
}
function button(cls,text,fn){
  const e=element("button",cls,text);e.type="button";e.onclick=fn;return e;
}
function groupBy(rows,key){
  const groups=new Map();
  for(const row of rows){const name=key(row)||"Unreported";if(!groups.has(name))groups.set(name,[]);groups.get(name).push(row)}
  return groups;
}
function panel(title,caption){
  const box=element("section","viz-card");
  const head=element("header","viz-head");
  head.append(element("h2","",title),element("p","",caption));box.append(head);return box;
}
function options(values,chosen,fn){
  const sel=element("select","viz-select");sel.setAttribute("aria-label",values.label);
  for(const [key,label] of values.items)sel.add(new Option(label,key));
  sel.value=chosen;sel.onchange=()=>fn(sel.value);return sel;
}
function track(fraction,colour){
  const bar=element("span","viz-track"),ink=element("i","viz-ink");
  ink.style.width=Math.min(100,Math.max(0,fraction*100))+"%";ink.style.backgroundColor=colour;
  bar.append(ink);bar.setAttribute("aria-hidden","true");return bar;
}
function rankList(items,unit,onSelect){
  const wrap=element("div","viz-ranks");
  const sorted=[...items].sort((a,b)=>b.value-a.value||a.name.localeCompare(b.name));
  const max=sorted[0]?.value||1;
  for(const [i,item] of sorted.entries()){
    const row=onSelect?button("viz-rank","",()=>onSelect(item)):element("div","viz-rank");
    row.append(element("span","viz-rank-name",item.name),element("b","viz-rank-value",nf.format(item.value)),track(item.value/max,item.colour||colours[0]));
    row.style.setProperty("--order",Math.min(i,6));
    row.title=item.name+" · "+nf.format(item.value)+" "+unit;
    wrap.append(row);
  }
  if(!sorted.length)wrap.append(element("p","empty","No reported values in this selection."));
  return wrap;
}
function fieldOutcome(rows,inspect){
  const box=panel("Fieldwork completion","Share of selected programmes with completed fieldwork.");
  box.classList.add("viz-feature");
  const groups=groupBy(rows,p=>p.statuses["Field Programme"]);
  const done=groups.get("Completed")?.length||0;
  const layout=element("div","viz-outcome");
  const dial=element("div","viz-dial");dial.setAttribute("aria-hidden","true");
  const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg");svg.setAttribute("viewBox","0 0 120 120");
  function circle(cls){const c=document.createElementNS(ns,"circle");c.setAttribute("cx","60");c.setAttribute("cy","60");c.setAttribute("r","50");c.setAttribute("class",cls);return c}
  const arc=circle("dial-value");arc.setAttribute("pathLength","100");arc.style.strokeDasharray=(rows.length?100*done/rows.length:0)+" 100";
  svg.append(circle("dial-base"),arc);dial.append(svg,element("strong","",pct(done,rows.length)));
  const body=element("div","viz-outcome-body");body.append(element("h3","",nf.format(done)+" of "+nf.format(rows.length)+" complete"));
  for(const [state,records] of [...groups].sort((a,b)=>b[1].length-a[1].length)){
    const b=button("outcome-key","",()=>inspect(state+" field programmes",records));
    b.append(element("span","",state),element("b","",nf.format(records.length)));body.append(b);
  }
  layout.append(dial,body);box.append(layout);return box;
}
function stageChart(rows,stages,inspect){
  const box=panel("Workflow status","Bar labels count programmes. The percentage at right shows the share completed.");
  const palette={"Completed":"#187857","In Progress":"#d39c36","Not Completed":"#56889c","Unreported":"#e4eae5"};
  const observed=new Set(rows.flatMap(p=>stages.map(s=>p.statuses[s]||"Unreported")));
  const order=["Completed","In Progress","Not Completed",...[...observed].filter(s=>!(s in palette)).sort(),"Unreported"];
  const keys=order.filter(s=>observed.has(s)).map((s,i)=>[s,palette[s]||colours[i%colours.length]]);
  const legend=element("div","viz-legend");
  keys.forEach(([name,c])=>{const k=element("span"),dot=element("i");dot.style.background=c;k.append(dot,document.createTextNode(name));legend.append(k)});
  box.append(legend);
  const body=element("div","viz-stages");box.append(body);
  for(const s of stages){
    const sets=keys.map(()=>[]);
    for(const p of rows){const v=p.statuses[s]||"Unreported";sets[keys.findIndex(([state])=>state===v)].push(p)}
    const r=element("div","viz-stage");
    const label=button("viz-stage-name",s,()=>inspect(s+" · all selected records",rows));r.append(label);
    const bar=element("div","viz-stack");
    sets.forEach((set,i)=>{if(!set.length)return;
      const desc=s+" · "+keys[i][0]+" · "+set.length+" of "+rows.length;
      const mark=button("viz-mark",set.length/rows.length>=.08?String(set.length):"",()=>inspect(desc,set));
      mark.style.flexGrow=set.length;mark.style.background=keys[i][1];mark.dataset.tone=keys[i][0];mark.title=desc;mark.setAttribute("aria-label",desc);bar.append(mark)
    });
    r.append(bar,element("b","viz-stage-rate",pct(rows.filter(p=>p.statuses[s]==="Completed").length,rows.length)));body.append(r)
  }
  return box;
}
function districtChart(rows,inspect){
  const box=panel("Questionnaires by location","Recorded counts by district or agricultural region.");
  const body=element("div");let mode="volume";
  const menu=options({label:"Location measure",items:[["volume","Questionnaires"],["missing","Missing counts"]]},mode,v=>{mode=v;draw()});
  box.firstChild.append(menu);box.append(body);
  function draw(){
    const items=[];
    for(const [name,rs] of groupBy(rows,p=>p.district)){
      const set=rs.filter(p=>mode==="missing"?p.questionnaires==null:p.questionnaires!=null);
      if(set.length)items.push({name,rows:set,value:mode==="missing"?set.length:set.reduce((n,r)=>n+r.questionnaires,0),colour:mode==="missing"?colours[1]:colours[0]});
    }
    items.sort((a,b)=>b.value-a.value||a.name.localeCompare(b.name));
    box.querySelector("header p").textContent=mode==="volume"?"Locations ranked by recorded questionnaires. Blank counts are excluded.":"Locations ranked by programme rows with an unreported count.";
    const unit=mode==="missing"?"records":"questionnaires";
    body.replaceChildren(rankList(items,unit,item=>inspect(item.name+" · "+unit,item.rows)));

  }
  draw();return box;
}
function cropChart(rows,inspect){
  const box=panel("Crop coverage","Programme records by source crop category.");
  const items=[...groupBy(rows,p=>p.category)].sort((a,b)=>b[1].length-a[1].length);
  const band=element("div","viz-crop-band"),legend=element("div","viz-crop-list");
  items.forEach(([name,rs],i)=>{
    const c=colours[i%colours.length],fn=()=>inspect(name+" · programme records",rs);
    const mark=button("","",fn);mark.style.flexGrow=rs.length;mark.style.background=c;mark.title=name+" · "+rs.length;mark.setAttribute("aria-label",mark.title);band.append(mark);
    const b=button("viz-crop-key","",fn),dot=element("i");dot.style.background=c;
    b.append(dot,element("span","",name),element("b","",String(rs.length)),element("small","",pct(rs.length,rows.length)));legend.append(b)
  });
  box.append(band,legend);return box;
}
export function renderInsights(host,rows,stages,inspect){
  if(!rows.length){host.append(element("p","viz-empty","No programme records match this selection."));return}
  const top=element("div","viz-grid");top.append(stageChart(rows,stages,inspect),fieldOutcome(rows,inspect));
  const lower=element("div","viz-grid");lower.append(districtChart(rows,inspect),cropChart(rows,inspect));
  host.append(top,lower);
}
export function renderReportVisual(host,report,kind){
  if(!report.rows.length)return;
  const index=report.columns.findIndex(c=>["Programmes","Questionnaires","Target","Days past finish","Recorded rooms"].includes(c));
  if(index<0)return;
  const label=report.columns[index],groupIndex=kind==="delay"?2:0;
  const measure=kind==="delay"?"Maximum days past finish":label;
  const groups=groupBy(report.rows,r=>r[groupIndex]);
  const items=[];
  for(const [name,rs] of groups){
    const nums=rs.map(r=>r[index]).filter(v=>typeof v==="number"&&Number.isFinite(v));
    if(nums.length)items.push({name:String(name),value:kind==="delay"?Math.max(...nums):nums.reduce((a,b)=>a+b,0)});
  }
  if(!items.length)return;
  const ranked=items.sort((a,b)=>b.value-a.value||a.name.localeCompare(b.name));
  const chart=panel(measure+" by "+report.columns[groupIndex].toLowerCase(),items.length+" reported groups, ranked by value.");
  chart.classList.add("report-viz");chart.append(rankList(ranked,measure));host.append(chart)
}
