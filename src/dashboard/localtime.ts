/**
 * Times in the viewer's own time zone. The page is built once on a server in UTC, so every kickoff
 * is written as a <time> holding the exact instant, with UTC text as the fallback; the page's
 * script rewrites the text in the browser's zone and moves each game under the date it falls on
 * there. Without the script the page still reads correctly, in UTC.
 */
const e = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);

export type TimeFormat = "clock" | "dayclock" | "full";

const FALLBACK: Record<TimeFormat, Intl.DateTimeFormatOptions> = {
  clock: { hour: "2-digit", minute: "2-digit" },
  dayclock: { weekday: "short", hour: "2-digit", minute: "2-digit" },
  full: { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" },
};

/** A kickoff or other instant: the browser shows it in local time; the text before that is UTC. */
export function at(value: Date | string | null | undefined, format: TimeFormat = "clock") {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const text = d.toLocaleString("en-GB", { ...FALLBACK[format], timeZone: "UTC" }).replace(",", "");
  return `<time datetime="${e(d.toISOString())}" data-f="${format}">${e(text)}${format === "clock" ? "" : " UTC"}</time>`;
}

/** The ISO instant a row of a day list starts at, for the script to file it under a local date. */
export const kick = (value: Date | string | null | undefined) => {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : ` data-kick="${e(d.toISOString())}"`;
};

/** Runs before the folding script: rewrites every <time>, then regroups each day list by local date. */
export const LOCAL_SCRIPT = `
(()=>{
  const F={clock:{hour:"2-digit",minute:"2-digit"},dayclock:{weekday:"short",hour:"2-digit",minute:"2-digit"},full:{weekday:"short",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}};
  for(const t of document.querySelectorAll("time[data-f]")){const d=new Date(t.getAttribute("datetime"));if(Number.isFinite(d.getTime()))t.textContent=d.toLocaleString("en-GB",F[t.dataset.f]||F.clock).replace(",","")}
  let zone="";try{zone=Intl.DateTimeFormat().resolvedOptions().timeZone||""}catch{}
  for(const z of document.querySelectorAll("[data-zone]"))z.textContent=zone?"Times in your time zone ("+zone.replace(/_/g," ")+")":"Times in your time zone";
  for(const th of document.querySelectorAll("th[data-time]"))th.textContent="Time";
  const pad=(n)=>String(n).padStart(2,"0");
  const localDay=(iso)=>{const d=new Date(iso);return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())};
  const title=(day)=>new Date(day+"T12:00:00").toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long"});
  const path=(el,root)=>{const p=[];while(el!==root){p.unshift([...el.parentElement.children].indexOf(el));el=el.parentElement}return p};
  const follow=(root,p)=>p.reduce((el,i)=>el&&el.children[i],root);
  const lists=new Set([...document.querySelectorAll(".day")].map((d)=>d.parentElement));
  for(const list of lists){
    const days=()=>[...list.children].filter((x)=>x.classList.contains("day"));
    const rows=days().flatMap((d)=>[...d.querySelectorAll("[data-kick]")]);
    if(!rows.some((r)=>localDay(r.dataset.kick)!==r.closest(".day").dataset.day))continue;
    for(const r of rows){
      const want=localDay(r.dataset.kick);const from=r.closest(".day");if(from.dataset.day===want)continue;
      const where=path(r.parentElement,from);
      let to=days().find((d)=>d.dataset.day===want);
      if(!to){to=from.cloneNode(true);to.dataset.day=want;const h=to.querySelector(":scope>h3");if(h)h.textContent=title(want);
        const box=follow(to,where);for(const x of [...box.querySelectorAll(":scope>[data-kick]")])x.remove();list.insertBefore(to,from)}
      const box=follow(to,where)||to;const t=Date.parse(r.dataset.kick);
      box.insertBefore(r,[...box.querySelectorAll(":scope>[data-kick]")].find((x)=>Date.parse(x.dataset.kick)>t)||null);
    }
    for(const d of days()){if(!d.querySelector("[data-kick], tbody>tr, .an-game"))d.remove()}
    const mark=document.createComment("");list.insertBefore(mark,days()[0]);
    for(const d of days().sort((a,b)=>a.dataset.day.localeCompare(b.dataset.day)))list.insertBefore(d,mark);
    mark.remove();
  }
})();
`;
