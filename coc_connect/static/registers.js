import {renderSampleCoverage,cropArt} from "./workspace.js";
import {compareRegister} from "./comparison.js";
import {renderTabInsights} from "./tab-insights.js";
import {registerVisual} from "./register-visuals.js";
import {createRegisterMap} from "./district-map.js";
import {createAccommodationMap} from "./accommodation-map.js";
const all = {
  trip: {
    name: "Field trip",
    columns: ["locations", "planned_dates", "planned_officers", "actual_officers", "vehicles"],
    fields: [
      ["trip_number", "Trip number", "text"],
      ["locations", "Survey locations", "list"],
      ["crops", "Crops and irrigation modes", "list"],
      ["planned_dates", "Planned survey dates", "dates"],
      ["actual_dates", "Actual survey dates", "dates"],
      ["planned_officers", "Assigned officers", "list"],
      ["actual_officers", "Participating officers", "list"],
      ["planned_leaders", "Planned group leaders", "list"],
      ["actual_leaders", "Actual group leaders", "list"],
      ["vehicles", "Vehicles", "list"],
      ["reported_duration", "Reported duration (days)", "number"],
      ["questionnaire_target", "Questionnaire target", "number"],
      ["remarks", "Remarks", "memo"]
    ]
  },
  sample: {
    name: "Sample allocation",
    columns: ["location", "crop", "instructor_area", "target", "verified_completed"],
    fields: [
      ["location", "District or agricultural region", "text"],
      ["crop", "Crop", "text"],
      ["instructor_area", "Agricultural instructor area", "text"],
      ["trip_id", "Confirmed trip", "trip"],
      ["target", "Sample target", "number"],
      ["verified_completed", "Verified completed questionnaires for this allocation", "number"],
      ["remarks", "Remarks", "memo"]
    ]
  },
  questionnaire: {
    name: "Questionnaire submission",
    columns: ["location", "officer", "source_date", "entries", "record_type"],
    fields: [
      ["location", "District or agricultural region", "text"],
      ["officer", "Collecting officer", "text"],
      ["trip_id", "Confirmed trip", "trip"],
      ["source_date", "Recorded date", "date"],
      ["entries", "Counts by crop", "counts"],
      ["remarks", "Remarks", "memo"]
    ]
  },
  attendance: {
    name: "Attendance record",
    columns: ["designation", "record_type", "reported_person_days", "verified_person_days"],
    fields: [
      ["officer", "Officer name", "text"],
      ["designation", "Designation", "text"],
      ["unit", "Organizational unit", "text"],
      ["trip_id", "Confirmed trip", "trip"],
      ["attendance_dates", "Verified attendance dates", "dates"],
      ["verification_note", "Attendance evidence or register reference", "memo"],
      ["remarks", "Remarks", "memo"]
    ]
  },
  accommodation: {
    name: "Accommodation facility",
    columns: ["location", "recorded_rooms", "verified_availability", "telephone", "bookings"],
    fields: [
      ["location", "Location", "text"],
      ["recorded_rooms", "Recorded room count", "number"],
      ["verified_availability", "Verified available rooms", "number"],
      ["availability_date", "Date availability was verified", "date"],
      ["address", "Address", "memo"],
      ["telephone", "Telephone", "tel"],
      ["bookings", "Trip bookings", "bookings"],
      ["remarks", "Remarks", "memo"]
    ]
  }
};
const extraLabels = {
  record_type: "Record type",
  source_date: "Recorded date",
  entries: "Crop counts",
  bookings: "Bookings",
  target: "Target",
  verified_completed: "Verified count",
  reported_person_days: "Reported person-days",
  verified_person_days: "Verified person-days",
  verified_availability: "Verified rooms",
  planned_officers: "Assigned officers",
  actual_officers: "Participants",
  planned_dates: "Planned dates",
  source_rows: "Source rows",
  reported_summary: "Parallel programme summary",
  reported_crop_target: "Reported crop target",
  trip_counts: "Trip counts by duration",
  source_cells: "Attendance source cells",
  calculated_person_days: "Calculated person-days"
};
const pretty = k => extraLabels[k] || k.replaceAll("_", " ").replace(/^./, v => v.toUpperCase());
const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
})[c]);
const validNum = v => Number.isInteger(v) && v >= 0;
const count = a => new Intl.NumberFormat().format(a);
const cleanedName = v => String(v).trim().replace(/\s*[-–]?\s*leader\s*$/i, "").trim().toLowerCase();
const list = v => Array.isArray(v) ? v : (v == null ? [] : [v]);

