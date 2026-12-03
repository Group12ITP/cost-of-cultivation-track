import {cropArt,decoratePage,renderQuickAccess,renderCropHighlights,loadingPanel,errorPanel,
  renderStageOverview} from "./workspace.js";
import {renderWorkflowGrid} from "./workflow-grid.js";
import {compareProgrammes,compareStages,compareAudit} from "./comparison.js";
import {renderTabInsights} from "./tab-insights.js";
import {renderInsights} from "./visuals.js";
import {renderProgrammeMap} from "./district-map.js";
const app = document.querySelector("#app"),
  modal = document.querySelector("#modal");

const icons = {
  brand: "M3 20c8 0 13-6 16-16-9 1-15 6-14 14m1-2 9-8m-4 6V8m0 6h5",
  overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  planner: "M3 3v18h18 M6 6h8 M9 11h10 M14 16h7",
  field: "m2 7 7-3 6 3 7-3v14l-7 3-6-3-7 3z M9 4v14 M15 7v14",
  progress: "M3 5h5v14H3z M10 5h5v9h-5z M17 5h5v11h-5z",
  approvals: "M4 3h13l3 3v15H4z M8 12l3 3 5-6 M8 7h4",
  cropcut: "M5 19h14 M12 19V5m0 7C7 12 6 9 6 6c4 0 6 2 6 6m0 3c5 0 6-3 6-6-4 0-6 2-6 6",
  samples: "M4 4h16v16H4z M8 8h8 M8 12h8 M8 16h5",
  officers: "M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21v-2a7 7 0 0 1 14 0v2 M16 5a4 4 0 0 1 0 7m2 3a6 6 0 0 1 4 6",
  accommodation: "M2 20V6m0 10h20v4m-20-8h20v4M5 8h4v4m2-3h8l3 3",
  reports: "M4 20h17M6 17v-5m6 5V6m6 11V9",
  sync: "M4 9a8 8 0 0 1 14-4l2 2m0-5v5h-5 M20 15a8 8 0 0 1-14 4l-2-2m0 5v-5h5",
  admin: "m12 2 8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5z M9 12l2 2 4-5",
  menu: "M3 5h18M3 12h18M3 19h18",
  check: "m4 12 5 5L20 6",
  bell: "M5 16h14l-2-4V8a5 5 0 0 0-10 0v4z M10 20h4",
  search: "M16 16l5 5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
  clock: "M12 3a9 9 0 1 0 .1 0 M12 6v6l4 2",
  leaf: "M20 3C5 3 2 10 5 16c6 7 16-1 15-13z M4 20l11-11"
};

const icon = k => '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="' + icons[k] + '"/></svg>';

const brand = '<div class="brand"><span class="mark">' + icon("brand") +
  '</span><span class="name">COC Connect<small>Field operations</small></span></div>';

const nav = {
  overview: "Overview",
  planner: "Programme Planner",
  field: "Field Programmes",
  progress: "Progress Tracker",
  approvals: "COC Approvals",
  cropcut: "Crop Cut Estimates",
  samples: "Samples and Questionnaires",
  officers: "Officers and Attendance",
  accommodation: "Accommodation",
  reports: "Reports and Analytics",
  sync: "Data Synchronization",
  admin: "Administration"
};

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
} [c]));

const fmt = n => Number(n).toLocaleString("en-LK"),
  date = s => s ? new Date(s).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Colombo"
  }) : "Awaiting import";

const $ = (s, h = document) => h.querySelector(s);

let me, data, sid, view = "overview",
  tab = "",
  stage = "Field Programme",
  filters = {},
  epoch = 0;

const can = p => me.permissions.includes(p);
const openFilters = new Set();

function notify(msg) {
  $("#toast").textContent = msg;
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => $("#toast").textContent = "", 4500)
}

async function api(path, method = "GET", body) {

  const r = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: {
      "x-coc-request": "workspace",
      ...(body ? {
        "Content-Type": "application/json"
      } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });

  if (!r.ok) {
    const err = await r.json().catch(() => ({}));
    const e = new Error(Array.isArray(err.detail) ? err.detail.map(x => x.msg).join(", ") : err.detail ||
      "Request failed");
    e.status = r.status;
    if (r.status === 401 && path !== "/api/login") login();
    throw e
  }
  return r.json()

}

function login() {

  app.innerHTML = '<main class="loginwrap"><section class="loginart">' + brand +
    '<div><h1>Field programme<br>workspace</h1><p>Cost of Cultivation Field Programme Management System</p></div><span>Sri Lanka · Agricultural field operations</span></section><section class="login"><h2>Sign in</h2><form><label>Username<input name="username" autocomplete="username" required autofocus></label><label>Password<input type="password" name="password" autocomplete="current-password" required></label><p class="error" role="alert"></p><button class="primary">Open workspace</button></form></section></main>';

  $("form", app).onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    try {
      await api("/api/login", "POST", Object.fromEntries(new FormData(f)));
      await boot()
    } catch (err) {
      $(".error", f).textContent = err.message
    }
  }

}

async function boot() {
  const bootStatus=loadingPanel("Opening COC Connect");
  bootStatus.classList.add("workspace-boot");
  app.replaceChildren(bootStatus);
  try {
    me = await api("/api/me");
    sid = me.seasons.find(s => s.id === localStorage.cocSeason)?.id || me.seasons[0].id;
    view = nav[location.hash.slice(1)] ? location.hash.slice(1) : "overview";
    await reload()
  } catch (e) {
    if (e.status !== 401) app.replaceChildren(errorPanel(e.message,boot));
  }
}

function season() {
  return me.seasons.find(x => x.id === sid)?.name || ""
}

async function reload() {
  const t = ++epoch;
  const next = await api("/api/workspace/" + sid);
  if (t !== epoch) return;
  data = next;
  restoreFilters();
  draw()
}

