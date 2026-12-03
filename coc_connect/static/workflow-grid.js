const PAGE_SIZE = 9;
const selections = new Map();
const primary = ["In Progress", "Completed", "Not Completed", "Unreported"];
const tones = {
  "In Progress": ["progress","◐"],
  "Completed": ["complete","✓"],
  "Not Completed": ["pending","◷"],
  "Unreported": ["unknown","–"]
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, text, handler) {
  const node = element("button",className,text);
  node.type = "button";
  node.onclick = handler;
  return node;
}

function statusOf(row, stage) {
  return row.statuses[stage] || "Unreported";
}

function matches(row, term) {
  return [row.crop,row.district,row.category,row.officer,row.unit,row.source]
    .filter(Boolean).join(" ").toLocaleLowerCase().includes(term);
}

export function renderWorkflowGrid(host,{rows,seasonRows=rows,stage,scope,statuses,open,change}) {
  const scopeKey = scope + ":" + stage;
  const groups = new Map(primary.map(status=>[status,[]]));
  for (const row of rows) {
    const status = statusOf(row,stage);
    if (!groups.has(status)) groups.set(status,[]);
    groups.get(status).push(row);
  }
  const totals = new Map();
  for (const row of seasonRows) {
    const status = statusOf(row,stage);
    totals.set(status,(totals.get(status)||0)+1);
    if (!groups.has(status)) groups.set(status,[]);
  }
  const showSeasonTotals = rows.length < seasonRows.length;
  const buckets = [...new Set([...primary,...statuses,...groups.keys()])]
    .filter(status=>groups.has(status));
  const remembered = selections.get(scopeKey);
  let selected = groups.has(remembered) ? remembered : buckets.find(status=>groups.get(status).length) || primary[0];
  let page = 1, dragged = null;

  const panel = element("section","wf-panel");
  panel.setAttribute("aria-label","Programmes by status");
  const head = element("div","wf-head");
  head.append(element("h2","","Programmes by status"),element("span","wf-stage",stage));
  const rail = element("div","wf-status-grid");
  rail.setAttribute("role","group");
  rail.setAttribute("aria-label","Filter programmes by status");
  const toolbar = element("div","wf-toolbar");
  const title = element("h3");
  const search = element("input","wf-search");
  search.type = "search";
  search.placeholder = "Search this status";
  search.setAttribute("aria-label","Search programmes within status");
  search.oninput = () => {page=1;draw()};
  toolbar.append(title,search);
  const grid = element("div","wf-programme-grid");
  const footer = element("div","wf-footer");
  const results = element("span","wf-range");
  results.setAttribute("role","status");
  const pages = element("nav","wf-pages");
  pages.setAttribute("aria-label","Programme pages");
  footer.append(results,pages);
  panel.append(head,rail,toolbar,grid,footer);
  host.append(panel);

  const filters = new Map();
  for (const status of buckets) {
    const [tone,symbol] = tones[status] || ["unknown","•"];
    const total = groups.get(status).length;
    const card = button("wf-status","",()=>{
      selected=status;
      selections.set(scopeKey,status);
      page=1;
      draw();
    });
    card.dataset.tone = tone;
    card.dataset.status = status;
    const seasonTotal = totals.get(status) || 0;
    const label = status+" · "+total+" programme"+(total===1?"":"s");
    card.setAttribute("aria-label",showSeasonTotals ? label+" shown, "+seasonTotal+" in season" : label);
    const caption = element("span","wf-status-name",status);
    const badge = element("span","wf-status-icon",symbol);
    badge.setAttribute("aria-hidden","true");
    card.append(caption,badge,element("strong","wf-number",total.toLocaleString()));
    if (showSeasonTotals) card.append(element("span","wf-season-total","of "+seasonTotal.toLocaleString()+" this season"));
    if (change) {
      card.ondragover = event => {
        if (!dragged || statusOf(dragged,stage)===status) return;
        event.preventDefault();
        event.dataTransfer.dropEffect="move";
        card.classList.add("wf-drop-target");
      };
      card.ondragleave = event => {
        if (!(event.relatedTarget instanceof Node) || !card.contains(event.relatedTarget)) {
          card.classList.remove("wf-drop-target");
        }
      };
      card.ondrop = event => {
        event.preventDefault();
        const row = dragged;
        clearDrag();
        if (row && statusOf(row,stage)!==status) change(row,status);
      };
    }
    filters.set(status,card);
    rail.append(card);
  }

  function clearDrag() {
    dragged=null;
    for (const card of filters.values()) card.classList.remove("wf-drop-target");
  }

  function draw(focusPage=false) {
    title.textContent = selected;
    for (const [status,card] of filters) card.setAttribute("aria-pressed",String(status===selected));
    const term=search.value.trim().toLocaleLowerCase();
    const all=groups.get(selected);
    const found=term ? all.filter(row=>matches(row,term)) : all;
    const last=Math.max(1,Math.ceil(found.length/PAGE_SIZE));
    page=Math.min(page,last);
    const start=(page-1)*PAGE_SIZE;
    grid.dataset.tone=(tones[selected]||["unknown"])[0];
    grid.replaceChildren();
    for (const row of found.slice(start,start+PAGE_SIZE)) {
      const card = button("wf-programme","",()=>open(row));
      card.append(element("strong","",row.crop || "Unreported crop"),
        element("span","",row.district || "Unreported location"));
      const meta = [row.category,row.source].filter(Boolean).join(" · ");
      if (meta) card.append(element("small","",meta));
      if (change) {
        card.draggable=true;
        card.ondragstart=event=>{
          dragged=row;
          event.dataTransfer.setData("text/plain",row.id);
          event.dataTransfer.effectAllowed="move";
        };
        card.ondragend=clearDrag;
      }
      grid.append(card);
    }
    if (!found.length) grid.append(element("p","wf-empty",term ? "No programmes match your search." :
      (totals.get(selected) ? "No programmes with this status match the active filters." : "No programmes have this status.")));
    results.textContent=found.length ? (start+1)+"–"+Math.min(start+PAGE_SIZE,found.length)+" of "+found.length.toLocaleString()+" programmes"
      : "0 programmes";
    pages.replaceChildren();
    if (last>7) {
      const jump=element("select");
      jump.setAttribute("aria-label","Go to programme page");
      for (let n=1;n<=last;n++) jump.add(new Option("Page "+n+" of "+last,String(n),false,n===page));
      jump.onchange=()=>{page=Number(jump.value);draw(true)};
      pages.append(jump);
    } else if (last>1) {
      for (let n=1;n<=last;n++) {
        const number=button("wf-page",String(n),()=>{page=n;draw(true)});
        number.setAttribute("aria-label","Page "+n);
        if (n===page) number.setAttribute("aria-current","page");
        pages.append(number);
      }
    }
    if (focusPage) pages.querySelector('[aria-current="page"],select')?.focus();
  }
  draw();
}
