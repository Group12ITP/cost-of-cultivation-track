import {districtBoundarySource, loadDistrictShapes} from "./district-map.js";
import {element} from "./visuals.js";

const ns = "http://www.w3.org/2000/svg";
const normalize = text => (text || "").normalize("NFKC").toLowerCase().trim().replace(/\s+/g," ");
const siteKey = fields => JSON.stringify([normalize(fields.location),normalize(fields.address)]);

let locationData;
function loadLocations() {
  locationData ??= fetch("/static/geodata/accommodation-locations.json").then(response => {
    if (!response.ok) throw Error("Facility coordinates unavailable");
    return response.json();
  }).catch(error => { locationData = null; throw error; });
  return locationData;
}

function shape(tag, attrs) {
  const node = document.createElementNS(ns,tag);
  for (const [name,value] of Object.entries(attrs)) node.setAttribute(name,value);
  return node;
}

function link(text, href) {
  const result = element("a","",text);
  result.href = href;
  result.target = "_blank";
  result.rel = "noopener";
  return result;
}

function button(text, action) {
  const node = element("button","",text);
  node.type = "button";
  node.onclick = action;
  return node;
}

function nearbyGroups(sites) {
  const groups = [];
  for (const site of sites) {
    const cluster = groups.find(group => Math.hypot(group.x-site.x,group.y-site.y) < 26);
    if (cluster) cluster.sites.push(site);
    else groups.push({x:site.x,y:site.y,sites:[site]});
  }
  return groups;
}

function markerIcon(group) {
  const multi = group.sites.length > 1;
  const title = group.sites.map(site => site.record.label).join(", ");
  const pin = shape("g",{
    class:"am-marker", transform:"translate("+group.x+" "+group.y+")",
    role:"button", tabindex:"0", "aria-label":multi ? title+" · "+group.sites.length+" nearby facilities" : title,
    "aria-pressed":"false"
  });
  const tooltip = shape("title",{});
  tooltip.textContent = title;
  pin.append(tooltip,
    shape("circle",{class:"am-hit",r:"19"}),
    shape("path",{class:"am-pointer",d:"M-4,-4 L0,0 L4,-4Z"}),
    shape("circle",{class:"am-medallion",cx:"0",cy:"-11",r:"11"}),
    shape("path",{class:"am-house",d:"M-7,-12 L0,-18 L7,-12 M-5,-13 V-6 H5 V-13 M-1.5,-6 V-10 H1.5 V-6"}));
  if (multi) {
    const count = shape("text",{x:"10",y:"-17",class:"am-marker-count"});
    count.textContent = group.sites.length;
    pin.append(shape("circle",{class:"am-count-dot",cx:"10",cy:"-19",r:"6"}),count);
  }
  return pin;
}

