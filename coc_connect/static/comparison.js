import {element} from "./visuals.js";

const number = new Intl.NumberFormat("en-LK", {maximumFractionDigits: 1});
const selection = new Map();
const finite = value => typeof value === "number" && Number.isFinite(value);
const display = (value, unit = "") => value === null ? "Unreported" : number.format(value) + (unit === "pp" ? "%" : "");
const label = value => String(value ?? "").trim() || "Unreported";
const sum = values => {
  const reported = values.filter(finite);
  return reported.length ? reported.reduce((total, value) => total + value, 0) : null;
};
const count = (rows, predicate) => rows.filter(predicate).length;
const metric = (name, calculate, unit = "") => ({name, calculate, unit});

function group(rows, key, sortByCount = true) {
  const groups = new Map();
  for (const row of rows) {
    const name = label(key(row));
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(row);
  }
  return [...groups.entries()].sort(([a, left], [b, right]) =>
    (sortByCount ? right.length - left.length : 0) || a.localeCompare(b)
  ).map(([name, items]) => ({id:name, name, items}));
}

function button(text, cls, action) {
  const node = element("button", cls, text);
  node.type = "button";
  node.onclick = action;
  return node;
}

export function renderComparison(host, {
  key, title, basis, dimension, groups, metrics, image, inspect,
  empty = "There are no comparable records in this selection."
}) {
  const panel = element("section", "cmp-panel");
  panel.setAttribute("aria-label", title);
  const header = element("header", "cmp-header");
  const introduction = element("div");
  introduction.append(element("h2", "", title), element("p", "", basis));
  header.append(introduction);
  if (image) {
    const artwork = element("img", "cmp-art");
    artwork.src = image;
    artwork.alt = "";
    artwork.decoding = "async";
    artwork.loading = "lazy";
    header.append(artwork);
  }
  panel.append(header);
  host.append(panel);
  if (!groups.length) {
    panel.append(element("p", "cmp-empty", empty));
    return panel;
  }

  const controls = element("div", "cmp-selectors");
  const results = element("div", "cmp-results");
  results.setAttribute("aria-live", "polite");
  const available = new Map(groups.map(entry => [entry.id, entry]));
  const saved = selection.get(key) || [];
  const first = available.get(saved[0]) || groups[0];
  const candidate = available.get(saved[1]);
  const second = candidate?.id === first.id ? null : candidate;
  let selected = [first.id, second?.id || groups.find(g => g.id !== first.id)?.id];
  const selects = ["A","B"].map((side, index) => {
    const field = element("label", "cmp-select");
    const name = dimension + " " + side;
    field.append(element("span", "", name));
    const input = element("select");
    input.setAttribute("aria-label", name);
    for (const entry of groups) input.add(new Option(entry.name, entry.id));
    input.value = selected[index] ?? "";
    input.onchange = () => {
      const other = 1-index;
      if (input.value === selected[other]) selected[other] = selected[index];
      selected[index] = input.value;
      draw();
    };
    field.append(input);
    if (selected[index]) controls.append(field);
    return input;
  });
  panel.append(controls, results);

  function draw() {
    selection.set(key, [...selected]);
    for (const [index,input] of selects.entries()) input.value = selected[index] ?? "";
    const pair = selected.filter(Boolean).map(id => available.get(id));
    results.classList.toggle("cmp-single", pair.length === 1);
    const readings = pair.map(cohort => metrics.map(m => {
      const value = m.calculate(cohort.items,cohort);
      return finite(value) ? value : null;
    }));
    const cards = pair.map((cohort,index) => {
      const card = element("section","cmp-side "+(index ? "cmp-side-b" : "cmp-side-a"));
      const head = element("div","cmp-side-head");
      const name = element("div","cmp-side-name");
      name.append(element("span","",dimension+" "+(index?"B":"A")),element("h3","",cohort.name));
      if (cohort.note) name.append(element("small","",cohort.note));
      head.append(name);
      if (inspect) head.append(button("View records","cmp-records",()=>inspect(cohort)));
      card.append(head);
      const primary = element("div","cmp-primary");
      primary.append(element("strong","",display(readings[index][0],metrics[0].unit)),element("span","",metrics[0].name));
      card.append(primary);
      return card;
    });
    const measures = element("div","cmp-measures");
    for (const [index,m] of metrics.entries()) {
      const row = element("div","cmp-measure");
      const title = element("div","cmp-measure-label");
      title.append(element("b","",m.name));
      const values = readings.map(r => r[index]);
      if (values.length === 2 && values.every(finite)) {
        const difference = values[1]-values[0];
        title.append(element("small","",difference === 0 ? "Same value" :
          "B "+(difference>0?"+":"−")+number.format(Math.abs(difference))+(m.unit==="pp"?" pp":"")));
      }
      row.append(title);
      const maximum = Math.max(m.unit === "pp" ? 100 : 1,...values.filter(finite));
      for (const [side,value] of values.entries()) {
        const cell = element("div","cmp-bar-cell "+(side?"cmp-b":"cmp-a"));
        const track = element("div","cmp-track"+(value===null?" cmp-unknown":""));
        track.setAttribute("aria-hidden","true");
        if(value!==null) {
          const ink = element("div","cmp-fill");
          ink.style.width = 100*value/maximum+"%";
          track.append(ink);
        }
        const text = element("strong","",display(value,m.unit));
        cell.setAttribute("aria-label",(side?"B ":"A ")+m.name+" "+display(value,m.unit));
        cell.append(track,text);row.append(cell);
      }
      measures.append(row);
    }
    results.replaceChildren(...cards,measures);
    if (pair.length===1) results.append(element("p","cmp-empty","Only one "+dimension.toLowerCase()+" is present in the current selection."));
  }
  draw();
  return panel;
}

