import {element} from "./visuals.js";

const nf = new Intl.NumberFormat("en-LK");
const percent = new Intl.NumberFormat("en-LK", {style: "percent", maximumFractionDigits: 1});
const palette = ["#287159", "#bd8520", "#547e95", "#8868a1", "#9b6749", "#798854", "#507b7a"];
const tones = new Map([
  ["Completed", "#217254"], ["Reviewed", "#217254"], ["Recorded", "#217254"],
  ["In Progress", "#b58426"], ["Open", "#b58426"], ["Not Completed", "#537e97"],
  ["Unreported", "#9ba8a0"]
]);
const text = value => String(value ?? "").trim() || "Unreported";

function groupRecords(rows, groupKey, seriesKey) {
  const byGroup = new Map(), totals = new Map();
  for (const row of rows) {
    const group = text(groupKey(row)), key = text(seriesKey(row));
    if (!byGroup.has(group)) byGroup.set(group, {name: group, total: 0, counts: new Map()});
    const rec = byGroup.get(group);
    rec.total++;
    rec.counts.set(key, (rec.counts.get(key) || 0) + 1);
    totals.set(key, (totals.get(key) || 0) + 1);
  }
  return {
    groups: [...byGroup.values()].sort((a,b) => b.total - a.total || a.name.localeCompare(b.name)),
    keys: [...totals.keys()].sort((a,b) => totals.get(b) - totals.get(a) || a.localeCompare(b)),
    totals
  };
}

/** Row lengths share a count scale. Composition mode normalizes within each individual row. */
function panel({title, caption, empty, unit, rows, group, series}) {
  const container = element("section", "ti-panel");
  container.setAttribute("aria-label", title);
  const head = element("header", "ti-header");
  const heading = element("div");
  heading.append(element("h2", "", title), element("p", "", caption));
  head.append(heading);
  container.append(head);
  if (!rows.length) {
    container.append(element("p", "ti-empty", empty || "No records in this selection."));
    return container;
  }
  const {groups, keys, totals} = groupRecords(rows, group, series);
  const colours = new Map(keys.map((key, i) => [key, tones.get(key) ?? palette[i % palette.length]]));
  const choice = element("div", "ti-choice");
  choice.setAttribute("role", "group");
  choice.setAttribute("aria-label", "Chart scale");
  let proportion = false;
  const count = element("button", "", "Counts"), share = element("button", "", "Shares");
  for (const b of [count, share]) { b.type = "button"; choice.append(b); }
  if (keys.length > 1) head.append(choice);
  const legend = element("ul", "ti-legend");
  for (const key of keys) {
    const item = element("li"), dot = element("i");
    dot.style.backgroundColor = colours.get(key);
    dot.setAttribute("aria-hidden", "true");
    item.append(dot, element("span", "", key), element("b", "", nf.format(totals.get(key))));
    legend.append(item);
  }
  const body = element("div", "ti-bars");
  container.append(legend, body);
  function paint() {
    count.setAttribute("aria-pressed", String(!proportion));
    share.setAttribute("aria-pressed", String(proportion));
    body.replaceChildren();
    for (const rec of groups) {
      const row = element("div", "ti-row");
      const label = element("span", "ti-label", rec.name);
      const outer = element("div", "ti-track"), bar = element("div", "ti-fill");
      bar.style.width = (proportion ? 100 : 100 * rec.total / groups[0].total) + "%";
      const desc = [];
      for (const key of keys) {
        const n = rec.counts.get(key);
        if (!n) continue;
        const mark = element("i");
        mark.style.flexGrow = String(n);
        mark.style.backgroundColor = colours.get(key);
        const detail = key + " · " + nf.format(n) + " (" + percent.format(n / rec.total) + ")";
        desc.push(detail);
        mark.title = detail;
        bar.append(mark);
      }
      outer.append(bar);
      const units = nf.format(rec.total) + " " + unit;
      const trigger = element("button", "ti-value", nf.format(rec.total));
      trigger.type = "button";
      trigger.title = "Breakdown for " + rec.name;
      trigger.setAttribute("aria-label", rec.name + " · " + units + ". Show breakdown");
      trigger.setAttribute("aria-expanded", "false");
      const breakdown = element("div", "ti-breakdown", desc.join("   ·   "));
      breakdown.hidden = true;
      trigger.addEventListener("click", () => {
        breakdown.hidden = !breakdown.hidden;
        trigger.setAttribute("aria-expanded", String(!breakdown.hidden));
      });
      outer.setAttribute("role", "img");
      outer.setAttribute("aria-label", rec.name + " · " + desc.join(", "));
      row.append(label, outer, trigger, breakdown);
      body.append(row);
    }
  }
  count.onclick = () => { proportion = false; paint(); };
  share.onclick = () => { proportion = true; paint(); };
  paint();
  return container;
}