function go(v, t = "") {
  const changedView = view !== v;
  const changedTab = tab !== t;
  view = v;
  tab = t;
  if (changedView) restoreFilters();
  history.replaceState(null, "", "#" + v);
  draw();
  if(changedView||changedTab) {
    window.scrollTo(0,0);
    $("#page-content").focus({preventScroll:true});
  }
}

function filterKey() {
  // The old season-wide key applied invisible drill-downs to unrelated pages.
  return "coc.filters.v2:" + [me.id, sid, view].join(":");
}

function restoreFilters() {
  let preferences;
  try {
    preferences = JSON.parse(localStorage.getItem(filterKey()) || "null");
  } catch {}
  filters = preferences?.filters || {};
  stage = data.stages.includes(preferences?.stage) ? preferences.stage : "Field Programme";
}

function saveFilters() {
  localStorage.setItem(filterKey(), JSON.stringify({filters,stage}));
}

function clearFilters() {
  filters = {};
  saveFilters();
  draw();
}

function filtered() {
  const dated=filters.from||filters.to;
  const matching=new Set(dated?data.segments.filter(s=>s.stage===stage&&(!filters.from||s.end>=filters.from)&&(!filters.to||s.start<=filters.to)).map(s=>s.programme):[]);
  return data.programmes.filter(p => (!dated||matching.has(p.id)) && ["category", "district", "unit", "irrigation", "officer", "crop"].every(k => !
    filters[k] || filters[k] === p[k]) && (!filters.status || p.statuses[stage] === filters.status) && (!
    filters.reported || p.questionnaires !== null) && (!filters.missing || p.questionnaires === null) && (!
    filters.query || [p.crop, p.district, p.category, p.unit, p.officer].join(" ").toLowerCase().includes(
      filters.query.toLowerCase())))
}

const opt = (v, s) => '<option value="' + esc(v) + '" ' + (v === s ? "selected" : "") + '>' + esc(v) + '</option>';

function draw() {

  const valid = nav[view] && (view !== "admin" || can("admin"));
  if (!valid) view = "overview";

  app.innerHTML = '<a class="skip-link" href="#page-content">Skip to main content</a><div class="shell ' + (localStorage.rail === "small" ? "collapsed" : "") +
    '"><aside class="rail">' + brand + '<nav>' + Object.entries(nav).filter(([k]) => k !== "admin" || can("admin"))
    .map(([k, v]) => (k === "overview" ? "<h3>Workspace</h3>" : k === "reports" ? "<h3>Management</h3>" : "") +
      '<button title="' + v + '" data-nav="' + k + '" class="' + (k === view ? "selected" : "") + '">' + icon(k) +
      '<span class="label">' + v + '</span></button>').join("") +
    '</nav><footer>Agricultural field operations<br>Sri Lanka</footer></aside><section class="workspace"><header class="top"><button id="collapse" class="quiet" aria-label="Toggle sidebar">' +
    icon("menu") +
    '</button><small>Workspace</small><span class="spacer"></span><small class="fresh">Last import · ' + esc(date(
      data.freshness)) + '</small><select id="season" aria-label="Agricultural season">' + me.seasons.map(s =>
      '<option value="' + esc(s.id) + '" ' + (s.id === sid ? "selected" : "") + '>' + esc(s.name) + '</option>')
    .join("") + '</select><button id="global" class="quiet" title="Search workspace (Ctrl+K)">' + icon("search") +
    '</button><button id="alerts" class="quiet" title="Daily briefing">' + icon("bell") +
    '</button><button id="profile" class="avatar" title="Account and personal workspace">' + esc(me.username.slice(
      0, 2).toUpperCase()) + '</button></header><main tabindex="-1" id="page-content" class="page ' + (view === "planner" ? "planner-page" : view === "overview" ? "" : "cmp-page") + '"><div class="crumb">Workspace &nbsp;/&nbsp; ' +
    nav[view] + '</div><div class="pagehead"><div><h1>' + (view === "overview" ? "Programme overview" : nav[
    view]) + '</h1><p>' + esc(season()) +
    ' · Cost of cultivation field programme</p></div><div class="actions" id="pageactions"></div></div><div id="content"></div></main></section></div>';

  $(".skip-link").onclick = event => {
    event.preventDefault();
    $("#page-content").focus();
  };
  decoratePage($(".pagehead"),view,season(),data.freshness);
  app.querySelectorAll("[data-nav]").forEach(b => {
    if(b.dataset.nav===view)b.setAttribute("aria-current","page");
    b.onclick = () => go(b.dataset.nav);
  });
  $("#collapse").onclick = () => {
    if(matchMedia("(max-width:600px)").matches){$(".shell").classList.toggle("mobile-open");return}
    localStorage.rail = $(".shell").classList.toggle("collapsed") ? "small" : ""
  };
  $("#season").onchange = async e => {
    sid = e.target.value;
    localStorage.cocSeason = sid;
    try { await reload() }
    catch(error) {
      const current=$("#content");
      if(current)current.replaceChildren(errorPanel(error.message,()=>reload().catch(e=>notify(e.message))));
    }
  };
  $("#profile").onclick = profile;
  $("#global").onclick = search;
  $("#alerts").onclick = briefing;

  const content=$("#content");
  render().catch(error=>{
    if(content.isConnected)content.replaceChildren(errorPanel(error.message,draw));
  });

}

function action(text, fn, primary = false, host = $("#pageactions")) {
  const b = document.createElement("button");
  b.textContent = text;
  if (primary) b.className = "primary";
  b.onclick = () => Promise.resolve(fn()).catch(e => notify(e.message));
  host.append(b);
  return b
}