export function compareProgrammes(host,rows,{season,stage,inspect}) {
  const byDistrict = group(rows,p=>p.district);
  const status = p => p.statuses?.[stage] || "Unreported";
  const isWorkflow = stage!=="Field Programme";
  return renderComparison(host,{
    key:season+":programmes:"+stage,title:stage+" comparison",dimension:"Location",
    basis:"Compare districts and regions within the current filters. Completion uses all programme records in each location.",
    groups:byDistrict,
    metrics:[
      metric("Programme records",r=>r.length),
      metric("Completed",r=>count(r,p=>status(p)==="Completed")),
      metric("Not completed",r=>count(r,p=>status(p)==="Not Completed")),
      metric("Completion share",r=>100*count(r,p=>status(p)==="Completed")/r.length,"pp"),
      metric("Status unreported",r=>count(r,p=>status(p)==="Unreported")),
      isWorkflow?metric("In progress",r=>count(r,p=>status(p)==="In Progress")):
        metric("Recorded questionnaires",r=>sum(r.map(p=>p.questionnaires)))
    ],
    inspect:inspect?cohort=>inspect(cohort.name+" · "+stage,cohort.items):undefined
  });
}

export function compareStages(host,rows,{season,stages,stage,inspect}) {
  const order=[stage,...stages.filter(s=>s!==stage)];
  const groups=rows.length?order.map(name=>({id:name,name,items:rows,note:rows.length+" programme records in scope"})):[];
  const statuses=(r,g,status)=>count(r,p=>(p.statuses?.[g.id]||"Unreported")===status);
  return renderComparison(host,{
    key:season+":stages:"+stage,title:"Compare workflow stages",dimension:"Stage",
    basis:"Both stages use the same filtered programmes. Unreported status is shown separately.",
    groups,metrics:[
      metric("Completed",(r,g)=>statuses(r,g,"Completed")),
      metric("In progress",(r,g)=>statuses(r,g,"In Progress")),
      metric("Not completed",(r,g)=>statuses(r,g,"Not Completed")),
      metric("Unreported",(r,g)=>statuses(r,g,"Unreported")),
      metric("Completion share",(r,g)=>100*statuses(r,g,"Completed")/r.length,"pp")
    ],
    inspect:inspect?cohort=>inspect(cohort.name,cohort.items,cohort.id):undefined
  });
}

