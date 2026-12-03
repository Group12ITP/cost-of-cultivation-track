import {element} from "./visuals.js";

export const districtBoundarySource = "https://media.githubusercontent.com/media/wmgeolab/geoBoundaries/9469f09/releaseData/gbHumanitarian/LKA/ADM2/geoBoundaries-LKA-ADM2-metaData.json";
const ns = "http://www.w3.org/2000/svg";
const count = new Intl.NumberFormat("en-LK");
const number = value => typeof value === "number" && Number.isFinite(value);
const sum = values => {
  const counted = values.filter(number);
  return counted.length ? counted.reduce((total, n) => total + n, 0) : null;
};
const districtNames = [
  "Ampara", "Anuradhapura", "Badulla", "Batticaloa", "Colombo", "Galle", "Gampaha", "Hambantota", "Jaffna",
  "Kalutara", "Kandy", "Kegalle", "Kilinochchi", "Kurunegala", "Mannar", "Matale", "Matara", "Monaragala",
  "Mullaitivu", "Nuwara Eliya", "Polonnaruwa", "Puttalam", "Ratnapura", "Trincomalee", "Vavuniya"
];
const placeKey = value => value.toLowerCase().replace(/\s*\(\s*trip\s*\d+\s*\)\s*$/i, "")
  .replace(/\s+district\s*$/i, "").replace(/[\s.-]/g, "");
const aliases = new Map(districtNames.map(name => [placeKey(name), name]));
for (const [name, variants] of Object.entries({
  Ampara:["Ampara East","Amapara East","Ampara West","Ampara Weast","Amapara","Amparai"],
  Anuradhapura:["Anuradapura"], Kalutara:["Kaluthara"], Hambantota:["Hambanthota"],
  Kilinochchi:["Killinochchi"], Matale:["Mathale"], Mullaitivu:["Mulativu"], Monaragala:["Moneragala"],
  Polonnaruwa:["Pollonnaruwa"], Puttalam:["Puttalum","Puttlam"],
  Trincomalee:["Trincomale"], Vavuniya:["Vavnia","Vaunia"]
})) {
  for (const label of variants) aliases.set(placeKey(label), name);
}

function locations(value) {
  return (Array.isArray(value) ? value : [value]).flatMap(label =>
    typeof label === "string" ? label.split(/[\/,;\n]+/).map(place => place.trim()).filter(Boolean) : []);
}

export function districtLocation(value, regional = false) {
  const places = locations(value);
  const names = places.map(place => {
    const key = placeKey(place);
    return aliases.get(key) || aliases.get(key.replace(/\d+$/, ""));
  });
  if (!regional && names[0] && names.every(name => name === names[0])) {
    return {type:"district", name:names[0], key:names[0]};
  }
  const name = places.join(" / ") || "Location unreported";
  const key = "source:" + (places.length ? placeKey(name).replace(/mahawali|mahwli/g, "mahaweli") : "unreported");
  return {type:"source", name, key};
}

let geometry;
export function loadDistrictShapes() {
  geometry ??= fetch("/static/geodata/sri-lanka-districts.json").then(response => {
    if (!response.ok) throw Error("District boundaries could not be loaded.");
    return response.json();
  }).catch(error => { geometry = null; throw error; });
  return geometry;
}

const item = (key, label, value, tone = "", note = "") => ({key,label,value,tone,note});
const recordCount = (rows, label) => item("records",label,rows.length);
const questionnaires = (rows, get) => {
  const values = rows.map(get).filter(number);
  return item("questionnaires","Recorded questionnaires",sum(values),"gold",
    values.length ? count.format(values.length) + " of " + count.format(rows.length) + " records report a count" : "No numeric counts recorded");
};
function button(text, click) {
  const result = element("button","",text);
  result.type = "button";
  result.onclick = click;
  return result;
}