function filterBar(host,controlsHost=host) {
  const compact = view === "overview";
  const fields = {
    category:"Category",crop:"Crop",district:"District",irrigation:"Irrigation",
    unit:"Unit",officer:"Officer",status:"Status"
  };
  const questionnaireFilter = filters.reported ? "reported" : filters.missing ? "missing" : "";
  const savedSelections = [
    ...Object.entries(fields).filter(([k])=>filters[k]).map(([k,label])=>label+": "+filters[k]),
    filters.query && "Search: "+filters.query,
    filters.from && "From: "+filters.from,
    filters.to && "To: "+filters.to,
    questionnaireFilter==="reported" && "Questionnaire counts reported",
    questionnaireFilter==="missing" && "Questionnaire counts missing"
  ].filter(Boolean);

  if (savedSelections.length) {
    const notice = document.createElement("aside");
    notice.className = "filter-scope";
    notice.setAttribute("aria-label","Active filters");
    const text = document.createElement("div");
    const total = document.createElement("strong");
    total.textContent = fmt(filtered().length)+" of "+fmt(data.programmes.length)+" programmes shown";
    const badges = document.createElement("div");
    badges.className = "filter-scope-badges";
    for (const selection of savedSelections) {
      const badge = document.createElement("span");
      badge.textContent = selection;
      badges.append(badge);
    }
    text.append(total,badges);
    notice.append(text);
    action("Clear filters",clearFilters,false,notice);
    host.append(notice);
  }

  const d = document.createElement(compact?"details":"div");
  d.className = compact?"filters":"cmp-open-filters";
  d.innerHTML = (compact?"<summary>Filters</summary>":"") + '<div class="filters"><input aria-label="Search programmes" placeholder="Crop, district or officer" value="' +
    esc(filters.query) + '">' + Object.entries(fields).map(([k,label]) => {
      const values = k==="status" ? data.statuses : [...new Set(data.programmes.map(p=>p[k]).filter(Boolean))].sort();
      return '<label>'+esc(label)+' <select aria-label="'+esc(label)+'" data-key="'+k+'"><option value="">All</option>'+
        values.map(v=>opt(v,filters[k])).join("")+'</select></label>';
    }).join("") +
    '<label>Questionnaire counts <select aria-label="Questionnaire counts" name="questionnaire-counts"><option value="">All records</option><option value="reported">Reported only</option><option value="missing">Missing counts only</option></select></label>'+
    '<label>Stage <select id="filterstage" aria-label="Stage">'+data.stages.map(v=>opt(v,stage)).join("")+'</select></label>'+
    '<label>From <input type="date" data-key="from" value="'+esc(filters.from)+'"></label>'+
    '<label>To <input type="date" data-key="to" value="'+esc(filters.to)+'"></label><button>Apply</button><button>Clear</button></div>';

  const coverage = $('select[name="questionnaire-counts"]',d);
  coverage.value = questionnaireFilter;
  const [apply,clear] = d.querySelectorAll("button");
  apply.onclick = () => {
    filters={query:$("input",d).value.trim()};
    stage=$("#filterstage",d).value;
    d.querySelectorAll("[data-key]").forEach(control=>filters[control.dataset.key]=control.value);
    if (coverage.value) filters[coverage.value]=true;
    saveFilters();
    openFilters.delete(filterKey());
    draw();
  };
  clear.onclick = clearFilters;
  if(!compact){
    const key=filterKey();
    const toggle=action("Filters",()=>{
      const isOpen=toggle.getAttribute("aria-expanded")!=="true";
      if(isOpen)openFilters.add(key);else openFilters.delete(key);
      setOpen(isOpen);
      if(isOpen)$("input",d)?.focus();
    },false,controlsHost);
    toggle.className="workspace-filter-toggle";
    d.id="programme-filters";
    toggle.setAttribute("aria-controls",d.id);
    function setOpen(isOpen){
      toggle.setAttribute("aria-expanded",String(isOpen));
      toggle.textContent=isOpen?"Hide filters":"Filters";
      d.hidden=!isOpen;
    }
    setOpen(openFilters.has(key));
  }
  host.append(d);
}

function tabs(host, items, selected, fn) {
  const box = document.createElement("div");
  box.className = "tabs";
  for (const [k, v] of Object.entries(items)) {
    const b = action(v, () => fn(k), false, box);
    if (k === selected) b.className = "active"
  }
  host.append(box)
}

function card(title, sub = "") {
  const c = document.createElement("section");
  c.className = "card";
  c.innerHTML = '<header class="cardhead"><div><h2>' + esc(title) + '</h2>' + (sub ? '<small>' + esc(sub) +
    '</small>' : "") + '</div></header>';
  return c
}

function badge(v) {
  return '<span class="chip ' + (v === "Completed" ? "good" : v === "In Progress" || v === "Not Completed" ?
    "pending" : "") + '">' + esc(v || "Unreported") + '</span>'
}

function programmeTable(host, rows, limit = rows.length, displayedStage = "Field Programme") {

  const c = card("Programme register", season() + " · " + fmt(rows.length) + " matching records");
  c.insertAdjacentHTML("beforeend",
    '<div class="tablebox"><table><thead><tr><th>Crop</th><th>District / region</th><th>Category</th><th>Field programme</th>' + (displayedStage!=="Field Programme"?'<th>'+esc(displayedStage)+'</th>':"") + '<th>Questionnaires</th><th>Responsible unit</th><th>Workbook row</th></tr></thead><tbody>' + rows.slice(0, limit)
    .map(p => '<tr><td><button class="link" data-p="' + p.id + '">' + esc(p.crop) + '</button></td><td>' + esc(p
      .district) + '</td><td>' + esc(p.category) + '</td><td>' + badge(p.statuses["Field Programme"]) + (displayedStage!=="Field Programme"?"</td><td>"+badge(p.statuses[displayedStage]):"") + '</td><td>' + esc(p
      .questionnaires ?? "Unreported") + '</td><td>' + esc(p.unit || "Unreported") + '</td><td>' + esc(p.source||"Office entry") + '</td></tr>').join("") +
    '</tbody></table></div>');
  if (!rows.length) c.insertAdjacentHTML("beforeend", '<p class="empty">No matching programme records.</p>');
  host.append(c);
  const byId=new Map(rows.map(row=>[row.id,row]));
  c.querySelectorAll("[data-p]").forEach(button=>{
    const row=byId.get(button.dataset.p);
    button.classList.add("crop-with-art");
    button.prepend(cropArt(row?.crop));
    button.onclick=()=>programmeDetail(button.dataset.p);
  });
  return c

}

