import {
  STAGE_COLOURS, colour, DAY, day, iso, dateLabel, monthLabel, monthStart, monthStarts,
  timelineExtent, makeLanes, visibleRows, makeDrafts, TRACK_HEIGHT, BAR_HEIGHT, BAR_INSET
} from "./planner-model.js";

const sessions=new Map(), views=new Map();
const sourceStatus=s=>s.status||(s.programme_id?"Unreported":"No linked status row");
const ns="http://www.w3.org/2000/svg";

function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n}
function btn(text,fn,cls=""){const b=el("button",cls,text);b.type="button";b.onclick=fn;return b}
function svg(tag,attrs){const n=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);return n}
function motion(n,frames,time=.22){
  if(!matchMedia("(prefers-reduced-motion:reduce)").matches&&window.Motion?.animate)
    window.Motion.animate(n,frames,{duration:time,ease:"easeOut"});
}
function drop(label,items,current,fn){
  const l=el("label","gp-select");l.append(el("span","",label));const s=el("select");
  s.setAttribute("aria-label",label);for(const [v,name] of items)s.add(new Option(name,v));
  s.value=current;s.onchange=()=>fn(s.value);l.append(s);return l
}
function csv(rows){
  const fields=["sheet","source","programme","crop","district","stage","kind","start","end","progress","status","issue"];
  const escape=v=>{let s=String(v??"");if(/^\s*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
  const blob=new Blob(["\ufeff"+[fields,...rows.map(r=>fields.map(f=>r[f]))].map(r=>r.map(escape).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"});
  const u=URL.createObjectURL(blob),a=el("a");a.href=u;a.download="COC-programme-schedule.csv";a.click();setTimeout(()=>URL.revokeObjectURL(u),1500)
}

export function renderPlanner(host,{segments=[],programmes=[],holidays=[],stages=Object.keys(STAGE_COLOURS),
  links=[],season="",freshness=null,workspaceKey="",canEdit=false,canExport=false,saveChanges,addDependency,historyFor,onVerify,correctActual}={}){
  const originals=new Map(segments.map(s=>[s.id,s])),byProgramme=new Map(programmes.map(p=>[p.id,p]));
  const draft=sessions.get(workspaceKey)||makeDrafts();sessions.set(workspaceKey,draft);
  const effective=s=>{
    const copy={...s,...draft.edits.get(s.id)};
    copy.delay=copy.kind==="planned" && copy.status && !["Completed","Cancelled","Not Applicable","Unreported"].includes(copy.status)
      ? Math.max(0,today-day(copy.end)) : 0;
    return copy;
  };
  const previous=views.get(workspaceKey)||{};
  let {mode="Comparison",group="district",zoom="Month",query="",stage="",state=""}=previous;
  let pixels=4,origin=0,final=0,months=[],initialized=false;
  let filtered=[],layout,raf=0,dragging=false,busy=false;
  const closed=new Set(previous.closed),holidayDays=new Map(holidays.map(h=>[h.date,h.label]));
  const root=el("section","gp"),kpis=el("div","gp-kpis"),board=el("section","gp-board");
  const tools=el("div","gp-tools"),modes=el("div","gp-modes"),zoomBar=el("div","gp-zooms"),filters=el("div","gp-filters");
  const legend=el("div","gp-colours"),recordLine=el("div","gp-meta"),counter=el("span"),feedback=el("span","gp-feedback");
  feedback.setAttribute("role","status");
  const scroll=el("div","gp-scroll"),strip=el("div","gp-strip"),header=el("div","gp-axis-head"),body=el("div","gp-body");
  scroll.tabIndex=0;scroll.setAttribute("aria-label","Programme timeline, scroll to explore dated activities");
  const monthTools=el("div","gp-month-tools");
  const monthSummary=el("span","gp-month-summary");
  monthSummary.setAttribute("aria-label","Activity ranges in the selected month");
  let monthTotals=new Map();
  const monthPicker=el("select");
  monthPicker.setAttribute("aria-label","Go to month");
  const previousMonth=btn("Previous month",()=>jumpMonth(-1));
  const nextMonth=btn("Next month",()=>jumpMonth(1));
  const monthItems=btn("Month activities",showMonthActivities);
  monthPicker.onchange=()=>goToMonth(Number(monthPicker.value));
  monthTools.append(previousMonth,monthPicker,nextMonth,monthSummary,monthItems);
  const monthDialog=el("dialog","gp-drawer gp-month-drawer");
  const drawer=el("dialog","gp-drawer"),tip=el("div","gp-tooltip"),print=el("div","gp-print");
  tip.hidden=true;tip.setAttribute("role","tooltip");tip.id="programme-activity-tooltip";
  const title=el("div","gp-title");title.append(el("h2","","Programme timeline"),el("span","gp-season",season));
  const top=el("div","gp-top");top.append(title,modes);
  root.append(kpis,board,drawer,monthDialog,tip,print);
  board.append(top,tools,filters,legend,recordLine,monthTools,scroll);
  strip.append(header,body);scroll.append(strip);host.replaceChildren(root);
  const today=day(new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Colombo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()));
  function kpi(label,value,note,tone){const k=el("div","gp-kpi "+tone);k.append(el("small","",label),el("strong","",value.toLocaleString()),el("span","",note));return k}
  function metrics(){
    const overdue=filtered.filter(s=>s.delay>0);
    kpis.replaceChildren(kpi("Programme records",programmes.length,"Season status register","forest"),
      kpi("Planned ranges",filtered.filter(s=>s.kind==="planned").length,"In current timeline view","blue"),
      kpi("Actual ranges",filtered.filter(s=>s.kind==="actual").length,"In current timeline view","teal"),
      kpi("Overdue ranges",overdue.length,"Linked, explicitly outstanding","amber"));
  }
  const modeButtons=[],zoomButtons=[];
  function segmented(values,active,container,list,set){
    for(const v of values){const b=btn(v,()=>{set(v);for(const x of list)x.setAttribute("aria-pressed",String(x===b))});b.setAttribute("aria-pressed",String(v===active));list.push(b);container.append(b)}
  }
  segmented(["Planned","Actual","Comparison"],mode,modes,modeButtons,v=>{mode=v;refresh()});
  segmented(["Day","Week","Month","Season"],zoom,zoomBar,zoomButtons,v=>{zoom=v;refresh(true)});
  const search=el("input","gp-search");search.type="search";search.value=query;search.placeholder="Search programme, crop, location…";search.setAttribute("aria-label","Search timeline");search.oninput=()=>{query=search.value.trim().toLowerCase();refresh(false,!!query)};
  const scrollDate=()=>origin+Math.round(scroll.scrollLeft/pixels);
  const clampDate=n=>Math.max(origin,Math.min(final,n));
  function scrollToDate(n){
    scroll.scrollLeft=(clampDate(n)-origin)*pixels;
    syncMonth();
    queued();
  }
  function syncMonth(){
    const date=clampDate(scrollDate());
    const current=monthStart(date);
    monthPicker.value=String(current);
    const counts=monthTotals.get(current);
    const description=(counts?.planned||0).toLocaleString("en-LK")+" planned · "+(counts?.actual||0).toLocaleString("en-LK")+" actual ranges";
    if(monthSummary.textContent!==description)monthSummary.textContent=description;
    const index=months.indexOf(current);
    previousMonth.disabled=index<=0;
    nextMonth.disabled=index<0||index===months.length-1;
    if(initialized&&views.has(workspaceKey))views.get(workspaceKey).date=date;
  }
  function goToMonth(date){
    if(zoom==="Season"){
      zoom="Month";
      for(const b of zoomButtons)b.setAttribute("aria-pressed",String(b.textContent===zoom));
      refresh(true);
    }
    scrollToDate(date);
  }
  function jumpMonth(offset){
    const index=months.indexOf(monthStart(clampDate(scrollDate())));
    const target=months[index+offset];
    if(target!==undefined)goToMonth(target);
  }
  tools.append(search,zoomBar,btn("Today",()=>{
    if(today<origin||today>final){feedback.textContent="Today is outside the displayed schedule.";return}
    goToMonth(monthStart(today));
  }));
  function fitCalendar(){
    const date=scrollDate();
    scaleAxis();
    scrollToDate(date);
  }
  const full=btn("Full screen",async()=>{
    if(document.fullscreenElement===root){await document.exitFullscreen();return}
    if(root.classList.contains("gp-focus")){setFocus(false);return}
    try{await root.requestFullscreen()}
    catch{setFocus(true)}
  });
  function setFocus(active){
    root.classList.toggle("gp-focus",active);
    full.textContent=active?"Exit full screen":"Full screen";
    fitCalendar();
  }
  tools.append(full);
  root.addEventListener("fullscreenchange",()=>{
    full.textContent=document.fullscreenElement===root?"Exit full screen":"Full screen";
    fitCalendar();
  });
  root.addEventListener("keydown",event=>{
    if(event.key==="Escape"&&root.classList.contains("gp-focus")&&!drawer.open&&!monthDialog.open){
      setFocus(false);full.focus();
    }
  });
  if(canExport)tools.append(btn("Export CSV",()=>csv(filtered)),btn("Print",printSchedule));
  const groupNames={district:"District / region",crop:"Crop",officer:"Officer",unit:"Organizational unit"};
  filters.append(drop("Group by",Object.entries(groupNames),group,v=>{group=v;closed.clear();refresh()}),
    drop("Stage",[["","All stages"],...stages.map(s=>[s,s])],stage,v=>{stage=v;refresh()}),
    drop("Status",[["","All statuses"],...Array.from(new Set(segments.map(sourceStatus))).sort().map(s=>[s,s])],state,v=>{state=v;refresh()}));
  const undo=btn("Undo",()=>{draft.step(true);refresh(true)}),redo=btn("Redo",()=>{draft.step(false);refresh(true)});
  const commit=btn("Save changes",async()=>{
    if(busy||!draft.edits.size)return;busy=true;refresh(true);
    try{const changes=[...draft.edits].map(([id,v])=>({id,...v}));const saved=await saveChanges(changes);
      for(const v of saved){const s=originals.get(v.id);Object.assign(s,{start:v.start,end:v.end,version:v.version})}
      draft.clear();refresh(true);feedback.textContent="Schedule changes saved.";
    }catch(e){feedback.textContent=e.message}finally{busy=false;buttons()}
  },"gp-primary");
  if(canEdit)filters.append(undo,redo,commit);
  function buttons(){undo.disabled=busy||!draft.undo.length;redo.disabled=busy||!draft.redo.length;commit.disabled=busy||!draft.edits.size;commit.textContent=draft.edits.size?"Save "+draft.edits.size+" change"+(draft.edits.size===1?"":"s"):"Save changes"}
  for(const s of stages){const k=btn(s,()=>{stage=stage===s?"":s;filters.querySelector('[aria-label="Stage"]').value=stage;refresh()},"gp-stage-key");k.style.setProperty("--stage",colour(s));legend.append(k)}
  recordLine.append(counter,el("span","gp-basis","Solid · planned   /   Striped · actual   /   ✓ completed   /   ! delayed   /   ⊘ blocked   /   ◆ milestone"),feedback);
  if(freshness)recordLine.append(el("span","gp-freshness","Source approved "+new Date(freshness).toLocaleDateString("en-GB",{timeZone:"Asia/Colombo"})));

  function refresh(keep=false,showFirstResult=false){
    const previousDate=initialized?scrollDate():previous.date;
    const y=scroll.scrollTop;
    feedback.textContent="";
    hideTip();
    const ranges=segments.map(effective);
    filtered=ranges.filter(s=>(mode==="Comparison"||s.kind===mode.toLowerCase())&&(!stage||s.stage===stage)&&(!state||sourceStatus(s)===state)&&(!query||[s.programme,s.crop,s.district,s.stage,s.officer,s.unit,s.sheet,s.source].join(" ").toLowerCase().includes(query)));
    layout=makeLanes(filtered,group,closed);
    ({origin,final}=timelineExtent(ranges,today));
    months=monthStarts(origin,final);
    monthTotals=new Map(months.map(month=>[month,{planned:0,actual:0}]));
    for(const range of filtered){
      const first=day(range.start),last=day(range.end);
      if(first===null||last===null)continue;
      for(let month=monthStart(first);month<=last;month=monthStart(month,1)){
        const tally=monthTotals.get(month);
        if(tally) tally[range.kind]++;
      }
    }
    monthPicker.replaceChildren(...months.map(n=>new Option(monthLabel(n),String(n))));
    body.style.height=Math.max(90,layout.height)+"px";metrics();buttons();
    counter.textContent=filtered.length.toLocaleString()+" activity ranges"+(draft.edits.size?" · "+draft.edits.size+" unsaved":"");
    legend.querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String(stage===b.textContent)));
    scaleAxis();
    initialized=true;
    views.set(workspaceKey,{mode,group,zoom,query,stage,state,closed:[...closed]});
    scroll.scrollTop=keep?y:0;
    const firstResult=showFirstResult?filtered.reduce((first,s)=>{
      const date=day(s.start);
      return date===null?first:Math.min(first,date);
    },Infinity):Infinity;
    scrollToDate(Number.isFinite(firstResult)?monthStart(firstResult):previousDate??origin);
    paint();
  }
  function leftCells(first,head=false){
    const label=el("div","gp-pinned");
    const source=first?.programme_id?byProgramme.get(first.programme_id)?.source:null;
    for(const text of head?["Programme / source","Crop","District / region"]:[source||((first?.sheet||"Office")+" · "+(first?.row??"entry")),[first?.crop,first?.irrigation].filter(Boolean).join(" · ")||"Unreported",first?.district||"Unreported"]){
      const cell=el("span","",text);cell.title=text;label.append(cell)
    }return label
  }
  function scaleAxis(){
    const left=parseFloat(getComputedStyle(root).getPropertyValue("--fixed"))||310;
    const span=final-origin+1;
    const viewport=Math.max(0,scroll.clientWidth-left);
    pixels=({Day:52,Week:17,Month:Math.max(28,Math.min(44,viewport/31)),Season:Math.max(2.8,viewport/span)})[zoom];
    root.dataset.zoom=zoom;
    const tail=zoom==="Season"?0:Math.max(0,viewport-(final-monthStart(final)+1)*pixels);
    strip.style.setProperty("--timeline",Math.max(span*pixels+tail,viewport)+"px");
    body.style.setProperty("--week",7*pixels+"px");
    body.style.setProperty("--day",pixels+"px");
    const originWeekday=(new Date(origin*DAY).getUTCDay()+6)%7;
    body.style.setProperty("--week-offset",(-originWeekday*pixels)+"px");
    const axis=el("div","gp-axis");header.replaceChildren(leftCells(null,true),axis);
    const step=zoom==="Day"||zoom==="Month"?1:zoom==="Week"?7:14;
    for(const month of months){
      const end=monthStart(month,1);
      const heading=el("span","gp-month");
      heading.append(el("strong","",monthLabel(month)));
      heading.style.left=(month-origin)*pixels+"px";
      heading.style.width=(end-month)*pixels+"px";
      axis.append(heading);
      for(let n=month;n<end;n+=step){
        const d=new Date(n*DAY);
        const tick=el("span","gp-tick",String(d.getUTCDate()));
        tick.title=dateLabel(n);
        tick.classList.toggle("weekend",d.getUTCDay()===0||d.getUTCDay()===6);
        if(n===today){tick.classList.add("current");tick.title="Today, "+tick.title}
        tick.style.left=(n-origin)*pixels+"px";
        tick.style.width=Math.min(step,end-n)*pixels+"px";
        axis.append(tick);
      }
    }
  }
  function paint(){
    if(dragging)return;
    const frag=document.createDocumentFragment(),pos=new Map();
    for(const row of visibleRows(layout.rows,Math.max(0,scroll.scrollTop-170),scroll.scrollTop+scroll.clientHeight+170)){
      const line=el("div","gp-row "+(row.type==="group"?"gp-group":"gp-programme"));line.style.top=row.top+"px";if(row.index%2)line.classList.add("alt");line.style.height=row.height+"px";
      if(row.type==="group"){
        const b=btn("",()=>{closed.has(row.name)?closed.delete(row.name):closed.add(row.name);refresh(true);motion(body,{opacity:[.75,1]},.16)},"gp-group-label");
        b.append(el("b","",row.name),el("small","",row.count+" programme row"+(row.count===1?"":"s")),el("span","",closed.has(row.name)?"Expand":"Collapse"));b.setAttribute("aria-expanded",String(!closed.has(row.name)));line.append(b);
      }else{
        const fixed=leftCells(row.first),lane=el("div","gp-lane");line.append(fixed,lane);
        const bnds=scroll.clientWidth;const low=scroll.scrollLeft-100,high=scroll.scrollLeft+bnds+100;
        for(const {s,level} of row.bars){
          const x=(day(s.start)-origin)*pixels,w=(day(s.end)-day(s.start)+1)*pixels;
          if(x+w<low||x>high)continue;
          const b=btn("",
            ()=>open(s),"gp-bar "+s.kind);b.dataset.segment=s.id;
          b.style.left=x+"px";b.style.width=Math.max(2,w-1)+"px";b.style.top=(BAR_INSET+level*TRACK_HEIGHT)+"px";b.style.setProperty("--stage",colour(s.stage));
          const status=sourceStatus(s);
          const symbol=s.milestone?"◆ ":status==="Blocked"?"⊘ ":s.delay>0?"! ":status==="Completed"?"✓ ":"";
          b.classList.toggle("milestone",!!s.milestone);b.classList.toggle("blocked",status==="Blocked");b.classList.toggle("late",s.delay>0);b.classList.toggle("changed",draft.edits.has(s.id));
          const desc=[s.stage,s.kind,s.crop,s.district,s.start+" to "+s.end,status,s.delay>0?s.delay+" days overdue":null,s.progress!=null?s.progress+"% measured":null].filter(Boolean).join(" · ");
          b.setAttribute("aria-label",desc);b.title=desc;
          if(s.progress!=null){const fill=el("i","gp-progress");fill.style.width=s.progress+"%";b.append(fill)}
          const caption=el("span","gp-caption",s.stage+(s.progress!=null?" "+s.progress+"%":""));
          if(w>=45) b.append(el("span","gp-bar-symbol",symbol),caption);
          else if(symbol) b.append(el("span","gp-bar-symbol",symbol));
          b.onpointerenter=()=>showTip(b,s);b.onpointerleave=hideTip;b.onfocus=()=>showTip(b,s);b.onblur=hideTip;
          if(s.kind==="planned"&&canEdit){for(const side of (s.milestone?[]:["start","end"])){const handle=el("i","gp-handle "+side);handle.dataset.side=side;b.append(handle)}drag(b,s,x,w)}
          if(s.kind==="planned" && s.baseline_start && s.baseline_end && (s.start!==s.baseline_start || s.end!==s.baseline_end)){
            const baseline=el("i","gp-baseline");
            baseline.style.left=(day(s.baseline_start)-origin)*pixels+"px";
            baseline.style.width=(day(s.baseline_end)-day(s.baseline_start)+1)*pixels+"px";
            baseline.style.top=(BAR_INSET+BAR_HEIGHT+level*TRACK_HEIGHT)+"px";lane.append(baseline);
          }
          lane.append(b);pos.set(s.id,{x:x+w,end:x,y:row.top+BAR_INSET+BAR_HEIGHT/2+level*TRACK_HEIGHT})
        }
      }
      frag.append(line)
    }
    const paths=svg("svg",{class:"gp-links",width:(final-origin+1)*pixels,height:Math.max(1,layout.height),"aria-hidden":"true"});
    for(const link of links){const a=pos.get(link.predecessor),b=pos.get(link.successor);if(!a||!b)continue;const mid=(a.x+b.end)/2;paths.append(svg("path",{d:"M"+a.x+" "+a.y+" H"+mid+" V"+b.y+" H"+b.end,fill:"none",stroke:"#526c61","stroke-dasharray":"3 2"}))}
    if(paths.childNodes.length)frag.append(paths);
    if(today>=origin&&today<=final){const line=el("div","gp-now");line.style.left="calc(var(--fixed) * 1px + "+(today-origin)*pixels+"px)";frag.append(line)}
    for(const [date,label] of holidayDays){const n=day(date);if(n>=origin&&n<=final){const h=el("div","gp-holiday");h.title=label;h.style.left="calc(var(--fixed) * 1px + "+(n-origin)*pixels+"px)";h.style.width=pixels+"px";frag.append(h)}}
    if(!layout.rows.length)frag.append(el("p","gp-empty","No activity ranges match the current selection."));
    body.replaceChildren(frag)
  }
  function queued(){if(!raf)raf=requestAnimationFrame(()=>{raf=0;paint()})}
  scroll.onscroll=()=>{hideTip();syncMonth();queued()};
  let lastWidth=0;const observer=new ResizeObserver(()=>{if(!root.isConnected){observer.disconnect();return}if(scroll.clientWidth!==lastWidth){lastWidth=scroll.clientWidth;fitCalendar()}});observer.observe(scroll);
  function hideTip(){tip.hidden=true}
  function showTip(b,s){
    if(drawer.open||monthDialog.open||dragging)return;tip.replaceChildren(el("b","",s.stage),el("span","",s.crop+" · "+s.district),el("span","",s.kind+" · "+dateLabel(day(s.start))+" – "+dateLabel(day(s.end))),el("span","",sourceStatus(s)+(s.progress!=null?" · "+s.progress+"% measured":"")));
    tip.hidden=false;const r=b.getBoundingClientRect();tip.style.left=Math.max(5,Math.min(innerWidth-tip.offsetWidth-8,r.left))+"px";tip.style.top=(r.bottom+tip.offsetHeight+9>innerHeight?r.top-tip.offsetHeight-6:r.bottom+6)+"px";
    b.setAttribute("aria-describedby",tip.id)
  }
  function drag(b,s,x,w){
    b.onpointerdown=e=>{
      if(busy||e.button!==0)return;hideTip();const initial=e.clientX,side=e.target.dataset.side,pointer=e.pointerId;
      let moved=false,from=day(s.start),to=day(s.end);
      b.setPointerCapture(pointer);
      b.onpointermove=ev=>{if(ev.pointerId!==pointer)return;const dx=ev.clientX-initial;
        if(!moved&&Math.abs(dx)<4)return;moved=dragging=true;
        const shift=Math.round(dx/pixels),a=day(s.start),z=day(s.end);
        from=side==="end"?a:side==="start"?Math.min(z,a+shift):a+shift;
        to=side==="start"?z:side==="end"?Math.max(a,z+shift):z+shift;
        if(s.milestone)from=to=a+shift;
        b.style.transform="translateX("+((from-a)*pixels)+"px)";b.style.width=Math.max(2,(to-from+1)*pixels-1)+"px"
      };
      const finish=ev=>{if(ev.pointerId!==pointer)return;b.onpointermove=b.onpointerup=b.onpointercancel=null;dragging=false;b.style.transform="";b.style.width=Math.max(2,w-1)+"px";
        if(b.hasPointerCapture(pointer))b.releasePointerCapture(pointer);
        if(moved&&ev.type==="pointerup"){b.addEventListener("click",ev=>ev.stopImmediatePropagation(),{capture:true,once:true});open(s,{start:iso(from),end:iso(to)})}
      };b.onpointerup=b.onpointercancel=finish
    }
  }
  function showMonthActivities(){
    hideTip();
    const from=monthStart(clampDate(scrollDate())),to=monthStart(from,1);
    const title=monthLabel(from)+" activities";
    const head=el("div","gp-drawer-head");
    head.append(el("h2","",title),btn("Close",()=>monthDialog.close()));
    const items=filtered.filter(s=>{
      const start=day(s.start),end=day(s.end);
      return start!==null&&end!==null&&start<to&&end>=from;
    }).sort((a,b)=>a.start.localeCompare(b.start)||(a.district||"").localeCompare(b.district||"")||a.stage.localeCompare(b.stage));
    const list=el("ul","gp-activity-list");
    for(const activity of items){
      const item=el("li"),show=btn("",()=>open(activity),"gp-activity-link");
      show.style.setProperty("--stage",colour(activity.stage));
      show.append(el("strong","",activity.stage),
        el("span","",[activity.crop,activity.district].filter(Boolean).join(" · ")),
        el("small","",dateLabel(day(activity.start))+" – "+dateLabel(day(activity.end))+" · "+activity.kind+" · "+sourceStatus(activity)
          +(activity.progress!=null?" · "+activity.progress+"% measured":"")));
      item.append(show);list.append(item);
    }
    monthDialog.setAttribute("aria-label",title);
    monthDialog.replaceChildren(head,el("p","",items.length?
      items.length.toLocaleString()+" activities in the current filters":"No activities match your filters this month."),list);
    monthDialog.showModal();
    motion(monthDialog,{x:[48,0],opacity:[.65,1]});
  }
  function actualEditor(range) {
    const form=el("form","gp-editor");
    form.append(el("h3","","Correct actual activity"));
    const fields={};
    for (const [key,label,type] of [
      ["start","Actual start date","date"], ["end","Actual end date","date"],
      ["progress","Measured progress (%)","number"], ["reason","Reason for correction","text"]
    ]) {
      const input=el("input");
      input.type=type;
      input.value=key==="reason"?"":range[key]??"";
      input.required=key!=="progress";
      fields[key]=input;
      const row=el("label","",label);
      row.append(input);
      form.append(row);
    }
    fields.progress.min=0;
    fields.progress.max=100;
    fields.reason.maxLength=2000;
    const save=el("button","gp-primary","Save actual correction");
    save.type="submit";
    const message=el("p","gp-feedback");
    message.setAttribute("role","status");
    form.append(save,message);
    form.onsubmit=async event=>{
      event.preventDefault();
      const {start,end,progress,reason}=fields;
      if(!reason.value.trim()||end.value<start.value||(range.milestone&&start.value!==end.value)){
        message.textContent="Check the dates and give a reason for the correction.";
        return;
      }
      save.disabled=true;
      try {
        const updated=await correctActual(range.id,{version:range.version,start:start.value,end:end.value,
          progress:progress.value===""?null:progress.valueAsNumber,reason:reason.value.trim()});
        Object.assign(originals.get(range.id),updated);
        drawer.close();
        refresh(true);
        feedback.textContent="Actual activity corrected.";
      } catch (error) {
        message.textContent=error.message;
      } finally {
        save.disabled=false;
      }
    };
    return form;
  }

  function open(s,preset=null){
    hideTip();drawer.replaceChildren();
    const top=el("div","gp-drawer-head");top.append(el("span","",s.kind==="planned"?"Planned activity":"Actual activity"),btn("Close",()=>drawer.close()));drawer.append(top,el("h2","",s.stage),el("p","",[s.crop,s.district,s.irrigation].filter(Boolean).join(" · ")));
    drawer.setAttribute("aria-label",s.stage+" details");
    const facts=el("dl","gp-facts"),related=links.filter(l=>l.predecessor===s.id||l.successor===s.id).map(l=>{const pred=l.successor===s.id,other=originals.get(pred?l.predecessor:l.successor);return (pred?"After ":"Before ")+(other?other.stage+" · "+other.source:"unavailable range")});
    for(const [l,v] of [["Programme",s.programme],["Schedule",s.start+" – "+s.end],["Status",sourceStatus(s)],["Source status",s.source_status],["Officer",s.officer||"Unreported"],["Organizational unit",s.unit||"Unreported"],["Measured progress",s.progress==null?"Unreported":s.progress+"%"],["Delay",s.delay>0?s.delay+" days":null],["Milestone",s.milestone?"Yes":null],["Dependencies",related.join("; ")||"None recorded"],["Approved baseline",s.kind==="planned"&&s.baseline_start?s.baseline_start+" – "+s.baseline_end:null],["Source",s.sheet+" · "+s.source],["Year basis",s.year_basis],["Verified date evidence",s.date_evidence],["Source crop",s.source_crop||s.raw_crop],["Review note",s.issue],["Remarks",s.remarks]]){
      if(v!=null)facts.append(el("dt","",l),el("dd","",v))
    }
    drawer.append(facts);
    if(onVerify&&s.programme_id)drawer.append(btn("Programme evidence",()=>{drawer.close();onVerify(s.programme_id)}));
    if(historyFor){const hist=el("div","gp-history");drawer.append(btn("View activity history",async()=>{try{const list=await historyFor(s.id);hist.replaceChildren(...(list.length?list.map(v=>el("p","",v.at+" · "+v.action+" · "+(v.reason||""))):[el("p","","No office amendments recorded.")]))}catch(e){hist.textContent=e.message}}),hist)}
    if(canEdit&&s.kind==="planned"&&s.programme_id&&addDependency){
      const candidates=segments.filter(p=>p.id!==s.id&&p.kind==="planned"&&p.programme_id===s.programme_id&&p.end<s.start&&!links.some(l=>l.predecessor===p.id&&l.successor===s.id));
      if(candidates.length){
        const field=drop("Predecessor",[["","Choose an earlier planned range"],...candidates.map(p=>[p.id,p.stage+" · "+p.end+" · "+p.source])],"",()=>{});
        const note=el("div","gp-feedback");
        const submit=btn("Add dependency",async()=>{
          const predecessor=field.querySelector("select").value;
          if(!predecessor){note.textContent="Choose a predecessor.";return}
          submit.disabled=true;
          try{const link={predecessor,successor:s.id};await addDependency(link);links.push(link);drawer.close();refresh(true);feedback.textContent="Dependency added."}
          catch(e){note.textContent=e.message}finally{submit.disabled=false}
        });
        const editor=el("div","gp-editor");editor.append(field,submit,note);drawer.append(editor)
      }
    }
    if(canEdit&&s.kind==="planned"){
      const form=el("form","gp-editor"),controls={};
      form.append(el("h3","","Reschedule planned activity"));
      for(const [k,label,type] of [["start","Start date","date"],["end","End date","date"],["reason","Reason for change","text"]]){
        const l=el("label","",label),input=el("input");input.type=type;input.required=true;input.value=preset?.[k]??draft.edits.get(s.id)?.[k]??s[k]??"";controls[k]=input;l.append(input);form.append(l)
      }
      const add=el("button","gp-primary","Stage change"),error=el("span","gp-feedback");add.type="submit";form.append(add,error);
      form.onsubmit=e=>{e.preventDefault();const change=Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v.value.trim()]));
        if(!change.reason||day(change.end)===null||day(change.start)===null||day(change.end)<day(change.start)||(s.milestone&&change.start!==change.end)){error.textContent="Check the dates, milestone duration and reason.";return}
        draft.set(originals.get(s.id),change);drawer.close();refresh(true);feedback.textContent="Change staged. Save when ready."
      };drawer.append(form)
    }
    if(correctActual&&s.kind==="actual")drawer.append(actualEditor(s));
    if(!drawer.open)drawer.showModal();motion(drawer,{x:[48,0],opacity:[.65,1]})
  }
  function printSchedule(){
    const t=el("table"),head=t.createTHead().insertRow();
    for(const k of ["Programme","Crop","Location","Stage","Basis","Start","Finish","Status","Source"])head.append(el("th","",k));
    const tbody=t.createTBody();for(const s of filtered){const r=tbody.insertRow();for(const v of [s.programme,s.crop,s.district,s.stage,s.kind,s.start,s.end,sourceStatus(s),s.sheet+" "+s.source])r.append(el("td","",v))}
    print.replaceChildren(el("h2","","Programme timeline · "+season),el("p","",mode+" · "+filtered.length+" ranges · "+dateLabel(today)+(draft.edits.size?" · Includes unsaved changes":"")),t);window.print()
  }
  refresh();motion(board,{opacity:[.55,1],y:[5,0]});for(const n of kpis.children)motion(n,{opacity:[.65,1],y:[6,0]},.32)
}