export function compareRegister(host,kind,rows,season,openRecord) {
  const field = name => r => r.fields[name];
  const trips = () => ({
    title:"Compare survey coverage",dimension:"Location",
    basis:"Counts show trips with recorded planned or actual dates. Multi-location trips are grouped together.",
    groups:group(rows,r=>(r.fields.locations||[]).filter(Boolean).slice().sort().join(" / ")),
    metrics:[metric("Trips",r=>r.length),metric("With planned dates",r=>count(r,x=>x.fields.planned_dates?.length)),
      metric("With actual dates",r=>count(r,x=>x.fields.actual_dates?.length)),
      metric("Planned dates only",r=>count(r,x=>x.fields.planned_dates?.length&&!x.fields.actual_dates?.length))]
  });
  const samples=()=>{
    const paired=r=>r.filter(x=>finite(x.fields.verified_completed)&&finite(x.fields.target)&&x.fields.target>0);
    return {
      title:"Compare sample coverage",dimension:"Crop",
      basis:"Achievement uses allocations with both a verified count and a positive target. All reported targets are shown separately.",
      groups:group(rows.filter(x=>x.fields.record_type==="detail"),field("crop")),
      metrics:[metric("Recorded sample target",r=>sum(r.map(field("target")))),
        metric("Target on verified allocations",r=>sum(paired(r).map(field("target")))),
        metric("Verified completed",r=>sum(paired(r).map(field("verified_completed")))),
        metric("Achievement",r=>{
          const matches=paired(r),target=sum(matches.map(field("target")));
          return target?100*sum(matches.map(field("verified_completed")))/target:null;
        },"pp")]
    };
  };
  const submissions=()=>({
    title:"Compare questionnaire reporting",dimension:"Location",
    basis:"The comparison uses officer detail submissions. Subtotals and the parallel programme summary have their own records.",
    groups:group(rows.filter(x=>x.fields.record_type==="detail"),field("location")),
    metrics:[metric("Reported questionnaires",r=>sum(r.flatMap(x=>(x.fields.entries||[]).map(e=>e.count)))),
      metric("Submission records",r=>r.length),
      metric("Records reporting a count",r=>count(r,x=>x.fields.entries?.some(e=>finite(e.count))))]
  });
  const accommodation=()=>({
    title:"Compare accommodation facilities",dimension:"Facility",
    basis:"Availability is shown only where it was verified. Capacity comes from the facility register.",
    groups:rows.map(x=>({id:x.id,name:x.label,items:[x],note:x.fields.availability_date?
      "Availability verified "+x.fields.availability_date:"Availability verification date unreported"})),
    metrics:[metric("Recorded room capacity",r=>r[0].fields.recorded_rooms),
      metric("Verified available rooms",r=>r[0].fields.verified_availability),
      metric("Confirmed bookings",r=>count(r[0].fields.bookings||[],x=>x.status==="Confirmed"))]
  });
  const attendance=()=>({
    title:"Compare attendance evidence",dimension:"Officer",
    basis:"Historical person-days and verified days are shown as separate measures. Exact recorded officer names define the groups.",
    groups:group(rows,field("officer")),
    metrics:[metric("Reported person-days",r=>sum(r.filter(x=>x.fields.record_type==="summary").map(field("reported_person_days")))),
      metric("Verified days",r=>{
        const dates=new Set(r.filter(x=>x.fields.record_type==="detail"&&x.fields.verification_note)
          .flatMap(x=>x.fields.attendance_dates||[]));
        return dates.size||null;
      }),metric("Attendance records",r=>r.length)]
  });
  const options={trip:trips,sample:samples,questionnaire:submissions,accommodation,attendance}[kind];
  if(options)renderComparison(host,{key:season+":"+kind,...options(),
    inspect:openRecord?cohort=>openRecord(cohort):undefined
  });
}

export function compareIssues(host,issues){
  renderComparison(host,{
    key:"sync-issues",title:"Compare worksheet reconciliation",dimension:"Worksheet",
    basis:"Compare imported validation issues by worksheet and current review state.",
    groups:group(issues,i=>i.sheet),
    metrics:[metric("Recorded issues",r=>r.length),metric("Open",r=>count(r,i=>i.state==="Open")),
      metric("Reviewed",r=>count(r,i=>i.state==="Reviewed"))],
    empty:"No workbook validation issues have been recorded."
  });
}

export function compareAudit(host,rows){
  renderComparison(host,{
    key:"audit-history",title:"Compare audit activity",dimension:"Record type",
    basis:"Counts use the "+number.format(rows.length)+" audit events loaded for this page.",
    groups:group(rows,r=>r.entity),
    metrics:[metric("Recorded events",r=>r.length),metric("Different action types",r=>new Set(r.map(x=>x.action)).size),
      metric("Recorded actors",r=>new Set(r.map(x=>x.username).filter(Boolean)).size)]
  });
}

export function compareReport(host,report,key){
  const {columns,rows}=report;
  const category=["District / region","District","Location","Locations","Crop","Designation","Worksheet","Stage","Officer","Facility"].find(c=>columns.includes(c))||columns[0];
  const categoryIndex=columns.indexOf(category);
  const measures=["Programmes","Field completed","Questionnaires","Target","Verified completed","Recorded rooms","Verified rooms","Reported days"]
    .filter(c=>columns.includes(c)&&c!==category);
  const metrics=[metric("Report rows",r=>r.length),...measures.slice(0,3).map(c=>metric(c,r=>sum(r.map(item=>item[columns.indexOf(c)]))))];
  const date=columns.indexOf("Days past finish");
  if(date>=0)metrics.push(metric("Longest delay in days",r=>{
    const values=r.map(item=>item[date]).filter(finite);
    return values.length?Math.max(...values):null;
  }));
  renderComparison(host,{
    key:"report:"+report.season+":"+key,title:"Compare "+category.toLowerCase()+" groups",dimension:category,
    basis:"Both groups use rows from the report currently displayed.",
    groups:group(rows,r=>r[categoryIndex]),metrics
  });
}