function overview(h) {

  const rows = filtered(),
    done = rows.filter(p => p.statuses["Field Programme"] === "Completed").length,
    q = rows.filter(p => p.questionnaires !== null),
    ongoing = rows.filter(p => p.statuses.Tabulation === "In Progress").length;

  action("Open planner", () => go("planner"), true);
  filterBar(h);

  if (!data.freshness && can("import")) {
    const welcome = card("Import the field programme workbook",
      "Review the worksheet mappings and reconciliation issues before approving the first snapshot.");
    h.append(welcome);
    if (me.bundled_workbook_available) {
      const button = action("Preview supplied workbook", async () => {
        button.disabled = true;
        try {
          await api("/api/imports/bundled/preview", "POST");
          go("sync")
        } finally {
          button.disabled = false
        }
      }, true, welcome);
    }
    action("Upload workbook", () => go("sync"), !me.bundled_workbook_available, welcome)
  }

  const m = document.createElement("div");
  m.className = "metrics landing-stats";
  h.append(m);

  [
    ["Programme records", rows.length, "In the current selection", "field", () => go("field","programmes")],
    ["Field programmes completed", done, rows.length ? (100 * done / rows.length).toFixed(1) +
      "% of programme records" : "No records", "check", () => listDialog("Completed field programmes",rows.filter(p=>p.statuses["Field Programme"]==="Completed"))
    ],
    ["Recorded questionnaires", q.length ? q.reduce((a, p) => a + p.questionnaires, 0) : "—", q.length +
      " reporting records", "samples", () => listDialog("Records reporting questionnaires",q)
    ],
    ["Tabulation in progress", ongoing, "Reported ongoing activities", "clock", () => listDialog("Tabulation in progress",rows.filter(p=>p.statuses.Tabulation==="In Progress"))]
  ].forEach(([label, value, note, i, fn]) => {
    const b = document.createElement("button");
    b.className = "metric";
    b.innerHTML = '<span class="line">' + label + icon(i) + '</span><strong>' + esc(typeof value === "number" ?
      fmt(value) : value) + '</strong><small>' + esc(note) + '</small>';
    b.onclick = fn;
    m.append(b)
  });

  renderProgrammeMap(h,rows,{inspect:listDialog,openProgramme:programmeDetail});
  renderQuickAccess(h,nav,key=>go(key),key=>key!=="admin"||can("admin"));
  renderInsights(h, rows, data.stages, (title, matches)=>listDialog(title,matches));
  const lower = document.createElement("div");
  lower.className = "grid";
  h.append(lower);
  const heat = card("District progress", "Select a cell to inspect the completed programmes.");
  lower.append(heat);
  const districtStages=["Field Programme","Checking","Tabulation","Analysis"];
  const areas=[...new Set(rows.map(p=>p.district))].sort();
  const tablebox=document.createElement("div");
  tablebox.className="tablebox district-matrix";
  const table=tablebox.appendChild(document.createElement("table"));
  const header=table.createTHead().insertRow();
  for(const label of ["District / region","Field","Checking","Tabulation","Analysis"]){
    const cell=document.createElement("th");
    cell.scope="col";
    cell.textContent=label;
    header.append(cell);
  }
  const body=table.createTBody();
  for(const area of areas){
    const here=rows.filter(p=>p.district===area);
    const row=body.insertRow();
    const name=document.createElement("th");
    name.scope="row";
    name.textContent=area||"Unreported";
    row.append(name);
    for(const s of districtStages){
      const completed=here.filter(p=>p.statuses[s]==="Completed");
      const cell=row.insertCell();
      const value=action(completed.length+"/"+here.length,()=>listDialog((area||"Unreported")+" · "+s+" completed",completed,s),false,cell);
      value.className="heat district-cell";
      value.style.backgroundColor="rgba(67,155,98,"+(.07+.43*completed.length/here.length)+")";
      value.setAttribute("aria-label",(area||"Unreported")+" · "+s+" · "+completed.length+" of "+here.length+" completed");
    }
  }
  if(areas.length)heat.append(tablebox);
  else {const empty=document.createElement("p");empty.className="empty";empty.textContent="No district records match this selection.";heat.append(empty)}

  const brief = card("Daily office briefing", "Based on reported records");
  lower.append(brief);
  for (const [msg, fn] of alertList(rows).slice(0, 6)) action(msg, fn, false, brief).className = "brief link";

  const office = data.briefing;
  if (office) {
    const group = document.createElement("div");
    group.className = "grid";
    h.append(group);
    const panel = card("Officer workload", "Season-wide planned trip assignments by source officer label");
    group.append(panel);
    for (const [name, n] of office.workload.slice(0, 6)) {
      const b = action("", () => {
        go("field", "trip");
        whenRegisterReady(name)
      }, false, panel);
      b.className = "barrow";
      b.innerHTML = '<span>' + esc(name) + '</span><span class="track"><span class="fill" style="width:' + 100 *
        n / office.workload[0][1] + '%"></span></span><b>' + n + '</b>'
    }
    const activity = card("Season operations", "Across the selected season");
    group.append(activity);
    for (const [name, v, fn] of [
        ["Trips in the next seven days", office.trips.length, () => go("field", "trip")],
        ["Overdue planned segments", office.overdue.length, () => go("planner")],
        ["Verified officer-days", office.verified_days ?? "Unreported", () => go("officers")],
        ["Sample achievement", office.achievement == null ? "Unreported" : office.achievement.toFixed(1) + "%",
        () => go("samples")
        ]
      ]) {
      const b = action("", fn, false, activity);
      b.className = "legend quiet";
      b.style.width = "100%";
      b.innerHTML = '<span>' + name + '</span><b>' + esc(v) + '</b>'
    }

  }
  const register=programmeTable(h, rows, 8);
  action("View all records",()=>go("field","programmes"),false,$(".cardhead",register));




}