function createMap(host, {title, description, collapsed = false, defaultMeasure = "records", measures = [], metrics, openRecords, preview}) {
  const root = element("section","district-map");
  root.setAttribute("aria-label",title);
  const heading = element("div","dm-heading");
  const headingText = element("div");
  const body = element("div","dm-body");
  body.hidden = collapsed;
  const toggle = button(collapsed ? "Show map" : "Hide map", () => {
    body.hidden = !body.hidden;
    toggle.textContent = body.hidden ? "Show map" : "Hide map";
    toggle.setAttribute("aria-expanded",String(!body.hidden));
    if (!body.hidden) draw();
  });
  toggle.setAttribute("aria-expanded",String(!collapsed));
  headingText.append(element("h2","",title),element("p","",description));
  heading.append(headingText,toggle);
  const toolbar = element("div","dm-toolbar");
  const chooser = element("select");
  const measureSelect = element("select");
  function labeled(text, control) {
    const label = element("label","",text);
    label.append(control);
    return label;
  }
  measureSelect.add(new Option("Records","records"));
  for (const measure of measures) measureSelect.add(new Option(measure.label,measure.key));
  measureSelect.value = defaultMeasure;
  toolbar.append(labeled("Go to district or source location",chooser));
  if (measures.length) toolbar.append(labeled("Map shading",measureSelect));

  const grid = element("div","dm-grid");
  const canvas = element("div","dm-canvas");
  const mapSlot = element("div","dm-shape");
  const legend = element("div","dm-legend");
  const attribution = element("a","","Survey Department of Sri Lanka / HDX");
  attribution.href = districtBoundarySource;
  attribution.target = "_blank";
  attribution.rel = "noopener";
  attribution.title = "Survey Department of Sri Lanka / HDX via geoBoundaries, 2022";
  const caption = element("div","dm-caption");
  caption.append(legend,attribution);
  canvas.append(mapSlot,caption);
  const details = element("div","dm-details");
  const announcement = element("span","dm-sr");
  announcement.setAttribute("role","status");
  grid.append(canvas,details);
  body.append(toolbar,grid,announcement);
  root.append(heading,body);
  host.append(root);

  let selected = "";
  let groups = new Map();
  let districts = [];
  let paths = new Map();
  let loading = false;
  const all = {name:"All matching locations",rows:[]};
  const resolve = key => key ? groups.get(key) || {name:key,key,rows:[]} : all;

  function detailsFor(group) {
    const {name, rows, type} = group;
    const caption = selected ? (type === "source" ? "Workbook source location" : "Administrative district") : "Current selection";
    const heading = element("h3","",name);
    const values = metrics(rows);
    const list = element("dl","dm-metrics");
    for (const entry of values) {
      const cell = element("div","dm-metric " + entry.tone);
      cell.append(element("dt","",entry.label),
        element("dd","",entry.value == null ? "Unreported" : count.format(entry.value)));
      if (entry.note) cell.append(element("small","",entry.note));
      list.append(cell);
    }
    const actions = element("div","dm-actions");
    if (openRecords && rows.length) {
      actions.append(button(openRecords.label || "View records",() => openRecords(name, rows)));
    }
    details.replaceChildren(element("p","dm-scope",caption),heading);
    if (rows.length || !selected) {
      details.append(list);
      if (selected && rows.length && preview) details.append(preview(rows));
      details.append(actions);
    }
    else details.append(element("p","dm-empty","No records match this location and the current filters."),actions);
    if (!selected && all.rows.length) {
      const outside = [...groups.values()].filter(group => group.type === "source").reduce((total,group) => total + group.rows.length,0);
      if (outside) details.append(element("p","dm-source-note",count.format(outside) +
        " records use regional, combined or unreported locations. Select a workbook source location to inspect them."));
    }
    announcement.textContent = name + ". " + values[0].label + " " + count.format(values[0].value) + ".";
  }

  function shade() {
    const metric = measureSelect.value;
    const measureValue = key => {
      const rows = resolve(key).rows;
      if (!rows.length) return null;
      return metrics(rows).find(entry => entry.key === metric)?.value ?? null;
    };
    const values = [...paths.keys()].map(measureValue).filter(number);
    const max = Math.max(1,...values);
    for (const [name, path] of paths) {
      const value = measureValue(name);
      path.dataset.shade = value == null ? "none" : String(Math.min(4,Math.ceil(value / max * 4)));
      path.setAttribute("aria-pressed",String(selected === name));
      const summary = resolve(name).rows.length;
      path.setAttribute("aria-label",name + " · " + count.format(summary) + (summary === 1 ? " record" : " records"));
      path.querySelector("title").textContent = name + " · " + (value == null ? "No value" : count.format(value));
    }
    legend.replaceChildren(...[["none","No value"],["0","0"],["1",""],["2",""],["3",""],["4",count.format(Math.max(0,...values))]]
      .map(([shade,label]) => {
        const tag = element("span","dm-legend-item");
        const swatch = element("i");
        swatch.dataset.shade = shade;
        swatch.setAttribute("aria-hidden","true");
        tag.append(swatch,document.createTextNode(label));
        return tag;
      }));
  }

  function select(key) {
    selected = key;
    chooser.value = key;
    detailsFor(resolve(key));
    shade();
  }
  chooser.onchange = () => select(chooser.value);
  measureSelect.onchange = shade;

  function draw() {
    detailsFor(resolve(selected));
    shade();
    if (districts.length || loading) return;
    loading = true;
    mapSlot.replaceChildren(element("p","dm-empty","Loading district boundaries…"));
    loadDistrictShapes().then(({viewBox,districts: boundaries}) => {
      const svg = document.createElementNS(ns,"svg");
      svg.setAttribute("viewBox",viewBox);
      svg.setAttribute("role","group");
      svg.setAttribute("aria-label","Sri Lanka district boundaries");
      districts = boundaries;
      paths = new Map(districts.map(({name,path}) => {
        const shape = document.createElementNS(ns,"path");
        shape.setAttribute("d",path);
        shape.setAttribute("tabindex","0");
        shape.setAttribute("role","button");
        shape.setAttribute("fill-rule","evenodd");
        shape.dataset.district = name;
        shape.append(document.createElementNS(ns,"title"));
        shape.addEventListener("click",() => select(name));
        shape.addEventListener("keydown",event => {
          if (!["Enter"," "].includes(event.key)) return;
          event.preventDefault();
          select(name);
        });
        svg.append(shape);
        return [name,shape];
      }));
      mapSlot.replaceChildren(svg);
      shade();
    }).catch(() => {
      mapSlot.replaceChildren(element("p","dm-empty","District boundaries are unavailable. Select a district above to see records."),
        button("Retry boundaries",draw));
    }).finally(() => { loading = false; });
  }

  function update(rows, location) {
    groups = new Map();
    all.rows = rows;
    for (const row of rows) {
      const place = location(row);
      if (!groups.has(place.key)) groups.set(place.key,{...place,rows:[]});
      groups.get(place.key).rows.push(row);
    }
    const sources = [...groups.values()].filter(group => group.type === "source").sort((a,b) => a.name.localeCompare(b.name));
    const geographic = element("optgroup");
    geographic.label = "Administrative districts";
    for (const name of districtNames) geographic.append(new Option(name,name));
    const options = [new Option("All matching locations",""),geographic];
    if (sources.length) {
      const other = element("optgroup");
      other.label = "Workbook source locations";
      for (const group of sources) other.append(new Option(group.name,group.key));
      options.push(other);
    }
    chooser.replaceChildren(...options);
    if (selected.startsWith("source:") && !groups.has(selected)) selected = "";
    chooser.value = selected;
    if (!body.hidden) draw();
  }
  return {update};
}

