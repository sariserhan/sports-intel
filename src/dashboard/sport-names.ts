/**
 * Sport names in the reader's own usage. The page is built once, in British usage ("Football",
 * "American football"); a reader in the United States sees "Soccer" and "Football" instead. Each
 * name is written inside a marked span, so the switch never touches a team, a league ("College
 * football") or a headline ("fantasy football").
 */

const e = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);

/** Ready HTML that an escaping helper passes through unchanged. */
export class Markup {
  constructor(readonly html: string) {}
  toString() { return this.html; }
}

/** The sports whose name changes in the US, by the page's sport key. */
const SWITCHED = new Set(["soccer", "football"]);

/** A sport's name, marked so the page can switch it for a reader in the US. */
export function sportTag(key: string, label: string) {
  return SWITCHED.has(key) ? `<span data-sn="${e(key)}">${e(label)}</span>` : e(label);
}
export const sportMarkup = (key: string, label: string) => new Markup(sportTag(key, label));

/**
 * Runs first on the page. SI_US: the reader is in the US, by the browser's time zone, or by its
 * language where the zone is unknown. SI_SPORT(key, name): a sport's name for the reader, for the
 * tabs drawn by script. Then every marked name on the page is switched.
 */
export const SPORT_NAMES_SCRIPT = `
(()=>{
  const US_ZONE=/^(America\\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Juneau|Sitka|Metlakatla|Yakutat|Nome|Adak|Boise|Detroit|Menominee|Puerto_Rico|Indiana\\/.+|Kentucky\\/.+|North_Dakota\\/.+)|Pacific\\/(Honolulu|Guam|Saipan|Pago_Pago)|US\\/.+)$/;
  const usViewer=(zone,lang)=>zone?US_ZONE.test(zone):/-US$/i.test(lang||"");
  let zone="",lang="";try{zone=Intl.DateTimeFormat().resolvedOptions().timeZone||""}catch{}try{lang=navigator.language||""}catch{}
  const us=usViewer(zone,lang);
  const US={soccer:"Soccer",football:"Football"};
  const name=(key,text)=>{if(!us||!US[key])return text;const t=US[key];return text&&text[0]===text[0].toLowerCase()?t.toLowerCase():t};
  window.SI_US=us;window.SI_SPORT=name;window.SI_US_VIEWER=usViewer;
  if(us&&typeof document==="object")for(const el of document.querySelectorAll("[data-sn]"))el.textContent=name(el.dataset.sn,el.textContent);
})();
`;