function alertList(rows = data.programmes) {
  const missing = rows.filter(x => x.statuses["Field Programme"] === "Completed" && x.questionnaires === null),
    waiting = rows.filter(x => x.statuses.Tabulation === "Completed" && x.statuses.Analysis === "Unreported"),
    unassigned = rows.filter(x => !x.officer);
  return [
    [missing.length + " completed programmes lack questionnaire counts", () => listDialog("Completed programmes without questionnaire counts",missing)],
    [waiting.length + " tabulated programmes have unreported analysis", () => {
      close();
      listDialog("Pending analysis", waiting)
    }],
    [unassigned.length + " programmes have no named officer", () => {
      close();
      listDialog("Unassigned programmes", unassigned)
    }],
    ["Review planned dates and upcoming deadlines", () => {
      close();
      go("planner")
    }]
  ]
}

function close() {
  if (modal.open) modal.close()
}

function dialog(title) {
  close();
  modal.innerHTML = '<header class="cardhead"><h2>' + esc(title) +
    '</h2><button class="quiet" aria-label="Close">✕</button></header><div class="body"></div>';
  $(".quiet", modal).onclick = close;
  modal.showModal();
  return $(".body", modal)
}

function briefing() {
  const h = dialog("Daily office briefing");
  if (data.briefing) {
    for (const a of data.briefing.alerts) {
      action(a.kind + " · " + a.message, () => {
        if (a.view === "programme") programmeDetail(a.record);
        else {
          close();
          go("field", "trip");
          const trip=data.entries.find(entry=>entry.id===a.record);
          if(trip)whenRegisterReady(trip.label,()=>document.querySelector('[data-id="'+a.record+'"]')?.click());
          else search()
        }
      }, false, h).className = "listline link"
    }
    if (!data.briefing.alerts.length) h.textContent = "No current rule alerts.";
    return
  }
  alertList().forEach(([msg, fn]) => action(msg, () => {
    close();
    fn()
  }, false, h).className = "listline link")
}

function listDialog(title, rows, statusStage) {
  const h = dialog(title);
  if (!rows.length) h.textContent = "No matching records.";
  rows.forEach(p => {
    const status=statusStage?" · "+(p.statuses[statusStage]||"Unreported"):"";
    action(p.crop+" · "+p.district+status,()=>programmeDetail(p.id),false,h);
  });
}

function profile() {
  const h = dialog("My workspace");
  h.innerHTML = '<p><b>' + esc(me.username) + '</b> · ' + esc(me.role) + '</p>';
  action("My assigned programmes", () => listDialog("My assigned programmes", data.programmes.filter(p => p.officer
    ?.toLowerCase() === me.username.toLowerCase())), false, h);
  action("Sign out", async () => {
    await api("/api/logout", "POST");
    close();
    login()
  }, false, h)
}

function search() {
  if (!me || !data) return;
  const h = dialog("Search workspace");
  h.innerHTML =
    '<input style="width:100%" placeholder="Search programmes, trips, officers and facilities" aria-label="Search"><div class="stack"></div>';
  const inp = $("input", h);
  inp.focus();
  inp.oninput = () => {
    const q = inp.value.trim().toLowerCase(),
      box = $(".stack", h);
    box.replaceChildren();
    if (!q) return;
    [...data.programmes.map(p => ({
      title: p.crop + " · " + p.district,
      fn: () => programmeDetail(p.id)
    })), ...data.entries.map(r => ({
      title: r.label + " · " + r.kind,
      fn: () => {
        close();
        go(({
          trip: "field",
          attendance: "officers",
          accommodation: "accommodation",
          sample: "samples",
          questionnaire: "samples"
        })[r.kind], r.kind);
        whenRegisterReady(r.label,()=>$(".reg-query")?.focus());
      }
    }))].filter(x => x.title.toLowerCase().includes(q)).slice(0, 35).forEach(x => action(x.title, x.fn, false,
      box));
    if (!box.children.length) box.textContent = "No matches."
  }
}

function form(title, fields, submit) {
  const h = dialog(title);
  h.innerHTML = '<form class="stack">' + fields.map(([k, label, v, type = "text", choices]) => '<label>' + esc(
      label) + (choices ? '<select aria-label="' + esc(label) + '" name="' + k + '">' + choices.map(x => opt(x,
        v)).join("") + '</select>' : type === "textarea" ? '<textarea required name="' + k + '">' + esc(v) +
      '</textarea>' : '<input name="' + k + '" value="' + esc(v) + '" type="' + type + '" ' + (["reason", "crop",
        "district", "name", "username", "password"
      ].includes(k) ? "required" : "") + (type === "number" ? ' min="0" step="1"' : "") + '>') + '</label>').join(
      "") +
    '<div class="error" role="alert"></div><div class="actions"><button type="button">Cancel</button><button class="primary">Save</button></div></form>';
  $("button[type=button]", h).onclick = close;
  $("form", h).onsubmit = async e => {
    e.preventDefault();
    const b = $(".primary", h);
    b.disabled = true;
    try {
      await submit(Object.fromEntries(new FormData(e.target)));
      close();
      await reload();
      notify("Changes saved")
    } catch (err) {
      $(".error", h).textContent = err.message;
      b.disabled = false
    }
  }
}

