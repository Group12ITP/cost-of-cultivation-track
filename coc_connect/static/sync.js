import {compareIssues} from "./comparison.js";
import {renderTabInsights} from "./tab-insights.js";
const pageSize = 20;
const number = new Intl.NumberFormat("en-LK");
const time = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Colombo"
});

function el(tag, css, text) {
  const element = document.createElement(tag);
  if (css) element.className = css;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(label, action, css = "sync-button") {
  const b = el("button", css, label);
  b.type = "button";
  b.addEventListener("click", action);
  return b;
}

function dateText(raw) {
  if (!raw) return "Awaiting approval";
  const d = new Date(/(?:Z|[+-]\d\d:\d\d)$/i.test(raw) ? raw : raw + "Z");
  return Number.isFinite(d.getTime()) ? time.format(d) : String(raw);
}

function display(value) {
  if (value === null || value === undefined) return "Unreported";
  return typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
}

function identity(group, row) {
  if (group === "segments") return JSON.stringify([group, row.sheet, row.source, row.stage]);
  return JSON.stringify([group, row.kind, row.sheet, row.row]);
}
const groups = ["programmes", "segments", "entries"];

function summary(data, group) {
  switch (group) {
    case "programmes":
      return [data.crop, data.district, data.irrigation].filter(Boolean).join(" · ");
    case "segments":
      return [data.stage || "Unresolved stage", data.crop, data.district].filter(Boolean).join(" · ");
    case "entries":
      return data.label;
    case "formulas":
      return data.formula || "Shared formula reference";
    default:
      return data.message;
  }
}

function dataset(preview, group) {
  return (preview[group] || []).map(row => ({
    sheet: row.sheet,
    source: row.source ?? row.row,
    label: summary(row, group),
    state: ({
      programmes: row.statuses?.["Field Programme"],
      segments: row.start ? row.kind : "Needs review",
      entries: row.record_type || "Source record",
      issues: row.state || "Needs review",
      formulas: row.cached === null ? "Missing cache" : "Cached value",
      changes: "Conflict"
    })[group],
    row,
    group
  }));
}

function connection(name, status) {
  const item = el("div", "sync-connection");
  item.append(el("strong", "", name), el("span", "sync-tag", status));
  return item;
}

function card(title) {
  const item = el("section", "sync-card");
  item.append(el("h3", "", title));
  return item;
}

function table(headings) {
  const wrap = el("div", "sync-scroll"),
    grid = el("table", "sync-table");
  const head = grid.createTHead().insertRow();
  for (const label of headings) head.append(el("th", "", label));
  wrap.append(grid);
  return {
    wrap,
    body: grid.createTBody()
  };
}

/** Import preview, persisted reconciliation cases and immutable upload history. */
export async function renderSync(host, {
  api,
  refresh
}) {
  const root = el("section", "sync-root"),
    header = el("div", "sync-top");
  header.append(el("h2", "", "Data synchronization"));
  const live = el("p", "sync-live");
  live.setAttribute("role", "status");
  const area = el("div", "sync-body"),
    dialog = el("dialog", "sync-dialog");
  root.append(header, live, area, dialog);
  host.replaceChildren(root);
  let history = [],
    issues = [],
    canImport = false,
    activeId = null,
    current = null,
    changed = [];
  let section = "History",
    filter = "",
    sheet = "",
    group = "programmes",
    page = 0;
  let busy = false;
  const cache = new Map();

  function message(text, error = false) {
    live.textContent = text;
    live.classList.toggle("sync-error", error);
  }
  async function perform(action) {
    if (busy) return;
    busy = true;
    root.setAttribute("aria-busy", "true");
    try {
      await action();
    } catch (e) {
      message(e.message || "The request could not be completed.", true);
    } finally {
      busy = false;
      root.removeAttribute("aria-busy");
    }
  }

  function modal(title) {
    dialog.replaceChildren();
    const line = el("div", "sync-modal-head"),
      heading = el("h3", "", title);
    heading.id = "sync-modal-title";
    dialog.setAttribute("aria-labelledby", heading.id);
    line.append(heading, button("Close", () => dialog.close()));
    dialog.append(line);
    if (!dialog.open) dialog.showModal();
    return dialog;
  }

  function field(target, label, value) {
    const item = el("div", "sync-field");
    item.append(el("h4", "", label), el("pre", "", display(value)));
    target.append(item);
  }
  async function load() {
    const me = await api("/api/me");
    canImport = (me.permissions || []).includes("import");
    [history, issues] = await Promise.all([
      canImport ? api("/api/imports") : Promise.resolve([]), api("/api/issues")
    ]);
  }
  async function fetchBatch(id) {
    if (!cache.has(id)) cache.set(id, await api("/api/imports/" + encodeURIComponent(id)));
    return cache.get(id);
  }
  async function calculateChanges(preview, id) {
    const prior = new Map();
    // Approval retains the first accepted external mapping. Walk in approval
    // order so subsequent disputed imports never replace that comparison value.
    const target = history.find(h => h.id === id);
    const approved = history.filter(h => h.state === "approved" && h.id !== id &&
      (!target?.approved || h.approved <= target.approved)).sort((a, b) => String(a.approved).localeCompare(
      String(b.approved)));
    for (const h of approved) {
      const old = await fetchBatch(h.id);
      for (const type of groups)
        for (const row of old[type] || []) {
          const key = identity(type, row);
          if (!prior.has(key)) prior.set(key, row);
        }
    }
    const conflicts = [];
    for (const type of groups)
      for (const row of preview[type] || []) {
        const old = prior.get(identity(type, row));
        if (old && JSON.stringify(stable(old)) !== JSON.stringify(stable(row))) {
          conflicts.push({
            sheet: row.sheet,
            source: row.source ?? row.row,
            original: row,
            normalized: old,
            message: "Mapped source record changed",
            resolution: "Compare the incoming and accepted records. Approval preserves the existing register value."
          });
        }
      }
    return conflicts;
  }
  async function openBatch(id) {
    message("Reading the workbook preview…");
    const next = await fetchBatch(id);
    const conflicts = await calculateChanges(next, id);
    current = next;
    activeId = id;
    changed = conflicts;
    section = "Preview";
    group = "programmes";
    filter = "";
    sheet = "";
    page = 0;
    message("");
    draw();
  }

  function uploadButton() {
    const input = el("input");
    input.type = "file";
    input.accept = ".xlsx";
    input.hidden = true;
    const choose = button("Upload workbook", () => input.click(), "sync-button sync-primary");
    input.addEventListener("change", () => perform(async () => {
      const file = input.files[0];
      if (!file) return;
      input.value = "";
      message("Reading workbook and preparing the preview…");
      const response = await fetch("/api/imports?filename=" + encodeURIComponent(file.name), {
        method: "POST",
        body: file,
        headers: {
          "x-coc-request": "workspace"
        },
        credentials: "same-origin"
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(typeof error.detail === "string" ? error.detail : "Upload failed (" + response
          .status + ").");
      }
      const batch = await response.json();
      await load();
      await openBatch(batch.id);
      message(batch.state === "approved" ? "This workbook already has an approved snapshot." :
        "Workbook preview is ready for review.");
    }));
    header.append(input, choose);
  }

  function navigation() {
    const nav = el("nav", "sync-nav");
    nav.setAttribute("aria-label", "Synchronization views");
    const labels = canImport ? ["History", "Preview", "Data quality", "Connections"] : ["Data quality",
      "Connections"
    ];
    for (const name of labels) {
      const b = button(name, () => {
        section = name;
        page = 0;
        sheet = "";
        filter = "";
        message("");
        draw();
      }, "sync-tab");
      b.setAttribute("aria-current", name === section ? "page" : "false");
      nav.append(b);
    }
    return nav;
  }

  function sourceHistory() {
    const box = card("Import history");
    const latest = history.find(h => h.approved);
    if (latest) box.append(el("p", "sync-sub", "Last approved import · " + dateText([...history].filter(h => h
      .approved).sort((a, b) => String(b.approved).localeCompare(String(a.approved)))[0].approved)));
    if (!history.length) box.append(el("p", "sync-empty",
      "Upload an Excel workbook to prepare its first preview."));
    else {
      const {
        wrap,
        body
      } = table(["Workbook", "Received", "State", "Approval", ""]);
      for (const h of history) {
        const tr = body.insertRow();
        tr.append(el("td", "", h.filename), el("td", "", dateText(h.created)), el("td", "", h.state), el("td",
          "", dateText(h.approved)));
        tr.insertCell().append(button("Inspect", () => perform(() => openBatch(h.id))));
      }
      box.append(wrap);
    }
    area.append(box);
  }

  function details(item) {
    const row = item.row,
      d = modal(item.label || "Source detail");
    d.append(el("p", "sync-sub", item.sheet + " · " + item.source + " · " + item.state));
    if (item.group === "formulas") {
      field(d, "Formula text", row.formula);
      field(d, "Cached workbook value", row.cached);
    } else if (item.group === "issues" || item.group === "changes") {
      field(d, item.group === "changes" ? "Incoming record" : "Original value", row.original);
      field(d, item.group === "changes" ? "Accepted source record" : "Normalized value", row.normalized);
      field(d, row.state === "Reviewed" ? "Review note" : "Suggested resolution", row.resolution);
      if (canImport && row.id && row.state === "Open") {
        const form = el("form", "sync-form"),
          label = el("label", "", "Review note"),
          input = el("textarea");
        input.required = true;
        input.maxLength = 120;
        label.append(input);
        const submit = el("button", "sync-button sync-primary", "Mark reviewed");
        submit.type = "submit";
        form.append(label, submit);
        form.addEventListener("submit", event => {
          event.preventDefault();
          perform(async () => {
            const name = input.value.trim();
            if (!name) {
              input.focus();
              return;
            }
            await api("/api/issues/" + encodeURIComponent(row.id) + "/resolve", "POST", {
              name
            });
            issues = await api("/api/issues");
            dialog.close();
            draw();
            message("Review note saved.");
          });
        });
        d.append(form);
      }
    } else if (item.group === "programmes") {
      field(d, "Original worksheet row", row.raw);
      const {
        raw,
        ...normalized
      } = row;
      field(d, "Normalized programme", normalized);
    } else {
      field(d, item.group === "segments" ? "Timeline segment" : "Mapped source record", row);
    }
  }

  function approve() {
    const d = modal("Approve workbook import");
    d.append(el("p", "", number.format(current.programmes.length) + " programme rows and " +
      number.format(current.entries.length) + " register entries are in this preview."));
    d.append(el("p", "", number.format(current.issues.length) + " validation issues and " +
      number.format(changed.length) + " changed source records will be retained for review."));
    d.append(button("Approve import", () => perform(async () => {
      await api("/api/imports/" + encodeURIComponent(activeId) + "/approve", "POST");
      dialog.close();
      cache.delete(activeId);
      await load();
      await openBatch(activeId);
      message("Import approved. The validated records are available in the workspace.");
      if (refresh) await refresh();
    }), "sync-button sync-primary"));
  }

  function listing(items, box) {
    const controls = el("div", "sync-controls"),
      query = el("input"),
      choose = el("select");
    query.type = "search";
    query.placeholder = "Search records or cell references";
    query.value = filter;
    query.setAttribute("aria-label", "Search records");
    choose.setAttribute("aria-label", "Worksheet");
    choose.add(new Option("All worksheets", ""));
    for (const key of [...new Set(items.map(i => i.sheet))].sort()) choose.add(new Option(key, key));
    choose.value = sheet;
    const content = el("div", "sync-data");
    controls.append(query, choose);
    box.append(controls, content);
    const searchable = items.map(i => [i, JSON.stringify(i.row).toLocaleLowerCase()]);

    function redraw() {
      const text = filter.toLocaleLowerCase().trim();
      const visible = searchable.filter(([i, index]) => (!sheet || i.sheet === sheet) && (!text || index
        .includes(text)));
      const count = visible.length;
      page = Math.max(0, Math.min(page, Math.ceil(count / pageSize) - 1));
      const {
        wrap,
        body
      } = table(["Source", "Cell / row", "Record", "Status", ""]);
      for (const [item] of visible.slice(page * pageSize, (page + 1) * pageSize)) {
        const tr = body.insertRow();
        tr.append(el("td", "", item.sheet), el("td", "sync-cell", item.source), el("td", "", item.label), el(
          "td", "", item.state));
        tr.insertCell().append(button("Details", () => details(item), "sync-link"));
      }
      const pager = el("div", "sync-pager"),
        prev = button("Previous", () => {
          page--;
          redraw();
        }),
        next = button("Next", () => {
          page++;
          redraw();
        });
      prev.disabled = page === 0;
      next.disabled = (page + 1) * pageSize >= count;
      const start = count ? page * pageSize + 1 : 0;
      pager.append(el("span", "", number.format(start) + "–" + number.format(Math.min(count, (page + 1) *
        pageSize)) + " of " + number.format(count)), prev, next);
      content.replaceChildren(count ? wrap : el("p", "sync-empty", "No matching records."), pager);
    }
    query.addEventListener("input", () => {
      filter = query.value;
      page = 0;
      redraw();
    });
    choose.addEventListener("change", () => {
      sheet = choose.value;
      page = 0;
      redraw();
    });
    redraw();
  }

  function worksheetCoverage(parent) {
    const names = {programmes:"Programmes", segments:"Timelines", entries:"Registers", formulas:"Formulas", issues:"Validation"};
    const counts = new Map(current.sheets.map(title => [title,{}]));
    for (const group of Object.keys(names)) {
      for (const record of current[group] || []) {
        const values = counts.get(record.sheet);
        if (values) values[group] = (values[group] || 0) + 1;
      }
    }
    const {wrap,body} = table(["Worksheet", ...Object.values(names)]);
    for (const [title, values] of counts.entries()) {
      const row = body.insertRow();
      row.append(el("th","",title));
      for (const group of Object.keys(names)) {
        const cell = row.insertCell();
        if (!values[group]) { cell.textContent = "—"; continue; }
        const drill = button(number.format(values[group]), () => {
          page = 0;
          filter = "";
          sheet = title;
          showGroup(group);
        });
        drill.setAttribute("aria-label",names[group] + " in " + title);
        cell.append(drill);
      }
    }
    parent.append(el("p","sync-sub","Mapped source records by worksheet. Validation links show the evidence that requires review."),wrap);
  }

  function showGroup(key) {
    group = key;
    draw();
  }

  function preview() {
    if (!current) {
      const box = card("Workbook preview");
      box.append(el("p", "sync-empty", "Inspect a workbook in import history or upload a workbook."));
      area.append(box);
      return;
    }
    const box = card(history.find(h => h.id === activeId)?.filename || "Workbook preview");
    const meta = el("div", "sync-preview-meta");
    meta.append(el("span", "sync-tag", current.state), el("span", "", current.sheets.length + " worksheets"));
    if (current.state === "preview") meta.append(button("Approve import", approve, "sync-button sync-primary"));
    const source = el("a","sync-button","Download source workbook");
    source.href = "/api/imports/" + encodeURIComponent(activeId) + "/source";
    meta.append(source);
    box.append(meta);
    const metrics = el("div", "sync-metrics");
    for (const [season, values] of Object.entries(current.metrics || {})) {
      const item = el("div");
      item.append(el("strong", "", season), el("p", "", number.format(values.completed) + " / " + number.format(
          values.programmes) + " field programmes completed"),
        el("small", "", number.format(values.questionnaires) + " questionnaires across " + number.format(values
          .reported) + " reporting records"));
      metrics.append(item);
    }
    box.append(metrics);
    const choices = el("div", "sync-groups");
    const data = {
      ...current,
      changes: changed
    };
    for (const [key, name] of Object.entries({
        programmes: "Programmes",
        segments: "Timelines",
        entries: "Registers",
        formulas: "Formulas",
        issues: "Validation",
        changes: "Source changes"
      })) {
      const b = button(name + " (" + number.format(data[key]?.length || 0) + ")", () => {
        group = key;
        page = 0;
        sheet = "";
        filter = "";
        draw();
      }, "sync-chip");
      b.setAttribute("aria-pressed", String(group === key));
      choices.append(b);
    }
    const coverage = button("Worksheet coverage", () => showGroup("coverage"), "sync-chip");
    coverage.setAttribute("aria-pressed", String(group === "coverage"));
    choices.append(coverage);
    const review = dataset(data, "segments").filter(({row}) => !row.start || !row.end || !row.stage);
    const reviewButton = button("Timeline review (" + number.format(review.length) + ")",
      () => { page = 0; sheet = ""; filter = ""; showGroup("timelineReview"); }, "sync-chip");
    reviewButton.setAttribute("aria-pressed", String(group === "timelineReview"));
    choices.append(reviewButton);
    box.append(choices);
    if (group === "coverage") worksheetCoverage(box);
    else if (group === "timelineReview") {
      box.append(el("p", "sync-sub", "These workbook ranges still need confirmed dates, a stage, or a sheet decision."));
      listing(review, box);
    } else listing(dataset(data, group), box);
    area.append(box);
  }

  function draw() {
    area.replaceChildren(navigation());
    if(section==="History"||section==="Data quality")compareIssues(area,issues);
    const visual=el("div");renderTabInsights(visual,{view:"sync",issues});if(visual.children.length)area.append(visual);
    if (section === "History") sourceHistory();
    if (section === "Preview") preview();
    if (section === "Connections") {
      const box = card("Data sources");
      box.append(connection("Local Excel workbook", "Available"), connection("Google Sheets", "Unconfigured"),
        connection("Microsoft 365 Excel", "Unconfigured"));
      area.append(box);
    }
    if (section === "Data quality") {
      const box = card("Data quality register");
      box.append(el("p", "sync-sub", number.format(issues.filter(i => i.state === "Open").length) + " open · " +
        number.format(issues.filter(i => i.state === "Reviewed").length) + " reviewed"));
      listing(dataset({
        issues
      }, "issues"), box);
      area.append(box);
    }
  }
  message("Loading synchronization history…");
  await perform(async () => {
    await load();
    if (canImport) uploadButton();
    else section = "Data quality";
    message("");
    draw();
  });
}
