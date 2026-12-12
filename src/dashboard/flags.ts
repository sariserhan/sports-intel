/**
 * A competition's country flag, for where there is no league logo: the code's prefix names the
 * country (ger.2 and de.1 are Germany), England and Scotland have their own, UEFA's cups Europe's,
 * the CFL Canada's, and the American leagues, which have no prefix, the USA's. The same table as
 * builder.client.js flagOf, plus the frozen model's own codes (en.1, es.1, …).
 */
const FLAGS: Readonly<Record<string, string>> = {
  arg: "AR", aus: "AU", aut: "AT", bel: "BE", bra: "BR", chi: "CL", den: "DK", esp: "ES", fra: "FR", ger: "DE", gre: "GR", ita: "IT", jpn: "JP",
  ksa: "SA", ned: "NL", nor: "NO", por: "PT", rsa: "ZA", swe: "SE", tur: "TR", usa: "US", uefa: "EU", cfl: "CA",
  es: "ES", it: "IT", de: "DE", fr: "FR", tr: "TR", nl: "NL", pt: "PT", gr: "GR",
};
const SUBDIVISION: Readonly<Record<string, string>> = { eng: "gbeng", en: "gbeng", sco: "gbsct" };

export function flagOf(code: string): string {
  const pre = code.split(".")[0]!;
  const sub = SUBDIVISION[pre];
  if (sub) return String.fromCodePoint(0x1f3f4, ...[...sub].map((c) => 0xe0000 + c.charCodeAt(0)), 0xe007f);
  const iso = FLAGS[pre] ?? (code.includes(".") ? "" : "US");
  return iso ? String.fromCodePoint(...[...iso].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : "";
}

/** The flag in a crest-sized slot, so a league without a logo lines up with those that have one. */
export const flagCrest = (code: string) => {
  const flag = flagOf(code);
  return flag ? `<span class="crest flag-crest" aria-hidden="true">${flag}</span>` : `<span class="crest" aria-hidden="true"></span>`;
};

export const FLAG_STYLE = `.flag-crest{font-size:14px;line-height:1;text-align:center;overflow:visible;vertical-align:-2px}`;