function programmeForm(p) {
  const items = ["crop", "district", "area_type", "category", "irrigation", "unit", "officer", "questionnaires"]
    .map((k, i) => [k, ["Crop", "District or region name", "Location type", "Crop category", "Irrigation mode",
        "Organizational unit", "Assigned officer", "Completed questionnaires"
      ][i], p?.[k] ?? "", k === "questionnaires" ? "number" : "text", k === "area_type" ? ["district",
      "region"] : null
    ]);
  if (p) items.push(["reason", "Reason for change", "", "textarea"]);
  form(p ? "Edit programme" : "New programme", items, async b => {
    b.questionnaires = b.questionnaires === "" ? null : Number(b.questionnaires);
    if (p) b.version = p.version;
    await api(p ? "/api/programmes/" + p.id : "/api/seasons/" + sid + "/programmes", p ? "PUT" : "POST", b)
  })
}

function changeStatus(p, s, v) {
  form("Update workflow status", [
    ["stage", "Workflow stage", s, "select", data.stages],
    ["status", "Status", v || p.statuses[s], "select", data.statuses],
    ["reason", "Reason for transition", "", "textarea"]
  ], b => api("/api/programmes/" + p.id + "/transition", "POST", {
    ...b,
    version: p.version
  }))
}

function programmeDetail(id) {
  const p = data.programmes.find(x => x.id === id);
  if (!p) return;
  const h = dialog(p.crop + " · " + p.district);
  h.innerHTML = '<p>' + esc([p.category, p.irrigation, p.unit].filter(Boolean).join(" · ")) + '</p><p><b>' + esc(p
      .questionnaires ?? "Unreported") + '</b> questionnaires · Officer ' + esc(p.officer || "unassigned") +
    '</p><small>' + esc(p.source || "Office-entered programme") + '</small><div class="stack">' + data.stages.map(
      s => '<div class="legend"><span>' + esc(s) + '</span>' + badge(p.statuses[s]) + '</div>').join("") +
    '</div><div class="actions"></div>';
  if(p.original){
    const source=document.createElement("section");
    source.className="card workbook-evidence";
    const rows=[["Crop",2],["Irrigation",3],["District / region",4],["Field programme",6],["Questionnaires",7],["Collecting",8],["Checking",9],["Tabulation",10],["Analysis",11]];
    source.innerHTML='<h3>Workbook evidence</h3><p>'+esc(p.source)+'</p><dl>'+rows.map(([label,i])=>'<dt>'+esc(label)+'</dt><dd>'+esc(p.original[i]??"Blank in workbook")+'</dd>').join("")+'</dl>';
    $(".actions",h).before(source);
  }
  const a = $(".actions", h);
  action("History and attachments", () => evidence(p), false, a);
  if (can("programme")) action("Edit record", () => programmeForm(p), false, a);
  if (can("workflow")) action("Update status", () => changeStatus(p, stage), true, a);
  if (can("programme")) action("Archive", () => form("Archive programme", [
    ["reason", "Reason for archiving", "", "textarea"]
  ], b => api("/api/archive/programme/" + p.id, "POST", {
    ...b,
    version: p.version
  })), false, a)
}

function renderProgressTracker(h) {
  const header = document.createElement("div");
  header.className = "filters";
  header.innerHTML = '<label>Workflow stage <select aria-label="Workflow stage">' + data.stages.map(s => opt(s, stage)).join("") +
    '</select></label>';
  h.append(header);
  $("select", header).onchange = e => {
    stage = e.target.value;
    saveFilters();
    draw()
  };
  filterBar(h,header);
  const current=filtered();
  renderStageOverview(h,current,data.stages,stage,next=>{
    stage=next;
    saveFilters();
    draw();
  });
  if (tab!=="table") {
    renderWorkflowGrid(h,{
      rows:current,seasonRows:data.programmes,stage,scope:me.id+":"+sid,statuses:data.statuses,
      open:row=>programmeDetail(row.id),
      change:can("workflow")?(row,status)=>changeStatus(row,stage,status):null
    });
  }
  renderProgrammeMap(h,current,{stage,collapsed:true,inspect:listDialog,openProgramme:programmeDetail,title:"Workflow district map"});
  compareStages(h,current,{season:season(),stages:data.stages,stage,inspect:listDialog});
  const chart=document.createElement("div");
  h.append(chart);
  renderTabInsights(chart,{view:"progress",programmes:current,stage});
  if (tab==="table") programmeTable(h,current,undefined,stage);
}

function whenRegisterReady(query,afterFilter) {
  const host=$("#content");
  if(!host)return;
  function setQuery(){
    const search=$(".reg-query",host);
    if(!search)return;
    search.value=query;
    search.dispatchEvent(new Event("input"));
    afterFilter?.();
  }
  if($(".reg-query",host))setQuery();
  else host.addEventListener("register-ready",setQuery,{once:true});
}

async function register(h, kind) {
  h.append(loadingPanel("Loading register",kind==="attendance"?"officers":kind==="trip"?"field":kind==="accommodation"?"accommodation":"samples"));
  const {renderRegister}=await import("./registers.js");
  if(!h.isConnected)return;
  renderRegister(h, {
    kind,
    entries: data.entries,
    canEdit: can("register"),
    season: season(),
    freshness: data.freshness,
    canExport: can("export"),
    save: async (id, b) => {
      await api(id ? "/api/entries/" + id : "/api/seasons/" + sid + "/entries", id ? "PUT" : "POST", b);
      await reload()
    },
    archive: async (id, b) => {
      await api("/api/archive/register/" + id, "POST", b);
      await reload()
    }
  });
  h.closest("#content")?.dispatchEvent(new Event("register-ready"));
}

