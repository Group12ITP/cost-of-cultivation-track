import {renderComparison} from "./comparison.js";
import {element} from "./visuals.js";
import {createRegisterMap,renderProgrammeMap} from "./district-map.js";

const numeric = value => typeof value === "number" && Number.isFinite(value);
const exactName = value => typeof value === "string" ? value.trim() : "";
const named = (r,name) => exactName(r.fields.officer || r.label) === name;
const counts = new Intl.NumberFormat("en-LK");

export function renderOfficers(host, {data, season, openProgramme, openTrip}) {
  const attendance = data.entries.filter(r=>r.kind==="attendance");
  const trips = data.entries.filter(r=>r.kind==="trip");
  const names = [...new Set(attendance.map(r=>exactName(r.fields.officer || r.label)).filter(Boolean))];
  const people = names.map(name=>{
    const sources = attendance.filter(r=>named(r,name));
    const matches = key => trips.filter(t=>(t.fields[key]||[]).some(value=>exactName(value)===name));
    const totals = sources.filter(r=>r.fields.record_type==="summary").map(r=>r.fields.reported_person_days).filter(numeric);
    const dates = new Set(sources.filter(r=>r.fields.record_type==="detail"&&r.fields.verification_note)
      .flatMap(r=>r.fields.attendance_dates||[]));
    const designations = [...new Set(sources.map(r=>r.fields.designation).filter(Boolean))];
    const units = [...new Set(sources.map(r=>r.fields.unit).filter(Boolean))];
    return {
      id:name, name, note:[...designations,...units].join(" · "), items:sources,
      planned:matches("planned_officers"), actual:matches("actual_officers"),
      assigned:data.programmes.filter(p=>exactName(p.officer)===name),
      reported:totals.length?totals.reduce((total,n)=>total+n,0):null,
      verified:dates.size||null
    };
  }).sort((a,b)=>(b.actual.length+b.planned.length)-(a.actual.length+a.planned.length)||a.name.localeCompare(b.name));
  const modal = element("dialog","cmp-officer-dialog");
  host.append(modal);
  function details(person) {
    const heading=element("div","cardhead");
    const close=element("button","quiet","Close");
    close.type="button";
    close.onclick=()=>modal.close();
    heading.append(element("h2","",person.name),close);
    modal.setAttribute("aria-label",person.name);
    modal.replaceChildren(heading,element("p","",person.note||"Designation or unit unreported"));
    const summary=element("p","","Planned trips "+counts.format(person.planned.length)+" · Recorded participation "+counts.format(person.actual.length)+
      " · Verified days "+(person.verified==null?"unreported":counts.format(person.verified)));
    modal.append(summary,element("h3","","Linked records"));
    const links=element("div","cmp-officer-records");
    function link(text,action){
      const b=element("button","",text);
      b.type="button";
      b.onclick=()=>{modal.close();action()};
      links.append(b);
    }
    for (const trip of new Set([...person.planned,...person.actual])) {
      const state=[person.planned.includes(trip)?"Assigned":"",person.actual.includes(trip)?"Participated":""].filter(Boolean).join(" and ");
      link(trip.label+" · "+state,()=>openTrip(trip));
    }
    for (const programme of person.assigned) link(programme.crop+" · "+programme.district,()=>openProgramme(programme.id));
    if(!links.children.length) links.append(element("p","","No exact-name links in the trip or programme register."));
    modal.append(links);
    const linkedTrips = [...new Set([...person.planned,...person.actual])];
    if (linkedTrips.length) {
      createRegisterMap(modal,"trip",{openRecords:(name,rows)=>{
        linkSelection(name,rows,trip=>trip.label,openTrip);
      }}).update(linkedTrips);
    }
    if (person.assigned.length) {
      renderProgrammeMap(modal,person.assigned,{collapsed:true,title:"Assigned programme map",inspect:(name,rows)=>{
        linkSelection(name,rows,p=>p.crop+" · "+p.district,p=>openProgramme(p.id));
      }});
    }
    function linkSelection(name,rows,label,open) {
      const matches=element("dialog","cmp-officer-dialog");
      matches.setAttribute("aria-label",name);
      const closeMatches=element("button","","Close");
      closeMatches.onclick=()=>matches.close();
      matches.append(element("h2","",name),closeMatches);
      const records=element("div","cmp-officer-records");
      for (const row of rows) {
        const record=element("button","",label(row));
        record.type="button";
        record.onclick=()=>{matches.close();modal.close();open(row);};
        records.append(record);
      }
      matches.append(records);
      matches.addEventListener("close",()=>matches.remove(),{once:true});
      document.body.append(matches);
      matches.showModal();
    }
    modal.append(element("h3","","Attendance source"));
    const sources=element("ul");
    for (const record of person.items) sources.append(element("li","",record.source||"Office attendance record"));
    modal.append(sources);
    modal.showModal();
  }
  renderComparison(host,{
    key:season+":officer-profiles",title:"Compare field officials",dimension:"Officer",
    basis:"Compare workload and attendance evidence for two officers. Trip links use exact names recorded in the current season.",
    image:"/static/art/field-officials.webp",
    groups:people,
    metrics:[
      {name:"Participating trips",calculate:(_,p)=>p.actual.length},
      {name:"Assigned trips",calculate:(_,p)=>p.planned.length},
      {name:"Assigned programmes",calculate:(_,p)=>p.assigned.length},
      {name:"Reported person-days",calculate:(_,p)=>p.reported},
      {name:"Verified days",calculate:(_,p)=>p.verified}
    ],
    inspect:details
  });

  const panel=element("section","card");
  const query=element("input");
  query.type="search";
  query.placeholder="Search by name, designation or unit";
  query.setAttribute("aria-label","Search officer profiles");
  const grid=element("div","cmp-officer-grid");
  panel.append(element("h2","","Officer directory"),query,grid);
  host.append(panel);
  function draw() {
    const term=query.value.trim().toLowerCase();
    grid.replaceChildren();
    for (const person of people.filter(p=>(p.name+" "+p.note).toLowerCase().includes(term))) {
      const card=element("button","cmp-officer-card");
      card.type="button";
      card.append(element("strong","",person.name),element("small","",person.note||"Designation or unit unreported"),
        element("span","",person.planned.length+" assigned · "+person.actual.length+" participated"));
      card.onclick=()=>details(person);
      grid.append(card);
    }
    if (!grid.children.length) grid.append(element("p","","No matching officers."));
  }
  query.oninput=draw;
  draw();
}
