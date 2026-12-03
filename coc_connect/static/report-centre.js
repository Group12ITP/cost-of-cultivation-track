import {loadingPanel,errorPanel} from "./workspace.js";
import {compareReport} from "./comparison.js";
import {renderTabInsights} from "./tab-insights.js";
import {renderReportVisual} from "./visuals.js";
import {renderReportMap} from "./district-map.js";
const reports = {
  season: "Seasonal programme progress",
  district: "District progress",
  crop: "Crop progress",
  attendance: "Officer attendance",
  days: "Verified person-days",
  collection: "Questionnaire collection",
  sample: "Sample achievement",
  trips: "Planned and actual field trips",
  delay: "Delayed activities",
  analysis: "Pending analysis",
  publication: "Publication status",
  accommodation: "Accommodation facilities",
  quality: "Data quality"
};

function el(tag, text) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  return n
}
export async function renderReports(host, {
  seasonId,
  filters,
  stage,
  api,
  canExport
}) {
  const toolbar = el("div");
  toolbar.className = "filters report-progress-toolbar";
  const sel = el("select");
  sel.setAttribute("aria-label", "Report type");
  for (const [k, v] of Object.entries(reports)) sel.add(new Option(v, k));
  const query = el("input");
  query.placeholder = "Search report rows";
  query.setAttribute("aria-label", "Report search");
  const run = el("button", "Run report");
  run.className = "primary";
  toolbar.append(sel, query, run);
  const box = el("section");
  box.className = "card";
  host.append(toolbar, box);
  let requestNumber=0;
  async function load() {
    const sequence=++requestNumber;
    const selected = {
      kind: sel.value,
      query: query.value,
      filters,
      stage
    };
    run.disabled = true;
    box.setAttribute("aria-busy","true");
    box.replaceChildren(loadingPanel("Compiling report","reports"));
    try {
      const r = await api("/api/seasons/" + seasonId + "/reports/screen", "POST", selected);
      if(sequence!==requestNumber)return;
      box.replaceChildren(el("h2", r.title), el("p", r.season + " · " + r.rows.length + " rows · " + r.basis),
        el("small", "Generated " + r.generated + " · Last approved import " + (r.freshness || "unreported")));
      const actions = el("div");
      actions.className = "actions";
      if (canExport)
        for (const format of ["xlsx", "pdf"]) {
          const b = el("button", "Download " + format.toUpperCase());
          b.onclick = async () => {
            b.disabled = true;
            try {
              const res = await fetch("/api/seasons/" + seasonId + "/reports/" + format, {
                method: "POST",
                headers: {
                  "x-coc-request": "workspace",
                  "Content-Type": "application/json"
                },
                body: JSON.stringify(selected)
              });
              if (!res.ok) throw Error("Export failed (" + res.status + ")");
              const url = URL.createObjectURL(await res.blob()),
                a = el("a");
              a.href = url;
              a.download = "COC-" + selected.kind + "." + format;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 10000)
            } catch (e) {
              box.append(el("p", e.message))
            } finally {
              b.disabled = false
            }
          };
          actions.append(b)
        }
      box.append(actions);
      compareReport(box,r,selected.kind);
      renderReportVisual(box,r,selected.kind);
      if(!box.querySelector(".report-viz")){const visual=el("div");renderTabInsights(visual,{view:"reports",report:r,tab:selected.kind});box.append(visual)}
      function reportTable(rows) {
        const wrap = el("div");
        wrap.className = "tablebox";
        const table = el("table");
        const head = table.createTHead().insertRow();
        for (const label of r.columns) head.append(el("th",label));
        const body = table.createTBody();
        for (const row of rows) {
          const tr = body.insertRow();
          for (const value of row) tr.append(el("td",value ?? "Unreported"));
        }
        wrap.append(table);
        return wrap;
      }
      renderReportMap(box,r,{kind:selected.kind,openRecords:(name,rows)=>{
        const modal = el("dialog");
        modal.className = "dm-report-dialog";
        modal.setAttribute("aria-label",name+" report rows");
        const top = el("header");
        top.className = "cardhead";
        const close = el("button","Close");
        close.onclick = () => modal.close();
        top.append(el("h2",name+" report rows"),close);
        modal.append(top,reportTable(rows));
        modal.addEventListener("close",() => modal.remove(),{once:true});
        document.body.append(modal);
        modal.showModal();
      }});
      box.append(reportTable(r.rows));
      if (!r.rows.length) box.append(el("p", "No matching reported records."))
    } catch (e) {
      if(sequence===requestNumber)box.replaceChildren(errorPanel(e.message,load));
    } finally {
      if(sequence===requestNumber){run.disabled=false;box.removeAttribute("aria-busy")}
    }
  }
  sel.onchange = load;
  run.onclick = load;
  query.onkeydown = e => {
    if (e.key === "Enter") load()
  };
  await load()
}