async function evidence(p) {
  const h = dialog("History and attachments");
  const r = await api("/api/programmes/" + p.id + "/evidence");
  h.innerHTML = r.history.map(x => '<p>' + esc(date(x.at) + " · " + x.username + " · " + x.action) +
    '</p><small>' + esc(x.reason) + '</small>').join("") + r.files.map(x => '<p><a href="/api/attachments/' +
    esc(x.id) + '">' + esc(x.name) + '</a></p>').join("");
  if (!h.textContent) h.textContent = "No recorded changes or attachments.";
  if (can("programme")) {
    const f = document.createElement("input");
    f.type = "file";
    f.accept = ".pdf,.png,.jpg";
    f.setAttribute("aria-label", "Attach evidence");
    h.append(f);
    f.onchange = async () => {
      try {
        const file = f.files[0];
        if (!file) return;
        const res = await fetch("/api/programmes/" + p.id + "/attachments?filename=" + encodeURIComponent(
          file.name), {
          method: "POST",
          headers: {
            "x-coc-request": "workspace"
          },
          body: file
        });
        if (!res.ok) throw Error((await res.json()).detail);
        await evidence(p)
      } catch (e) {
        notify(e.message)
      }
    }
  }
}

async function admin(h) {
  const box = card("Workspace administration");
  const tools=document.createElement("div");
  tools.className="admin-tool-grid";
  box.append(tools);
  h.append(box);
  action("Create season", () => form("Create agricultural season", [
    ["name", "Season name", ""]
  ], async b => {
    await api("/api/seasons", "POST", b);
    me = await api("/api/me")
  }), false, tools);
  const roleList=await api("/api/roles");
  action("Configure role",()=>form("Configure application role",[["name","Role name",""],["permissions","Permissions, separated by commas","export"]],b=>api("/api/roles","POST",{name:b.name,permissions:b.permissions.split(",").map(s=>s.trim()).filter(Boolean)})),false,tools);
  action("Create account", () => form("Create account", [
    ["username", "Username", ""],
    ["password", "Password (12+ characters)", "", "password"],
    ["role", "Application role", "Management Viewer", "select", roleList.map(r=>r.name)]
  ], b => api("/api/users", "POST", b)), false, tools);
  action("Approve alias", () => form("Approve spelling alias", [
    ["dimension", "Directory", "crops", "select", ["crops", "categories", "districts", "regions",
      "irrigation_modes", "units"
    ]],
    ["original", "Source spelling", ""],
    ["canonical", "Approved name", ""]
  ], b => api("/api/aliases", "POST", b)), false, tools);
  action("Add workflow stage", () => form("Add workflow stage", [
    ["name", "Stage name", ""]
  ], b => api("/api/stages", "POST", b)), false, tools);
  action("Add holiday", () => form("Add season holiday", [
    ["name", "Holiday name", ""],
    ["day", "Date", "", "date"]
  ], b => api("/api/seasons/" + sid + "/holidays", "POST", b)), false, tools);
  const hints=["Define a reporting season","Set role permissions","Add a workspace user","Reconcile a source spelling","Configure the programme workflow","Mark a date in the planner"];
  [...tools.children].forEach((tool,i)=>{
    const description=document.createElement("small");
    description.textContent=hints[i];
    tool.append(description);
  });
  const auditing=loadingPanel("Loading workspace audit","admin");
  h.append(auditing);
  const rows = await api("/api/audit");
  auditing.remove();
  if(!h.isConnected)return;
  compareAudit(h,rows);
  const auditChart=document.createElement("div");
  h.append(auditChart);
  renderTabInsights(auditChart,{view:"admin",adminEvents:rows});
  const c = card("Audit history");
  h.append(c);
  const grid=document.createElement("div");
  grid.className="cmp-audit-grid";
  c.append(grid);
  for(const event of rows.slice(0,100)){
    const item=action("",()=>{
      const panel=dialog("Audit event");
      const context=document.createElement("p");
      context.textContent=[date(event.at),event.username,event.entity,event.action].join(" · ");
      const reason=document.createElement("p");
      reason.textContent=event.reason||"";
      const evidence=document.createElement("pre");
      evidence.style.whiteSpace="pre-wrap";
      evidence.textContent=JSON.stringify({before:event.before,after:event.after},null,2);
      panel.append(context,reason,evidence);
    },false,grid);
    item.className="cmp-audit-card";
    item.innerHTML="<strong>"+esc(event.action+" · "+event.entity)+"</strong><span>"+esc(date(event.at)+" · "+event.username)+"</span>";
  }

}

