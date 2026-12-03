export const STAGE_COLOURS = {
  "Field Programme":"#375bce","Collecting":"#087e80","Checking":"#bb8116","Interim Submission":"#c44483",
  "Pending Tabulation":"#8175a7","Tabulation":"#7950bd","Return After Tabulation":"#98689c",
  "Pending for Analysing":"#6e858b","Correction":"#d26d25","Analysis":"#118563","Final Sheet Checking":"#5253b1",
  "Finalizing":"#527b42","Report Writing":"#ad378a","Web Publishing":"#18543c"
};
export const DAY=86400000;
export const TRACK_HEIGHT=34, BAR_HEIGHT=27, BAR_INSET=7;
const monthFormatter=new Intl.DateTimeFormat("en-GB",{month:"long",year:"numeric",timeZone:"UTC"});
export const monthLabel=n=>monthFormatter.format(n*DAY);

export function monthStart(n,offset=0){
  const date=new Date(n*DAY);
  return Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+offset,1)/DAY;
}

export function monthStarts(first,last){
  const months=[];
  for(let n=monthStart(first);n<=last;n=monthStart(n,1))months.push(n);
  return months;
}

export function timelineExtent(ranges,today){
  let first=Infinity,last=-Infinity;
  for(const range of ranges){
    const start=day(range.start),end=day(range.end);
    if(start===null||end===null)continue;
    first=Math.min(first,start);
    last=Math.max(last,end);
  }
  const origin=monthStart(first===Infinity?today:first);
  const final=monthStart(last===-Infinity?today:last,1)-1;
  return {origin,final};
}
export function day(s){if(!/^\d{4}-\d{2}-\d{2}$/.test(s||""))return null;const n=Date.parse(s+"T00:00:00Z")/DAY;return Number.isInteger(n)&&iso(n)===s?n:null}
export function iso(n){return new Date(n*DAY).toISOString().slice(0,10)}
export const dateLabel=n=>new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"}).format(n*DAY);
export const colour=s=>STAGE_COLOURS[s]||"#607889";
export function makeLanes(items,groupKey,closed){
  const groups=new Map(),rows=[],positions=new Map();let top=0;
  function append(row,height){rows.push({...row,top,height,index:rows.length});top+=height}
  for(const s of items){
    const g=s[groupKey]||"Unreported";if(!groups.has(g))groups.set(g,new Map());
    const key=s.programme_id||JSON.stringify([s.sheet,s.row]);
    const group=groups.get(g);if(!group.has(key))group.set(key,[]);group.get(key).push(s)
  }
  for(const [name,list] of [...groups].sort(([a],[b])=>a.localeCompare(b))){
    append({type:"group",name,count:list.size},32);
    if(closed.has(name))continue;
    for(const segments of list.values()){
      const first=segments[0],tracks=[],bars=[];
      for(const kind of ["planned","actual"]){
        const last=[],offset=tracks.length;
        const sorted=segments.filter(s=>s.kind===kind&&day(s.start)!==null&&day(s.end)!==null).sort((a,b)=>a.start.localeCompare(b.start)||a.end.localeCompare(b.end));
        for(const s of sorted){
          let t=last.findIndex(end=>end<s.start);if(t<0)t=last.length;
          last[t]=s.end;const level=offset+t;bars.push({s,level});positions.set(s.id,{top:top+BAR_INSET+level*TRACK_HEIGHT});
        }
        tracks.push(...last);
      }
      append({type:"programme",first,bars},Math.max(52,tracks.length*TRACK_HEIGHT+BAR_INSET*2))
    }
  }
  return {rows,positions,height:top}
}
export function visibleRows(rows,start,end){
  let lo=0,hi=rows.length;
  while(lo<hi){const m=(lo+hi)>>1;if(rows[m].top+rows[m].height<start)lo=m+1;else hi=m}
  const out=[];while(lo<rows.length&&rows[lo].top<end)out.push(rows[lo++]);return out
}
export function makeDrafts(){
  const edits=new Map(),undo=[],redo=[];
  const apply=(key,value)=>value?edits.set(key,value):edits.delete(key);
  return {edits,undo,redo,set(s,next){
    const value=next.start===s.start&&next.end===s.end?null:{...next,version:s.version};
    const prev=edits.get(s.id);undo.push({key:s.id,prev,value});redo.length=0;apply(s.id,value)
  },step(back){const a=back?undo:redo,b=back?redo:undo;const v=a.pop();if(v){apply(v.key,back?v.prev:v.value);b.push(v)}},
  clear(){edits.clear();undo.length=redo.length=0}}
}