export function createAccommodationMap(host, openRecord) {
  const root = element("section","district-map accommodation-map");
  root.setAttribute("aria-label","Accommodation map");
  const heading = element("div","dm-heading");
  const intro = element("div");
  intro.append(element("h2","","Accommodation map"),
    element("p","","Select a house to view the facility’s workbook details."));
  heading.append(intro);
  const body = element("div","dm-body");
  const tools = element("div","dm-toolbar");
  const picker = element("select");
  const label = element("label","","Find a facility");
  label.append(picker);
  const coverage = element("span","am-coverage");
  tools.append(label,coverage);
  const grid = element("div","dm-grid");
  const figure = element("div","dm-canvas am-canvas");
  const map = element("div","am-plot");
  const caption = element("div","dm-caption");
  caption.append(link("District boundaries",districtBoundarySource));
  figure.append(map,caption);
  const details = element("div","dm-details am-details");
  const live = element("span","dm-sr");
  live.setAttribute("role","status");
  grid.append(figure,details);
  body.append(tools,grid,live);
  root.append(heading,body);
  host.append(root);

  let rows = [], sites = [], active = [], markers = [];
  let boundaries, points;

  function detailsFor(record) {
    const fields = record.fields;
    details.append(element("p","dm-scope","Workbook facility"),
      element("h3","",record.label),
      element("p","am-address",fields.address || fields.location || "Address unreported"));
    const facts = element("dl","dm-metrics");
    for (const [label,value] of [
      ["Recorded rooms",fields.recorded_rooms],
      ["Verified available rooms",fields.verified_availability]
    ]) {
      const metric = element("div","dm-metric");
      metric.append(element("dt","",label),element("dd","",value ?? "Unreported"));
      facts.append(metric);
    }
    const phone = element("p","am-contact");
    phone.append(element("strong","","Telephone "),document.createTextNode(fields.telephone || "Unreported"));
    const actions = element("div","dm-actions");
    actions.append(button("View facility record",() => openRecord(record)));
    details.append(facts,phone,actions);
  }

  function select(records) {
    active = records;
    picker.value = active.length === 1 ? active[0].id : "";
    const ids = new Set(active.map(record => record.id));
    for (const {pin, group} of markers) {
      pin.setAttribute("aria-pressed",String(group.sites.some(site => ids.has(site.record.id))));
    }
    details.replaceChildren();
    if (active.length === 1) {
      detailsFor(active[0]);
    } else if (active.length > 1) {
      details.append(element("p","dm-scope","Grouped marker"),element("h3","",active.length+" nearby facilities"));
      const list = element("div","am-facility-list");
      for (const record of active) list.append(button(record.label,() => {
        select([record]);
        picker.focus({preventScroll:true});
      }));
      details.append(list);
    } else {
      details.append(element("h3","","Explore the facilities"),
        element("p","",rows.length ? "Select a house or search the facility list. A number indicates nearby facilities sharing a marker." :
          "No facilities match the current season and register filters."));
    }
    live.textContent = active.length === 1 ? active[0].label+" facility details selected." :
      active.length > 1 ? active.length+" nearby facilities selected." : "";
  }

  function draw() {
    const selected = new Set(active.map(record => record.id));
    picker.replaceChildren(new Option("Choose facility",""),
      ...rows.map(record => new Option(record.label,record.id)));
    sites = rows.flatMap(record => {
      const point = points?.get(siteKey(record.fields));
      return point ? [{record,...point}] : [];
    });
    if (points) {
      const missing = rows.length-sites.length;
      coverage.textContent = sites.length+" of "+rows.length+" facilities mapped"+
        (missing ? " · Other facilities are in the list." : "");
      const svg = shape("svg",{viewBox:boundaries.viewBox,role:"group","aria-label":"Sri Lanka accommodation locations"});
      const land = shape("g",{"aria-hidden":"true",class:"am-land"});
      for (const district of boundaries.districts) land.append(shape("path",{d:district.path,"fill-rule":"evenodd"}));
      svg.append(land);
      markers = [];
      for (const group of nearbyGroups(sites)) {
        const pin = markerIcon(group);
        const records = group.sites.map(site => site.record);
        pin.addEventListener("click",() => {
          select(records);
          if (matchMedia("(max-width:760px)").matches) details.scrollIntoView({block:"nearest"});
        });
        pin.addEventListener("keydown",event => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          select(records);
        });
        markers.push({pin,group});
        svg.append(pin);
      }
      map.replaceChildren(svg);
    }
    select(rows.filter(record => selected.has(record.id)));
  }

  picker.onchange = () => select(rows.filter(record => record.id === picker.value));

  function load() {
    map.replaceChildren(element("p","dm-empty","Loading facility locations…"));
    Promise.all([loadDistrictShapes(),loadLocations()]).then(([geometry,data]) => {
      boundaries = geometry;
      points = new Map(data.features.map(point => [siteKey(point),point]));
      caption.replaceChildren(link("Facility locations · Department of Agriculture",data.source),
        link("District boundaries",districtBoundarySource));
      draw();
    }).catch(() => {
      map.replaceChildren(element("p","dm-empty","Marker locations are unavailable. You can still choose a facility above."),
        button("Retry map",load));
    });
  }

  load();
  return {
    update(records) {
      rows = records.slice().sort((a,b) => a.label.localeCompare(b.label));
      draw();
    }
  };
}
