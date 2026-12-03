const ns = "http://www.w3.org/2000/svg";
const number = new Intl.NumberFormat("en-LK");
const fraction = new Intl.NumberFormat("en-LK",{style:"percent",maximumFractionDigits:1});

const moduleMeta = {
  planner: {section:"Plan",description:"Schedule programme activities and compare recorded work with planned dates.",tone:"lime"},
  field: {section:"Fieldwork",description:"Review programme records, survey dates and field-trip assignments.",tone:"green"},
  approvals: {section:"Workflow",description:"Manage COC submissions, approvals and evidence by season.",tone:"mist",art:"sync"},
  cropcut: {section:"Field estimates",description:"Track Crop Cut sampling, vouchers, land factors and report sign-off.",tone:"gold",art:"samples"},
  progress: {section:"Delivery",description:"Find programmes by workflow stage and recorded status.",tone:"mist"},
  samples: {section:"Evidence",description:"Compare sample allocations and review questionnaire submissions.",tone:"gold"},
  officers: {section:"People",description:"Review assignments, participation and attendance evidence.",tone:"mist"},
  accommodation: {section:"Logistics",description:"Compare facilities, room capacity and verified availability.",tone:"clay"},
  reports: {section:"Analysis",description:"Compare groups, review report records and export the current selection.",tone:"mist"},
  sync: {section:"Data management",description:"Inspect workbook imports and resolve evidence from the source sheets.",tone:"green"},
  admin: {section:"Governance",description:"Manage access, workflow stages, seasons and audit records.",tone:"clay"}
};

const cropIds = {
  "paddy":"paddy","pumpkin":"pumpkin","pumpking":"pumpkin",
  "capsicum":"capsicum","capcicum":"capsicum","chilli":"chilli",
  "gren chilli":"green-chilli","green chilli":"green-chilli","potato":"potato",
  "brinjal":"brinjal","brinjol":"brinjal","cabbage":"cabbage","carrot":"carrot",
  "leeks":"leeks","pole bean":"pole-bean","tomato":"tomato","tommato":"tomato",
  "kurakkan":"kurakkan","maize":"maize","balck gram":"black-gram","black gram":"black-gram",
  "blackgram":"black-gram","black grame":"black-gram","cowpea":"cowpea",
  "green gram":"green-gram","ground nut":"groundnut","groundnut":"groundnut",
  "gingelly":"gingelly","gingerlly":"gingelly","red onion":"red-onion","big onion":"big-onion",
  "sweet potato":"sweet-potato","manioc":"manioc","beat root":"beetroot","beet root":"beetroot","beetroot":"beetroot"
};

function node(tag,css,text) {
  const element=document.createElement(tag);
  if(css)element.className=css;
  if(text!=null)element.textContent=text;
  return element;
}

function button(text,css,onClick) {
  const element=node("button",css,text);
  element.type="button";
  element.onclick=onClick;
  return element;
}

function illustration(file,id,css,viewBox) {
  const frame=document.createElementNS(ns,"svg");
  frame.setAttribute("viewBox",viewBox);
  frame.setAttribute("class",css);
  frame.setAttribute("aria-hidden","true");
  const reference=document.createElementNS(ns,"use");
  reference.setAttribute("href","/static/art/"+file+".svg#"+id);
  frame.append(reference);
  return frame;
}

export function cropArt(crop) {
  const key=String(crop||"").trim().toLowerCase().replace(/\s+\(?(irr|ir|rf)\)?$/,"").replace(/\s+/g," ");
  return illustration("crops",Object.hasOwn(cropIds,key)?cropIds[key]:"seedling","crop-art","0 0 56 52");
}

export function moduleArt(view) {
  return illustration("modules",moduleMeta[view]?.art || view,"module-art","0 0 120 96");
}

export function decoratePage(header,view,season,freshness) {
  if(view==="overview"){
    const top=node("p","landing-kicker","Agricultural field operations · Sri Lanka");
    header.firstElementChild.prepend(top);
    header.firstElementChild.querySelector("h1").after(node("p","landing-source",
      freshness ? season+" · Approved programme snapshot" : season+" · Awaiting workbook approval"));
    header.firstElementChild.querySelector(".landing-source").nextElementSibling?.remove();
    header.classList.add("landing-header");
    return;
  }
  const meta=moduleMeta[view];
  if(!meta)return;
  header.classList.add("workspace-header");
  header.dataset.tone=meta.tone;
  const description=header.firstElementChild.querySelector("p");
  description.textContent=meta.description;
  header.firstElementChild.prepend(node("small","workspace-section",meta.section+" · "+season));
  header.append(moduleArt(view));
}