function fieldText(v, k) {
  if (v == null || v === "") return "Unreported";
  if (k === "entries") return list(v).map(a => (a.crop || "Unknown crop") + " · " + (a.count ?? "Unreported"))
    .join(", ") || "Unreported";
  if (k === "bookings") return list(v).length + " booking" + (list(v).length === 1 ? "" : "s");
  if (Array.isArray(v)) return v.map(x => typeof x === "object" ? fieldText(x) : String(x)).join(", ") ||
    "Unreported";
  if (typeof v === "object") return Object.entries(v).filter(([, x]) => x != null).map(([a, x]) => pretty(a) +
    " · " + fieldText(x, a)).join(" / ");
  return String(v);
}

function stats(kind, rows) {
  const fields = rows.map(x => x.fields);
  const sum = (data, key) => {
    const v = data.map(x => x[key]).filter(validNum);
    return v.length ? count(v.reduce((a, b) => a + b, 0)) : "—"
  };
  if (kind === "trip") return [
    ["Field trips", count(rows.length)],
    ["With planned dates", count(fields.filter(x => x.planned_dates?.length).length)],
    ["With actual dates", count(fields.filter(x => x.actual_dates?.length).length)]
  ];
  if (kind === "attendance") {
    const days = new Set();
    for (const f of fields)
      if (f.record_type === "detail" && f.verification_note && f.officer)
        for (const d of list(f.attendance_dates)) days.add(f.officer.trim() + "|" + d);
    return [
      ["Attendance records", count(rows.length)],
      ["Reported person-days", sum(fields.filter(x => x.record_type === "summary"), "reported_person_days")],
      ["Verified officer-days", days.size ? count(days.size) : "—"]
    ];
  }
  if (kind === "sample") {
    const detail = fields.filter(f => f.record_type === "detail");
    const matched = detail.filter(f => validNum(f.verified_completed) && validNum(f.target) && f.target > 0);
    const pc = matched.length ? new Intl.NumberFormat(undefined, {
        style: "percent",
        maximumFractionDigits: 1
      }).format(matched.reduce((a, b) => a + b.verified_completed, 0) / matched.reduce((a, b) => a + b.target,
      0)) : "—";
    return [
      ["Area allocations", count(detail.length)],
      ["Recorded target", sum(detail, "target")],
      ["Achievement · " + matched.length + " matched", pc]
    ];
  }
  if (kind === "questionnaire") {
    const detail = fields.filter(x => x.record_type === "detail"),
      counts = detail.flatMap(x => x.entries || []);
    return [
      ["Officer submissions", count(detail.length)],
      ["Recorded detail count", sum(counts, "count")],
      ["Subtotals", count(fields.filter(f => f.record_type === "subtotal").length)]
    ];
  }
  return [
    ["Facilities", count(fields.length)],
    ["Recorded rooms", sum(fields, "recorded_rooms")],
    ["Confirmed bookings", count(fields.flatMap(f => f.bookings || []).filter(b => b.status === "Confirmed")
      .length)]
  ];
}