export function renderProgrammeMap(host, rows, {stage = "Field Programme", collapsed = false, inspect, openProgramme, title = "Sri Lanka programme map"} = {}) {
  const metrics = records => {
    const statuses = new Map();
    for (const record of records) {
      const state = record.statuses[stage] || "Unreported";
      statuses.set(state,(statuses.get(state) || 0) + 1);
    }
    return [
      recordCount(records,"Programme records"),item("completed","Completed",statuses.get("Completed") || 0,"green"),
      item("pending","Not Completed",statuses.get("Not Completed") || 0,"amber"),
      ...[...statuses].filter(([state]) => !["Completed","Not Completed"].includes(state))
        .map(([state,total]) => item(state,state,total)),
      questionnaires(records,p => p.questionnaires)
    ];
  };
  const preview = openProgramme && (rows => {
    const summary = element("div","dm-preview");
    const list = element("ul");
    for (const row of rows.slice(0,3)) {
      const state = row.statuses[stage] || "Unreported";
      const open = button("",() => openProgramme(row.id));
      open.append(element("span","",row.crop || "Crop unreported"),
        element("small",state === "Completed" ? "good" : state === "Not Completed" ? "pending" : "chip",state));
      const line = element("li");
      line.append(open);
      list.append(line);
    }
    summary.append(element("h4","",rows.length > 3 ? "First 3 of " + count.format(rows.length) + " programmes" : "Programme records"),list);
    return summary;
  });
  const map = createMap(host,{
    title,collapsed,metrics,preview,defaultMeasure:"completed",
    measures:[
      {key:"completed",label:"Completed programmes"},
      {key:"pending",label:"Not completed programmes"},
      {key:"questionnaires",label:"Recorded questionnaires"}
    ],
    description: stage + " status and recorded questionnaire counts for the current filters.",
    openRecords:inspect ? (name,records) => inspect(name + " programme records",records,stage) : null
  });
  map.update(rows,p => districtLocation(p.district,p.area_type === "region"));
  return map;
}