export function renderQuickAccess(host,nav,navigate,permitted) {
  const panel=node("section","workspace-launch");
  const head=node("h2","","Explore this workspace");
  const list=node("div","workspace-launch-grid");
  for(const key of ["planner","field","progress","approvals","cropcut","samples","officers","accommodation","reports","sync","admin"]){
    if(!permitted(key))continue;
    const card=button("","workspace-launch-card",()=>navigate(key));
    card.dataset.tone=moduleMeta[key].tone;
    const text=node("div","workspace-launch-copy");
    text.append(node("strong","",nav[key]));
    card.append(text,moduleArt(key));
    list.append(card);
  }
  panel.append(head,list);
  host.append(panel);
}

export function renderCropHighlights(host,rows,onInspect,onBrowse) {
  const crops=new Map();
  for(const row of rows){
    if(!row.crop)continue;
    if(!crops.has(row.crop))crops.set(row.crop,[]);
    crops.get(row.crop).push(row);
  }
  if(!crops.size)return;
  const byVolume=[...crops].sort(([a,left],[b,right])=>right.length-left.length||a.localeCompare(b));
  const panel=node("section","crop-portfolio");
  const heading=node("div","workspace-block-heading");
  const labels=node("div");
  labels.append(node("h2","","Crop coverage"),node("p","",number.format(crops.size)+" crop labels in the current programme selection"));
  heading.append(labels,button("View all crops","workspace-secondary",()=>onBrowse(byVolume)));
  const grid=node("div","crop-portfolio-grid");
  for(const [name,records] of byVolume.slice(0,6)){
    const tile=button("","crop-tile",()=>onInspect(name,records));
    tile.append(cropArt(name),node("strong","",name),node("small","",number.format(records.length)+" programme"+(records.length===1?"":"s")));
    grid.append(tile);
  }
  panel.append(heading,grid);
  host.append(panel);
}

export function loadingPanel(text,view="sync") {
  const panel=node("div","workspace-loading");
  panel.setAttribute("role","status");
  const copy=node("div");
  copy.append(node("strong","",text),node("span","workspace-loading-line"));
  panel.append(moduleArt(view),copy);
  return panel;
}

export function errorPanel(message,retry) {
  const panel=node("div","workspace-error");
  panel.setAttribute("role","alert");
  panel.append(node("strong","","The workspace could not load."),node("p","",message));
  if(retry)panel.append(button("Try again","workspace-secondary",retry));
  return panel;
}

export function renderStageOverview(host,rows,stages,current,onSelect) {
  const panel=node("div","stage-overview");
  panel.setAttribute("role","group");
  panel.setAttribute("aria-label","Common workflow stages");
  for(const stage of ["Field Programme","Checking","Tabulation","Analysis"].filter(name=>stages.includes(name))){
    const complete=rows.filter(row=>row.statuses[stage]==="Completed").length;
    const tile=button("","stage-overview-card",()=>onSelect(stage));
    tile.setAttribute("aria-pressed",String(stage===current));
    const track=node("span","workspace-meter");
    const fill=node("i");
    fill.style.width=(rows.length?100*complete/rows.length:0)+"%";
    track.append(fill);
    track.setAttribute("aria-hidden","true");
    tile.append(node("strong","",stage),node("small","",number.format(complete)+" of "+number.format(rows.length)+" completed"),track);
    panel.append(tile);
  }
  host.append(panel);
}

export function renderSampleCoverage(host,rows) {
  const planned=rows.filter(row=>row.fields.record_type==="detail"&&Number.isFinite(row.fields.target)&&row.fields.target>0);
  if(!planned.length)return;
  const matched=planned.filter(row=>Number.isFinite(row.fields.verified_completed));
  const target=matched.reduce((sum,row)=>sum+row.fields.target,0);
  const actual=matched.reduce((sum,row)=>sum+row.fields.verified_completed,0);
  const section=node("section","sample-coverage");
  const summary=node("div");
  summary.append(node("h2","","Verified sample achievement"),
    node("p","",number.format(matched.length)+" of "+number.format(planned.length)+" target allocations have a verified count."));
  section.append(moduleArt("samples"),summary);
  const graphic=node("div","sample-coverage-metric");
  if(target){
    const cap=Math.max(target,actual);
    const track=node("div","workspace-meter");
    const fill=node("i");
    fill.style.width=100*actual/cap+"%";
    const mark=node("b","workspace-target");
    mark.style.left=100*target/cap+"%";
    track.append(fill,mark);track.setAttribute("aria-hidden","true");
    graphic.append(node("strong","",fraction.format(actual/target)),
      node("span","",number.format(actual)+" verified · "+number.format(target)+" target on matched allocations"),track);
  }else{
    graphic.append(node("strong","","Unreported"),node("span","","Achievement requires both a positive target and a verified count."));
  }
  section.append(graphic);
  host.append(section);
}