function configuration({view, data = {}, programmes = data.programmes || [], stage = "Field Programme",
  adminEvents, issues, entries = data.entries || [], tab = "", report}) {
  if (view === "progress") return {
    title: stage + " by crop category",
    caption: "Status of the selected workflow stage across the filtered programme records.",
    unit: "programme records", rows: programmes, group: p => p.category,
    series: p => p.statuses?.[stage]
  };
  if (view === "field" && (!tab || tab === "programmes")) return {
    title: "Programme coverage by responsible unit",
    caption: "Programme counts by organizational unit and irrigation classification.",
    unit: "programme records", rows: programmes, group: p => p.unit, series: p => p.irrigation
  };
  if (view === "officers" && (!tab || tab === "profiles")) return {
    title: "Attendance records by designation",
    caption: "Counts of register rows by source designation. One officer can have multiple records.",
    unit: "attendance records", rows: entries.filter(e => e.kind === "attendance"),
    group: e => e.fields?.designation, series: e => e.fields?.record_type || "Unreported"
  };
  if (view === "sync" && Array.isArray(issues)) return {
    title: "Reconciliation by worksheet",
    caption: "Imported validation issues grouped by source worksheet and current review state.",
    unit: "issues", rows: issues, group: i => i.sheet, series: i => i.state,
    empty: "The data quality register has no recorded issues."
  };
  if (view === "admin" && Array.isArray(adminEvents)) return {
    title: "Audit activity by record type",
    caption: "Actions in the latest " + nf.format(adminEvents.length) + " audit entries.",
    unit: "events", rows: adminEvents, group: e => e.entity, series: e => e.action,
    empty: "Audit activity will appear after a recorded change."
  };
  if (view === "reports" && report) {
    const keys = report.columns || [];
    const dimension = ["Designation", "Worksheet", "Location", "Crop", "District / region", "Verified date"]
      .find(k => keys.includes(k));
    const classKey = ["State", "Record type", "Reported status"].find(k => keys.includes(k));
    if (!dimension) return null;
    return {
      title: "Report rows by " + dimension.toLowerCase(),
      caption: "Distribution of the rows in this filtered report.",
      unit: "report rows", rows: report.rows || [],
      group: r => r[keys.indexOf(dimension)],
      series: r => classKey ? r[keys.indexOf(classKey)] : "Report rows"
    };
  }
  if (view === "register") {
    const rows = entries.filter(e => e.kind === tab);
    if (tab === "trip") return {
      title: "Survey date coverage",
      caption: "Each field trip counts once according to the planned and actual dates recorded.",
      unit: "trip records", rows, group: e => e.fields?.district || e.fields?.location || "All locations",
      series: e => {
        const planned = !!e.fields?.planned_dates?.length, actual = !!e.fields?.actual_dates?.length;
        return planned ? (actual ? "Planned and actual" : "Planned dates only") : (actual ? "Actual dates only" : "Dates unreported");
      }
    };
    return {
      title: "Register row composition",
      caption: "Filtered source records grouped by type and attached validation issues.",
      unit: "register rows", rows, group: e => e.fields?.record_type || "Source record",
      series: e => e.issues?.length ? "Has source issue" : "No recorded issue"
    };
  }
  return null;
}

/** Attach to the intended panel host after its data loads. Repeated calls refresh one chart. */
export function renderTabInsights(host, context) {
  const previous = [...host.children].find(el => el.classList.contains("ti-panel"));
  const config = configuration(context);
  if (!config) { previous?.remove(); return; }
  const chart = panel(config);
  if (previous) previous.replaceWith(chart);
  else host.prepend(chart);
  return chart;
}