const registerMeasures = {
  trip:{title:"Field trip map",label:"Field trips",
    metrics:rows => [item("planned","Trips with planned dates",rows.filter(x => x.fields.planned_dates?.length).length),
      item("actual","Trips with actual dates",rows.filter(x => x.fields.actual_dates?.length).length,"green"),
      item("target","Recorded questionnaire target",sum(rows.map(x => x.fields.questionnaire_target)),"gold")]},
  sample:{title:"Sample allocation map",label:"Sample allocation rows", detail:true,
    metrics:rows => [item("target","Sample target",sum(rows.map(x => x.fields.target)),"gold"),
      item("verified","Verified completed questionnaires",sum(rows.map(x => x.fields.verified_completed)),"green")]},
  questionnaire:{title:"Questionnaire submission map",label:"Submission detail rows", detail:true,
    metrics:rows => [questionnaires(rows,x => sum((x.fields.entries || []).map(entry => entry.count)))]},
  attendance:{title:"Attendance linked to field trips",label:"Linked attendance records", detail:true,
    metrics:() => []}
};
export function createRegisterMap(host, kind, {trips = [], openRecords, collapsed = true} = {}) {
  const config = registerMeasures[kind];
  if (!config) return null;
  const tripById = new Map(trips.map(trip => [trip.id,trip]));
  const location = item => {
    if (kind === "attendance") return districtLocation(tripById.get(item.fields.trip_id)?.fields.locations);
    return districtLocation(kind === "trip" ? item.fields.locations : item.fields.location);
  };
  const hasConfirmedTrip = row => tripById.has(row.fields.trip_id);
  if (kind === "attendance" && !tripById.size) return null;
  const description = kind === "attendance" ? "Attendance rows with a confirmed trip link use that trip’s recorded location." :
    config.detail ? "Maps detail rows in the current register results. Worksheet summaries stay in the register." :
    "Explore locations in the current register results. Locations without a verified district are available as source locations.";
  const measures = config.metrics([]).map(({key,label}) => ({key,label}));
  const map = createMap(host,{title:config.title,description,collapsed,openRecords,measures,
    metrics:rows => [recordCount(rows,config.label),...config.metrics(rows)]});
  return {
    update:rows => map.update(rows.filter(row =>
      (!config.detail || row.fields.record_type === "detail") && (kind !== "attendance" || hasConfirmedTrip(row))),location)
  };
}

export function renderReportMap(host, report, {kind, openRecords}) {
  const index = report.columns.findIndex(column => ["District","District / region","Location","Locations"].includes(column));
  if (index < 0) return null;
  const totals = ["Programmes","Field completed","Questionnaires","Reporting rows","Target","Verified completed","Recorded rooms","Verified rooms"]
    .flatMap(label => report.columns.includes(label) ? [{label, index:report.columns.indexOf(label)}] : []);
  const stage = {analysis:"Analysis",publication:"Web Publishing",delay:"Reported status"}[kind] || report.filters?.stage;
  const stateIndex = report.columns.indexOf(stage);
  const map = createMap(host,{title:"Report district map",collapsed:true,openRecords,
    measures:totals.map(({label}) => ({key:label,label})),
    description:"Explore the locations and values in this report result.",
    metrics:rows => [
      recordCount(rows,"Report rows"),
      ...totals.map(total => item(total.label,total.label,sum(rows.map(row => row[total.index])))),
      ...(stateIndex < 0 ? [] : [...new Set(rows.map(row => row[stateIndex] || "Unreported"))].map(status =>
        item(status,status,rows.filter(row => (row[stateIndex] || "Unreported") === status).length)))
    ]
  });
  map.update(report.rows,row => districtLocation(row[index]));
  return map;
}