async function render() {

  const h = $("#content");
  if (view === "overview") {
    overview(h);
    return
  }

  if (view === "approvals" || view === "cropcut") {
    const {renderSop}=await import("./sop.js");
    if(!h.isConnected)return;
    await renderSop(h,{api,seasonId:sid,seasonName:season(),
      track:view==="approvals"?"coc":"crop-cut",programmes:data.programmes,openProgramme:programmeDetail});
    return;
  }

  if (view === "planner") {

    if ((can("schedule") || can("workflow")) && data.programmes.length) action("Add activity range", () => {
      const labels = new Map(data.programmes.map(p => [p.crop + " · " + p.district + " · " + (p.source || p
        .id), p.id]));
      form("Add activity range", [
        ["programme", "Programme", "", "select", [...labels.keys()]],
        ["stage", "Workflow stage", stage, "select", data.stages],
        ["kind", "Date basis", can("schedule") ? "planned" : "actual", "select", [...(can("schedule") ? [
          "planned"
        ] : []), ...(can("workflow") ? ["actual"] : [])]],
        ["start", "Start date", "", "date"],
        ["end", "End date", "", "date"],
        ["milestone", "Duration type", "Date range", "select", ["Date range","Milestone"]],
        ["progress","Measured progress (0–100)","","number"],
        ["reason", "Reason and evidence", "", "textarea"]
      ], b => api("/api/activity-ranges", "POST", {
        ...b,
        programme: labels.get(b.programme), milestone:b.milestone==="Milestone",progress:b.progress===""?null:Number(b.progress)
      }))
    }, true);

    h.append(loadingPanel("Loading programme timeline","planner"));
    const {renderPlanner}=await import("./planner.js");
    if(!h.isConnected)return;
    const by = new Map(data.programmes.map(p => [p.id, p]));
    renderPlanner(h, {
      segments: data.segments.map(s => {
        const p=by.get(s.programme);
        return {...s,programme_id:p?.id,programme:p?p.crop+" · "+p.district:s.sheet+" · "+s.row,
          officer:p?.officer,unit:p?.unit,status:p?.statuses[s.stage],source_status:p?.original?.[({"Field Programme":6,"Collecting":8,"Checking":9,"Tabulation":10,"Analysis":11})[s.stage]],
          baseline_start:s.baseline?.start,baseline_end:s.baseline?.end};
      }),
      holidays:data.holidays,programmes:data.programmes,stages:data.stages,links:data.dependency_links,
      season:season(),workspaceKey:me.id+":"+sid,canEdit:can("schedule"),canExport:can("export"),
      correctActual:can("workflow")?async (id,change)=>{
        const updated=await api("/api/segments/"+id+"/actual","PUT",change);
        Object.assign(data.segments.find(row=>row.id===id),updated);
        return updated;
      }:null,
      freshness:data.freshness,historyFor:id=>api("/api/segments/"+id+"/history"),
      onVerify:programmeDetail,
      addDependency:link=>api("/api/dependencies","POST",link),
      saveChanges:async changes=>{
        const result=await api("/api/schedule/commit","POST",{changes});
        for(const update of result)Object.assign(data.segments.find(s=>s.id===update.id),update);
        return result;
      }
    });
    return
  }

  if (view === "sync") {
    h.append(loadingPanel("Loading workbook history","sync"));
    const {renderSync}=await import("./sync.js");
    if(!h.isConnected)return;
    h.replaceChildren();
    await renderSync(h, {
      api,
      refresh: reload
    });
    return
  }

  if (view === "admin") {
    await admin(h);
    return
  }

  if (view === "reports") {
    filterBar(h);
    const box = document.createElement("div");
    h.append(box);
    box.append(loadingPanel("Loading reporting tools","reports"));
    const {
      renderReports
    } = await import("./report-centre.js");
    if(!box.isConnected)return;
    box.replaceChildren();
    await renderReports(box, {
      data,
      season: season(),
      seasonId: sid,
      stage,
      filters,
      programmes: filtered(),
      canExport: can("export"),
      api
    });
    return
  }

  if (view === "progress") {
    tabs(h, {
      kanban: "Status cards",
      table: "Activity table"
    }, tab || "kanban", t => go(view, t));
    renderProgressTracker(h);
    return
  }

  const choices = view === "field" ? {
    programmes: "Programme register",
    trip: "Field trips"
  } : view === "samples" ? {
    sample: "Sample allocations",
    questionnaire: "Questionnaire submissions"
  } : view === "officers" ? {
    profiles:"Officer profiles",attendance: "Officer attendance"
  } : {
    accommodation: "Facility directory"
  };
  const kind = Object.hasOwn(choices, tab) ? tab : Object.keys(choices)[0];
  tabs(h, choices, kind, t => go(view, t));
  if (kind === "programmes") {
    if (can("programme")) action("New programme", () => programmeForm(), true);
    filterBar(h);
    const current=filtered();
    renderCropHighlights(h,current,(name,rows)=>listDialog(name+" programme records",rows),all=>{
      const host=dialog("All crops in this selection");
      const grid=document.createElement("div");
      grid.className="crop-portfolio-grid";
      for(const [name,records] of all){
        const tile=action("",()=>listDialog(name+" programme records",records),false,grid);
        tile.className="crop-tile";
        tile.append(cropArt(name),document.createTextNode(name+" · "+fmt(records.length)));
      }
      host.append(grid);
    });
    renderProgrammeMap(h,current,{collapsed:true,inspect:listDialog,openProgramme:programmeDetail,title:"Field programme district map"});
    compareProgrammes(h,current,{season:season(),stage:"Field Programme",inspect:listDialog});
    const chart=document.createElement("div");
    h.append(chart);
    renderTabInsights(chart,{view:"field",tab:"programmes",programmes:current});
    programmeTable(h, filtered(),undefined, filters.status || filters.from || filters.to ? stage : "Field Programme")
  } else {
    const box = document.createElement("div");
    h.append(box);
    if(kind==="profiles"){const {renderOfficers}=await import("./officers.js");if(!box.isConnected)return;renderOfficers(box,{data,season:season(),openProgramme:programmeDetail,openTrip:t=>{go("field","trip");whenRegisterReady(t.label)}})}else await register(box, kind)
  }

}

document.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key === "k") {
    e.preventDefault();
    search()
  }
});

if (location.hash.startsWith("#setup=")) {

  const token = location.hash.slice(7);
  history.replaceState(null, "", "/");

  login();
  $(".login h2").textContent = "Create the first administrator";

  $(".login button").textContent = "Create account and sign in";

  const pass = $(".login [name=password]");
  pass.minLength = 12;
  pass.autocomplete = "new-password";

  const note = document.createElement("p");
  note.textContent = "Choose a username and a password of at least 12 characters.";
  pass.parentNode.after(note);

  $(".login form").onsubmit = async e => {
    e.preventDefault();
    const credentials = Object.fromEntries(new FormData(e.target));
    try {
      await api("/api/setup", "POST", {
        ...credentials,
        token
      });
      await api("/api/login", "POST", credentials);
      await boot()
    } catch (err) {
      $(".login .error").textContent = err.message
    }
  }

} else boot();