function overlaps(item, entries) {
  if (item.kind !== "trip") return [];
  const f = item.fields,
    warnings = [];
  for (const b of entries.filter(x => x.kind === "trip" && x.id !== item.id)) {
    const g = b.fields;
    const officers = list(f.planned_officers).filter(x => list(g.planned_officers).some(y => cleanedName(x) ===
      cleanedName(y)));
    const dates = list(f.planned_dates).filter(d => list(g.planned_dates).includes(d));
    if (officers.length && dates.length) warnings.push("Assigned officer overlap with " + b.label + " on " + dates
      .join(", ") + ": " + officers.join(", "));
    const reg = v => String(v).replace(/[-\s]/g, "").toLowerCase();
    const vehicles = list(f.vehicles).filter(x => list(g.vehicles).some(y => reg(x) === reg(y)));
    const actual = list(f.actual_dates).filter(d => list(g.actual_dates).includes(d));
    if (vehicles.length && actual.length) warnings.push("Vehicle " + vehicles.join(", ") + " also recorded for " +
      b.label + " on " + actual.join(", "));
  }
  return warnings;
}

export function renderRegister(host, {
  kind,
  entries,
  canEdit,
  save,
  archive,
  season,
  canExport,
  freshness
}) {
  const cfg = all[kind];
  if (!cfg) throw Error("Unknown register");
  const data = entries.filter(x => x.kind === kind);
  const trips = entries.filter(x => x.kind === "trip");
  const preference = "coc-register:" + season + ":" + kind;
  let settings = {};
  try {
    settings = JSON.parse(localStorage.getItem(preference) || "{}")
  } catch {}
  let page = 1,
    query = settings.query || "",
    type = settings.type || "",
    view = settings.view || "table";
  let selectedMonth = settings.month || "";
  let filtered = [];
  const labels = Object.fromEntries(cfg.fields.map(([k, l]) => [k, l]));
  const types = [...new Set(data.map(x => x.fields.record_type || "detail"))].sort();
  const options = (items, current) => items.map(([v, label]) => '<option value="' + h(v) + '" ' + (v === current ?
    "selected" : "") + '>' + h(label) + '</option>').join("");
  host.innerHTML =
    '<section class="reg"><div class="reg-tools"><label>Search records<input class="reg-query" type="search" placeholder="Search this register" value="' +
    h(query) + '"></label><label>Record type<select class="reg-type">' + options([
      ["", "All record types"], ...types.map(s => [s, pretty(s)])
    ], type) + '</select></label><div class="reg-actions">' + (kind === "trip" ?
      '<button data-reg="view"></button>' : "") + (canExport ?
      '<button data-reg="print">Print report / PDF</button>' : "") + (canEdit ?
      '<button class="reg-primary" data-reg="add">Add ' + h(cfg.name.toLowerCase()) + '</button>' : "") +
    '</div></div><div class="reg-map"></div><div class="reg-output" aria-live="polite"></div></section>';
  const output = host.querySelector(".reg-output");
  const mapHost = host.querySelector(".reg-map");
  const linkedAttendance = kind !== "attendance" || data.some(row => trips.some(trip => trip.id === row.fields.trip_id));
  const map = kind === "accommodation" ? createAccommodationMap(mapHost,details) :
    linkedAttendance ? createRegisterMap(mapHost,kind,{trips,openRecords:showRecords}) : null;
  const table = (items, print = false) => '<div class="reg-scroll"><table><thead><tr><th>' + h(cfg.name) +
    '</th>' + cfg.columns.map(k => '<th>' + h(extraLabels[k] || labels[k] || pretty(k)) + '</th>').join("") +
    '</tr></thead><tbody>' + items.map(x => '<tr><th>' + (print ? h(x.label) :
        '<button class="reg-link" data-id="' + h(x.id) + '">' + h(x.label) + '</button>') + '</th>' + cfg.columns
      .map(k => {
        let value = x.fields[k];
        if (k === "verified_person_days" && x.fields.record_type === "detail" && x.fields.verification_note)
          value = new Set(x.fields.attendance_dates || []).size;
        if (k === "bookings") value = value || [];
        let text = fieldText(value, k);
        if (!print && list(value).length > 1 && ["planned_dates", "planned_officers", "actual_officers",
            "locations"
          ].includes(k)) text = String(value[0]) + " +" + (value.length - 1);
        return '<td title="' + h(fieldText(value, k)) + '">' + h(text) + '</td>';
      }).join("") + '</tr>').join("") + '</tbody></table></div>';

  function calendar(items) {
    const days = new Map();
    for (const t of items)
      for (const [key, label] of [
          ["planned_dates", "Planned"],
          ["actual_dates", "Actual"]
        ])
        for (const d of list(t.fields[key]))
          if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
            if (!days.has(d)) days.set(d, []);
            days.get(d).push([t, label]);
          }
    if (!selectedMonth) selectedMonth = [...days.keys()].sort()[0]?.slice(0, 7) || new Date().toISOString().slice(
      0, 7);
    const [y, m] = selectedMonth.split("-").map(Number);
    const total = new Date(y, m, 0).getDate(),
      start = (new Date(y, m - 1, 1).getDay() + 6) % 7;
    let cells = Array.from({
      length: start
    }, () => '<div class="reg-day reg-blank"></div>').join("");
    for (let n = 1; n <= total; n++) {
      const d = selectedMonth + "-" + String(n).padStart(2, "0");
      cells += '<div class="reg-day"><b>' + n + '</b>' + (days.get(d) || []).map(([t, status]) =>
        '<button data-id="' + h(t.id) + '" title="' + h(t.label) + '"><small>' + status + '</small>' + h(t
        .label) + '</button>').join("") + '</div>';
    }
    return '<label class="reg-month">Calendar month<input aria-label="Calendar month" type="month" value="' + h(
      selectedMonth) + '"></label><div class="reg-scroll"><div class="reg-calendar">' + ["Mon", "Tue", "Wed",
      "Thu", "Fri", "Sat", "Sun"
    ].map(d => '<strong>' + d + '</strong>').join("") + cells + '</div></div>';
  }

  function refresh() {
    try {
      localStorage.setItem(preference, JSON.stringify({
        query,
        type,
        view,
        month: selectedMonth
      }))
    } catch {}
    filtered = data.filter(x => (!type || x.fields.record_type === type) && (!query || (x.label + " " + fieldText(x
      .fields)).toLowerCase().includes(query.toLowerCase())));
    map?.update(filtered);
    const pages = Math.max(1, Math.ceil(filtered.length / 35));
    page = Math.min(page, pages);
    const viewBtn = host.querySelector('[data-reg="view"]');
    if (viewBtn) viewBtn.textContent = view === "calendar" ? "Table view" : "Calendar view";
    output.innerHTML = '<div class="reg-stats">' + stats(kind, filtered).map(([label, v]) => '<div><span>' + h(
      label) + '</span><strong>' + h(v) + '</strong></div>').join("") + '</div>' + (filtered.length ? (view ===
        "calendar" && kind === "trip" ? calendar(filtered) : table(filtered.slice((page - 1) * 35, page * 35))) :
      '<div class="reg-empty">No matching records.</div>') + (view !== "calendar" && filtered.length ?
      '<footer class="reg-pages"><span>' + ((page - 1) * 35 + 1) + '–' + Math.min(page * 35, filtered.length) +
      ' of ' + count(filtered.length) + '</span><button data-reg="back" ' + (page === 1 ? "disabled" : "") +
      '>Previous</button><button data-reg="next" ' + (page === pages ? "disabled" : "") +
      '>Next</button></footer>' : "");
    const comparison=document.createElement("div");
    compareRegister(comparison,kind,filtered,season,cohort=>showRecords(cohort.name,cohort.items));
    if(comparison.children.length)output.prepend(comparison);
    if(kind==="sample"){
      const coverage=document.createElement("div");
      renderSampleCoverage(coverage,filtered);
      if(coverage.children.length)output.prepend(coverage);
      for(const label of output.querySelectorAll("tbody [data-id]")){
        const row=filtered.find(x=>x.id===label.dataset.id);
        if(row?.fields.crop){
          label.classList.add("crop-with-art");
          label.prepend(cropArt(row.fields.crop));
        }
      }
    }
    const chart=view==="calendar"?null:registerVisual(filtered,kind,details);
    if(chart) output.querySelector(".reg-stats").after(chart);
    else {const visual=document.createElement("div");renderTabInsights(visual,{view:"register",tab:kind,entries:filtered});output.querySelector(".reg-stats").after(visual)}
  }

  function showRecords(title, items) {
    if (items.length === 1) { details(items[0]); return; }
    const d = dialog(title);
    const records = document.createElement("div");
    records.className = "cmp-officer-records";
    for (const record of items) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = record.label;
      button.onclick = () => { d.close(); details(record); };
      records.append(button);
    }
    d.querySelector(".reg-body").append(records);
  }

  function dialog(title) {
    const d = document.createElement("dialog");
    d.className = "reg-dialog";
    d.innerHTML = '<header><h2>' + h(title) +
      '</h2><button aria-label="Close" class="reg-close">×</button></header><div class="reg-body"></div>';
    d.querySelector(".reg-close").onclick = () => d.close();
    d.addEventListener("close", () => d.remove(), {
      once: true
    });
    document.body.append(d);
    d.showModal();
    return d;
  }

  function bookText(b) {
    return (trips.find(t => t.id === b.trip_id)?.label || "Archived trip") + " · " + (b.status || "Pending") +
      " · " + (b.rooms ?? "—") + " rooms · " + b.start + " – " + b.end
  }

  function details(item) {
    const d = dialog(item.label),
      body = d.querySelector(".reg-body");
    const f = item.fields,
      alerts = [...new Set([...(item.issues || []), ...overlaps(item, entries)])];
    const pairs = Object.entries(f).filter(([k, v]) => v != null && (!Array.isArray(v) || v.length) && k !==
      "source_rows");
    body.innerHTML = '<div class="reg-record-meta">' + h(item.source || "Office-entered record") + '</div>' + (
      alerts.length ? '<aside class="reg-warn"><strong>Needs review</strong><ul>' + alerts.map(s => '<li>' + h(
        s) + '</li>').join("") + '</ul></aside>' : "") + '<dl>' + pairs.map(([k, v]) => '<dt>' + h(labels[k] ||
      pretty(k)) + '</dt><dd>' + h(k === "bookings" ? v.map(bookText).join("\n") : k === "trip_id" ? (trips
      .find(t => t.id === v)?.label || v) : fieldText(v, k)) + '</dd>').join("") + '</dl>' + (canEdit ?
      '<footer><button class="reg-archive">Archive</button><button class="reg-primary reg-edit">Edit record</button></footer>' :
      "");
    if (canEdit) {
      body.querySelector(".reg-edit").onclick = () => {
        d.close();
        edit(item)
      };
      body.querySelector(".reg-archive").onclick = () => {
        d.close();
        archiveDialog(item)
      }
    }
  }

  function archiveDialog(item) {
    const d = dialog("Archive " + item.label),
      b = d.querySelector(".reg-body");
    b.innerHTML =
      '<form><label>Reason for archiving<textarea required name="reason"></textarea></label><p class="reg-error" role="alert"></p><footer><button type="button">Cancel</button><button class="reg-primary">Archive record</button></footer></form>';
    b.querySelector('[type="button"]').onclick = () => d.close();
    b.querySelector("form").onsubmit = async e => {
      e.preventDefault();
      const btn = e.submitter;
      btn.disabled = true;
      try {
        await archive(item.id, {
          version: item.version,
          reason: e.target.reason.value.trim()
        });
        d.close()
      } catch (error) {
        b.querySelector(".reg-error").textContent = error.message;
        btn.disabled = false
      }
    };
  }

  function edit(item) {
    const d = dialog((item ? "Edit " : "Add ") + cfg.name.toLowerCase()),
      body = d.querySelector(".reg-body"),
      f = item?.fields || {};
    const fields = cfg.fields.filter(([key]) => !(kind === "attendance" && f.record_type === "summary" && [
      "attendance_dates", "verification_note", "trip_id"
    ].includes(key)));
    const tripOptions = current => options([
      ["", "Select a trip"], ...trips.map(x => [x.id, x.label])
    ], current);

    function field([key, label, type]) {
      const v = f[key] ?? "",
        a = ' name="' + h(key) + '"';
      let control = "";
      if (type === "trip") control = '<select' + a + '>' + tripOptions(v) + '</select>';
      else if (type === "counts" || type === "bookings") control = '<div class="reg-rows" data-rows="' + key +
        '"></div><button type="button" data-plus="' + key + '">Add ' + (type === "counts" ? "crop count" :
          "booking") + '</button>';
      else if (["list", "memo", "dates"].includes(type)) control = '<textarea' + a + ' rows="2" ' + (type ===
        "dates" ? 'placeholder="YYYY-MM-DD, one date per line"' : type === "list" ?
        'placeholder="One value per line"' : "") + '>' + h(Array.isArray(v) ? v.join("\n") : v) + '</textarea>';
      else control = '<input' + a + ' type="' + type + '" ' + (type === "number" ? 'min="0" step="1"' : "") +
        ' value="' + h(v) + '">';
      return '<div class="reg-form-field"><label>' + h(label) + (type === "dates" ?
        ' <small>(YYYY-MM-DD)</small>' : "") + control + '</label></div>';
    }
    body.innerHTML = '<form><label>Record name<input required maxlength="240" name="label" value="' + h(item
        ?.label || "") + '"></label>' + fields.map(field).join("") + (item ?
        '<label>Reason for change<textarea required name="reason"></textarea></label>' : "") +
      '<p class="reg-error" role="alert"></p><footer><button type="button" class="reg-cancel">Cancel</button><button class="reg-primary" type="submit">Save record</button></footer></form>';
    const form = body.querySelector("form");

    function subrow(key, v = {}) {
      const div = document.createElement("div");
      div.className = "reg-subrow";
      div.original = v;
      if (key === "entries") div.innerHTML = '<label>Crop<input data-k="crop" required value="' + h(v.crop || "") +
        '"></label><label>Count<input data-k="count" type="number" min="0" step="1" value="' + h(v.count ?? "") +
        '"></label>';
      else div.innerHTML = '<label>Trip<select required data-k="trip_id">' + tripOptions(v.trip_id || "") +
        '</select></label><label>Arrival<input type="date" required data-k="start" value="' + h(v.start || "") +
        '"></label><label>Departure<input type="date" required data-k="end" value="' + h(v.end || "") +
        '"></label><label>Rooms<input type="number" required min="1" step="1" data-k="rooms" value="' + h(v
          .rooms ?? 1) + '"></label><label>Status<select data-k="status">' + options(["Requested", "Confirmed",
          "Cancelled"
        ].map(x => [x, x]), v.status || "Requested") + '</select></label>';
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.onclick = () => div.remove();
      div.append(remove);
      form.querySelector('[data-rows="' + key + '"]').append(div);
    }
    for (const plus of form.querySelectorAll("[data-plus]")) {
      const key = plus.dataset.plus;
      for (const v of list(f[key])) subrow(key, v);
      plus.onclick = () => subrow(key)
    }
    form.querySelector(".reg-cancel").onclick = () => d.close();
    form.onsubmit = async e => {
      e.preventDefault();
      const btn = e.submitter;
      btn.disabled = true;
      try {
        const updated = {
          record_type: "detail",
          ...f
        };
        for (const [key, label, type] of fields) {
          if (["counts", "bookings"].includes(type)) {
            updated[key] = [...form.querySelectorAll('[data-rows="' + key + '"] .reg-subrow')].map(row => {
              const v = {
                ...row.original
              };
              for (const input of row.querySelectorAll("[data-k]")) v[input.dataset.k] = input.type ===
                "number" ? (input.value === "" ? null : Number(input.value)) : input.value.trim() || null;
              if (key === "bookings" && v.end < v.start) throw Error(
              "Booking departure precedes arrival.");
              return v;
            });
            continue;
          }
          const raw = form.elements[key].value.trim();
          if (["list", "dates"].includes(type)) {
            updated[key] = [...new Set(raw.split(/\r?\n/).map(x => x.trim()).filter(Boolean))];
            if (type === "dates" && updated[key].some(s => !/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(
                s)) || new Date(s).toISOString().slice(0, 10) !== s)) throw Error("Enter each " + label
              .toLowerCase() + " value as a valid YYYY-MM-DD date.");
          } else updated[key] = raw === "" ? null : type === "number" ? Number(raw) : raw;
        }
        if (kind === "attendance" && updated.record_type === "detail") {
          if (updated.attendance_dates?.length && (!updated.officer || !updated.verification_note))
          throw Error("Enter the officer and evidence reference to verify attendance.");
          updated.verified_person_days = updated.attendance_dates?.length || null;
        }
        if (kind === "accommodation" && updated.verified_availability != null && !updated.availability_date)
          throw Error("Enter the date room availability was verified.");
        const label = form.elements.label.value.trim();
        if (!label) throw Error("Enter a record name.");
        const payload = {
          kind,
          label,
          fields: updated
        };
        if (item) Object.assign(payload, {
          version: item.version,
          reason: form.elements.reason.value.trim()
        });
        await save(item?.id || null, payload);
        d.close();
      } catch (error) {
        form.querySelector(".reg-error").textContent = error.message;
        btn.disabled = false
      }
    };
  }

  function printReport() {
    const target = window.open("", "_blank", "width=1080,height=740");
    if (!target) return;
    target.document.write('<!doctype html><title>' + h(cfg.name) +
      ' report</title><style>body{font:14px system-ui;color:#163a2b;margin:24px}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:6px;border-bottom:1px solid #ccd4ce}thead{display:table-header-group}tr{break-inside:avoid}@page{size:landscape;margin:12mm}</style><h1>' +
      h(cfg.name) + ' report</h1><p>' + h(season) + ' · ' + h(new Date().toLocaleString()) +
      ' · Last approved import ' + h(freshness || "unreported") + '</p><p>Search ' + h(query || "all") +
      ' · Record type ' + h(type || "all") + ' · ' + count(filtered.length) + ' records</p>' + table(filtered,
        true));
    target.document.close();
    target.focus();
    target.print();
  }
  host.querySelector(".reg-query").oninput = e => {
    query = e.target.value;
    page = 1;
    refresh()
  };
  host.querySelector(".reg-type").onchange = e => {
    type = e.target.value;
    page = 1;
    refresh()
  };
  host.querySelector(".reg").onchange = e => {
    if (e.target.type === "month" && e.target.value) {
      selectedMonth = e.target.value;
      refresh()
    }
  };
  host.querySelector(".reg").onclick = e => {
    const button = e.target.closest("button");
    if (!button) return;
    if (button.dataset.id) {
      const row = data.find(x => x.id === button.dataset.id);
      if (row) details(row);
      return
    }
    switch (button.dataset.reg) {
      case "view":
        view = view === "table" ? "calendar" : "table";
        break;
      case "add":
        edit();
        return;
      case "back":
        page--;
        break;
      case "next":
        page++;
        break;
      case "print":
        printReport();
        return;
      default:
        return;
    }
    refresh();
  };
  refresh();
}
