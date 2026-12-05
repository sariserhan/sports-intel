"""Local press for the week's games: headlines from each league's own country, in its own language,
matched to the two teams and tagged when they speak of injuries, bans, the coach, the fans or a crisis.

usage: press.py [--no-fetch | --fetch-only] [--board out/weekly.json] [--log out/press_log.json] [--out out/press.json]

Sources are free RSS feeds of national sports papers and broadcasters (Gazzetta, Marca, kicker,
L'Equipe, NOS-era Dutch sites, Record, A Spor, ...) and ESPN's news API for the American sports, MLS
and Saudi Arabia, where no local feed answered. Only the headline, link, publisher and time are kept,
never the article; the page links to the original and to a translation of it.

No headline changes a chance. One rule the owner asked for (5 Dec 2026) uses them: a football side
whose own papers report fan unrest, a coach under threat or a crisis in the week before kickoff is
held back, like a cold side (holds(), applied by weekly.py). It is untested: review.py archives
the legs it holds and scores them, so the record shows whether holding them helped. Every headline is logged with the time
it was first seen (press_log.json, ten days, its own cache) so a later test can ask whether a tag
(say, fans protesting or a coach under threat) says anything the closing price did not."""
import datetime as dt,email.utils,gzip,html,json,os,re,sys,unicodedata,urllib.request
import xml.etree.ElementTree as ET
import concurrent.futures as cf

HERE=os.path.dirname(os.path.abspath(__file__))
LOG=os.path.join(HERE,"out","press_log.json")
OUT=os.path.join(HERE,"out","press.json")
BOARD=os.path.join(HERE,"out","weekly.json")
KEEP_DAYS=10
BEFORE_DAYS=7
PER_TEAM=4
# Topics that hold back the side they name (football only); injuries and bans are shown, not held,
# since most big clubs have one every week.
HOLD_TAGS={"fans":"fan unrest","coach":"coach under threat","crisis":"crisis"}
UA="Mozilla/5.0 (compatible; private news reader)"
ESPN="https://site.api.espn.com/apis/site/v2/sports/{}/news?limit=50"

# Country (a competition code's prefix) -> its feeds: (publisher, language, url).
FEEDS={
 "eng":[("BBC Sport","en","https://feeds.bbci.co.uk/sport/football/rss.xml"),("BBC Sport","en","https://feeds.bbci.co.uk/sport/football/championship/rss.xml"),
        ("BBC Sport","en","https://feeds.bbci.co.uk/sport/football/league-one/rss.xml"),("BBC Sport","en","https://feeds.bbci.co.uk/sport/football/league-two/rss.xml"),
        ("BBC Sport","en","https://feeds.bbci.co.uk/sport/football/national-league/rss.xml"),("BBC Sport","en","https://feeds.bbci.co.uk/sport/football/fa-cup/rss.xml"),
        ("The Guardian","en","https://www.theguardian.com/football/rss")],
 "sco":[("BBC Sport","en","https://feeds.bbci.co.uk/sport/football/scottish/rss.xml")],
 "ita":[("La Gazzetta dello Sport","it","https://www.gazzetta.it/rss/calcio.xml"),("Corriere dello Sport","it","https://www.corrieredellosport.it/rss/calcio"),
        ("ANSA","it","https://www.ansa.it/sito/notizie/sport/calcio/calcio_rss.xml")],
 "esp":[("Marca","es","https://e00-marca.uecdn.es/rss/futbol/primera-division.xml"),("AS","es","https://as.com/rss/futbol/primera.xml"),
        ("Mundo Deportivo","es","https://www.mundodeportivo.com/rss/futbol")],
 "ger":[("kicker","de","https://newsfeed.kicker.de/news/bundesliga"),("kicker","de","https://newsfeed.kicker.de/news/2-bundesliga"),
        ("Sportschau","de","https://www.sportschau.de/fussball/index~rss2.xml")],
 "fra":[("L'Equipe","fr","https://dwh.lequipe.fr/api/edito/rss?path=/Football/"),("RMC Sport","fr","https://rmcsport.bfmtv.com/rss/football/")],
 "ned":[("Voetbal International","nl","https://www.vi.nl/rss"),("NU.nl","nl","https://www.nu.nl/rss/Voetbal")],
 "por":[("Record","pt","https://www.record.pt/rss"),("Maisfutebol","pt","https://maisfutebol.iol.pt/rss")],
 "tur":[("A Spor","tr","https://www.aspor.com.tr/rss/anasayfa.xml"),("Sabah Spor","tr","https://www.sabah.com.tr/rss/spor.xml")],
 "bel":[("Sporza","nl","https://sporza.be/nl/categorie/voetbal.rss.xml"),("HLN","nl","https://www.hln.be/sport/voetbal/rss.xml")],
 "nor":[("NRK","no","https://www.nrk.no/sport/toppsaker.rss"),("VG","no","https://www.vg.no/rss/feed/?categories=1072")],
 "swe":[("SVT Sport","sv","https://www.svt.se/sport/fotboll/rss.xml")],
 "den":[("DR Sporten","da","https://www.dr.dk/nyheder/service/feeds/sporten")],
 "gre":[("Gazzetta.gr","el","https://www.gazzetta.gr/rss")],
 "aut":[("ORF Sport","de","https://rss.orf.at/sport.xml")],
 "bra":[("ge","pt","https://ge.globo.com/rss/ge/"),("UOL Esporte","pt","https://rss.uol.com.br/feed/esporte.xml")],
 "arg":[("Ole","es","https://www.ole.com.ar/rss/ultimas-noticias/")],
}
# Competitions read from ESPN's news (English): the American sports, and leagues with no local feed.
ESPN_NEWS={"nba":"basketball/nba","mens-college-basketball":"basketball/mens-college-basketball","nfl":"football/nfl",
           "college-football":"football/college-football","nhl":"hockey/nhl","mlb":"baseball/mlb",
           "usa.1":"soccer/usa.1","ksa.1":"soccer/ksa.1"}

# Words dropped from a club's name to get what papers call it ("AS Roma" -> "roma").
STRIP={"fc","cf","sc","ac","as","afc","ssc","sv","sk","fk","bk","if","aj","cd","c.d.","ud","rcd","us","ss","tsg","vfb","vfl","rb",
       "1.","04","05","07","96","sad","bb","sfk","club","calcio","cp","de","sporting club","jk","ik","ff","bv"}
# A first word too common to stand for a club alone.
COMMON={"real","manchester","paris","borussia","eintracht","union","atletico","olympique","stade","racing","athletic","inter",
        "west","sheffield","bristol","queens","nottingham","sporting","club","deportivo","hamburg","new","san","santa","vitoria",
        "fortuna","red","young","juve","rio","gil","casa","go","le","la","al","aston","crystal","birmingham","wolverhampton","oxford",
        "cambridge","leeds","hellas","rapid","austria","dynamo","dinamo","bayer","werder","borussia","sparta","willem","fc"}
ALIASES={
 "Internazionale":["inter","nerazzurri"],"Juventus":["juve","bianconeri"],"AC Milan":["milan","rossoneri"],"AS Roma":["roma","giallorossi"],
 "Napoli":["napoli","azzurri"],"Lazio":["lazio","biancocelesti"],"Fiorentina":["fiorentina","viola"],"Atalanta":["atalanta"],
 "Bayern Munich":["bayern","fc bayern","munchen"],"Borussia Dortmund":["dortmund","bvb"],"Borussia Mönchengladbach":["gladbach","monchengladbach"],
 "Bayer Leverkusen":["leverkusen","werkself"],"FC Cologne":["koln","1. fc koln","cologne","effzeh"],"Hamburg SV":["hsv","hamburger sv"],
 "1. FC Union Berlin":["union berlin","eisernen"],"Eintracht Frankfurt":["eintracht","frankfurt","sge"],"Werder Bremen":["werder","bremen"],
 "TSG Hoffenheim":["hoffenheim"],"Mainz":["mainz","05er"],"Schalke 04":["schalke","s04"],
 "Paris Saint-Germain":["psg","paris saint-germain","paris sg"],"Paris FC":["paris fc"],"Marseille":["marseille","om"],
 "Olympique Lyonnais":["lyon","ol"],"Lyon":["lyon","ol"],"AS Monaco":["monaco","asm"],"Stade Rennais":["rennes","stade rennais"],
 "Real Madrid":["real madrid","madrid","merengue"],"Atlético Madrid":["atletico","atleti","atletico de madrid","atletico madrid"],"Barcelona":["barcelona","barca"],
 "Real Betis":["betis"],"Real Sociedad":["real sociedad","la real"],"Athletic Club":["athletic","athletic club"],"Celta Vigo":["celta"],
 "Racing Santander":["racing","racing de santander"],"Rayo Vallecano":["rayo"],"Deportivo":["depor","deportivo de la coruna","deportivo la coruna"],"Espanyol":["espanyol","periquitos"],
 "Sporting CP":["sporting","leoes"],"FC Porto":["porto","dragoes"],"Benfica":["benfica","aguias"],"Braga":["braga","sc braga"],
 "Vitória de Guimaraes":["vitoria de guimaraes","vitoria sc","guimaraes"],"C.D. Nacional":["nacional"],"Casa Pia":["casa pia"],"Gil Vicente":["gil vicente"],"Rio Ave":["rio ave"],
 "Ajax Amsterdam":["ajax"],"Feyenoord Rotterdam":["feyenoord"],"PSV Eindhoven":["psv"],"AZ Alkmaar":["az"],"Sparta Rotterdam":["sparta"],
 "Go Ahead Eagles":["go ahead eagles","go ahead"],"Willem II":["willem ii"],"NEC Nijmegen":["nec"],"ADO Den Haag":["ado den haag","ado"],
 "Fenerbahce":["fenerbahce","fener"],"Galatasaray":["galatasaray","cimbom"],"Besiktas":["besiktas","kartal"],"Trabzonspor":["trabzonspor","trabzon"],
 "Istanbul Basaksehir":["basaksehir"],"Caykur Rizespor":["rizespor"],"Genclerbirligi":["genclerbirligi"],"Erzurum BB":["erzurumspor"],"Amed SFK":["amedspor","amed"],
 "Manchester United":["man utd","manchester united","man united"],"Manchester City":["man city","manchester city"],"Tottenham Hotspur":["tottenham","spurs"],
 "Wolverhampton Wanderers":["wolves"],"Nottingham Forest":["nottingham forest","forest"],"Newcastle United":["newcastle"],"West Ham United":["west ham"],
 "Brighton & Hove Albion":["brighton"],"Aston Villa":["aston villa","villa"],"Crystal Palace":["crystal palace","palace"],"Leeds United":["leeds"],
 "Olympiacos":["olympiacos","olympiakos","ολυμπιακ"],"Panathinaikos":["panathinaikos","παναθηναικ"],"AEK Athens":["aek","αεκ"],"PAOK Salonika":["paok","παοκ"],
}
TAGS={
 "injury":[r"injur",r"hamstring",r"ruled out",r"sidelined",r"infortun",r"lesion",r"lesao",r"verletz",r"fallt (?:\w+ )?aus",r"ausfall",r"bless",r"forfait",
           r"sakat",r"skade",r"skadad",r"τραυματ",r"knock\b",r"fitness"],
 "ban":[r"suspen",r"squalific",r"sancion",r"gesperrt",r"sperre\b",r"schors",r"cezal",r"red card",r"karantene",r"utvisning"],
 "coach":[r"sack",r"fired",r"esoner",r"exonera",r"cesad",r"destitu",r"entlass",r"freigestellt",r"trainerwechsel",r"limog",r"ontslag",r"demitid",
          r"despedid",r"kovul",r"istifa",r"gorevden",r"sparket",r"fyret",r"avsked",r"new manager",r"nuovo allenatore",r"interim",r"panchina a rischio",
          r"under pressure",r"ultimatum",r"teknik direktor"],
 # Unrest only: booing, protests, away-fan bans, boycotts. A plain mention of the fans is not news.
 "fans":[r"boo(?:ed|s|ing)?\b",r"fischi",r"contestazion",r"contestat",r"trasferta vietata",r"divieto di trasferta",r"vietata la trasferta",
         r"stop alle trasferte",r"sciopero del tifo",r"ultras",r"pitada",r"pitos\b",r"abuche",r"pfiff",r"pfeifkonzert",r"protest",r"siffl",r"huee",
         r"fluitconcert",r"uitgefloten",r"yuhala",r"vaia",r"boycott",r"boicot",r"fans? (?:are |were )?banned",r"banned from travel",
         r"away fans? ban",r"stadium ban",r"stadionverbot",r"interdit de deplacement",r"interdiction de deplacement",r"deplasman yasag"],
 "crisis":[r"crisi",r"krise",r"crise",r"kriz",r"chaos",r"caos",r"turmoil",r"unpaid",r"stipendi",r"wages",r"salari"],
}
# Other sports and teams that share a club's name: futsal, basketball, the women's side.
OTHER=re.compile(r"\b(?:futsal|futbol sala|calcio a 5|basket|baloncesto|pallavolo|volley|handball|balonmano|pallamano|femminil|femenin|feminin|frauen|women|vrouwen|kadin|damallsvenskan|wsl)")
TAG_RE={k:re.compile(r"\b(?:"+"|".join(v)+")") for k,v in TAGS.items()}
FOLD=str.maketrans({"ı":"i","ø":"o","æ":"ae","ß":"ss","ð":"d","þ":"th","ł":"l","œ":"oe","’":"'"})

# A ban or protest called off is not unrest: such a headline holds no one.
LIFTED=re.compile(r"\b(?:lifted|revoked|overturned|called off|kaldiril|iptal|revocat|ritirat|annullat|aufgehoben|levee|leve\b|annule|opgeheven|levantad|anulad|revogad)")

def fold(s):
    """Lowercase without accents ("Beşiktaş" -> "besiktas", "Köln" -> "koln"), so any paper matches."""
    s=unicodedata.normalize("NFKD",(s or "").lower().translate(FOLD))
    return "".join(c for c in s if not unicodedata.combining(c))

def aliases(name):
    """What the papers may call a club: its own aliases, else its name without FC/AS/... and a distinctive first word."""
    out={fold(a) for a in ALIASES.get(name,[])}
    words=[w for w in fold(name).replace("-"," ").split() if w not in STRIP]
    if words: out.add(" ".join(words))
    if not ALIASES.get(name) and len(words)>1 and len(words[0])>=4 and words[0] not in COMMON: out.add(words[0])
    return {a for a in out if len(a)>=2}

class _TeamRe:
    """A club's names in a headline. Two-letter ones (OM, OL, AZ) count only in capitals, since they
    are everyday words elsewhere ("om" in Dutch); search() takes the original headline or a folded one."""
    def __init__(self,name):
        al=sorted(aliases(name),key=len,reverse=True)
        b=lambda xs:r"(?<![\w-])(?:"+"|".join(re.escape(a) for a in xs)+r")(?![\w-])"
        long=[a for a in al if len(a)>2]; short=[a.upper() for a in al if len(a)<=2]
        self.long=re.compile(b(long)) if long else None
        self.short=re.compile(b(short)) if short else None
    def search(self,title,folded=None):
        f=fold(title) if folded is None else folded
        m=self.long.search(f) if self.long else None
        if m or not self.short: return m
        keep="".join(c for c in unicodedata.normalize("NFKD",title.translate(FOLD)) if not unicodedata.combining(c))
        return self.short.search(keep)

def team_re(name):
    return _TeamRe(name)

def masked(title,mine,others):
    """The folded title with any other club's longer name that contains one of mine taken out,
    so "Juve Stabia" is not Juventus and "Atletico de Madrid" is not Real Madrid."""
    t=fold(title)
    for a in sorted((o for o in others if any(m!=o and m in o for m in mine)),key=len,reverse=True): t=t.replace(a," ")
    return t

def tags(text):
    t=fold(text)
    return [k for k,r in TAG_RE.items() if r.search(t)]

def _text(el,name):
    x=el.find(name)
    return (x.text or "").strip() if x is not None and x.text else ""

def _when(s):
    if not s: return None
    try:
        d=email.utils.parsedate_to_datetime(s)
    except (TypeError,ValueError):
        try: d=dt.datetime.fromisoformat(s.replace("Z","+00:00"))
        except ValueError: return None
    if d.tzinfo is None: d=d.replace(tzinfo=dt.timezone.utc)
    return d.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")

def parse_feed(raw):
    """RSS or Atom -> [{t, u, at, d}]; a feed that will not parse gives none."""
    try: root=ET.fromstring(raw)
    except ET.ParseError: return []
    out=[]
    for el in root.iter():
        tag=el.tag.rsplit("}",1)[-1]
        if tag not in ("item","entry"): continue
        kids={c.tag.rsplit("}",1)[-1]:c for c in el}
        title=(kids["title"].text or "").strip() if "title" in kids and kids["title"].text else ""
        link=kids.get("link")
        url=((link.text or "").strip() or link.get("href","")) if link is not None else ""
        when=next((kids[k].text for k in ("pubDate","published","updated","date") if k in kids and kids[k].text),None)
        desc=next((kids[k].text for k in ("description","summary") if k in kids and kids[k].text),"") or ""
        if title and url.startswith("http"):
            out.append({"t":re.sub(r"\s+"," ",html.unescape(title)).strip(),"u":url,"at":_when(when),"d":re.sub(r"\s+"," ",html.unescape(re.sub(r"<[^>]+>"," ",desc))).strip()[:300]})
    return out

def parse_espn(data):
    out=[]
    for a in (data or {}).get("articles",[]):
        url=((a.get("links") or {}).get("web") or {}).get("href","")
        if a.get("headline") and url:
            out.append({"t":a["headline"],"u":url,"at":_when(a.get("published")),"d":(a.get("description") or "")[:300]})
    return out

def _get(url):
    for _ in range(2):
        try:
            r=urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":UA,"Accept-Encoding":"gzip"}),timeout=20);b=r.read()
            return gzip.decompress(b) if r.headers.get("Content-Encoding")=="gzip" else b
        except Exception:
            pass
    return None

def sources(competitions):
    """(key, publisher, language, url, kind) for every feed the week's competitions need; UEFA cups read every country."""
    want=set()
    for c in competitions:
        if c in ESPN_NEWS: want.add(("espn:"+c,"ESPN","en",ESPN.format(ESPN_NEWS[c]),"espn")); continue
        country=c.split(".")[0]
        for k in (FEEDS if country=="uefa" else [country]):
            for p,lang,u in FEEDS.get(k,[]): want.add((k,p,lang,u,"rss"))
    return sorted(want)

def collect(srcs):
    """Every feed at once; a feed that fails gives nothing and the rest carry on."""
    def one(s):
        key,pub,lang,url,kind=s
        raw=_get(url)
        if raw is None: return s,None
        try: items=parse_espn(json.loads(raw)) if kind=="espn" else parse_feed(raw)
        except ValueError: items=[]
        return s,items
    with cf.ThreadPoolExecutor(12) as ex: return list(ex.map(one,srcs))

def update(log,fetched,now):
    """Adds new headlines (first sighting kept), drops those older than KEEP_DAYS. Returns how many were new."""
    seen=now.strftime("%Y-%m-%dT%H:%MZ"); new=0
    for (key,pub,lang,url,kind),items in fetched:
        for it in items or []:
            if it["u"] in log: continue
            log[it["u"]]={"t":it["t"],"u":it["u"],"p":pub,"lang":lang,"src":key,"at":it["at"] or seen,"seen":seen,"d":it["d"]}
            new+=1
    cut=(now-dt.timedelta(days=KEEP_DAYS)).strftime("%Y-%m-%dT%H:%MZ")
    for u in [u for u,v in log.items() if max(v["at"],v["seen"])<cut]: del log[u]
    return new

def source_keys(competition):
    if competition in ESPN_NEWS: return {"espn:"+competition}
    country=competition.split(".")[0]
    return set(FEEDS) if country=="uefa" else {country}

def match(games,log,now,per_team=PER_TEAM):
    """Each coming game -> the newest headlines naming each team, from its competition's sources,
    published in the BEFORE_DAYS before kickoff and no later than now. Only the headline is matched and
    tagged: an article's summary names other clubs too often (the next opponent, a rival, a derby)."""
    stamp=now.strftime("%Y-%m-%dT%H:%MZ")
    names={g[s] for g in games for s in ("home","away")}
    known={n:aliases(n) for n in names}
    out={}
    for g in games:
        if g["kickoff"]<=stamp[:16]: continue
        keys=source_keys(g["competition"])
        lo=(dt.datetime.fromisoformat(g["kickoff"].replace("Z","+00:00"))-dt.timedelta(days=BEFORE_DAYS)).strftime("%Y-%m-%dT%H:%MZ")
        pool=[v for v in log.values() if v["src"] in keys and lo<=v["at"]<=stamp]
        sides={}
        for side in ("home","away"):
            r=team_re(g[side]); mine=known[g[side]]
            others={a for n,al in known.items() if n!=g[side] for a in al}
            hits=[v for v in pool if not OTHER.search(fold(v["t"]+" "+v["d"])) and r.search(v["t"],masked(v["t"],mine,others))]
            hits.sort(key=lambda v:v["at"],reverse=True)
            if hits: sides[side]=[{"t":v["t"],"u":v["u"],"p":v["p"],"lang":v["lang"],"at":v["at"],"tags":tags(v["t"])} for v in hits[:per_team]]
        if sides: out[g["id"]]=sides
    return out

def holds(games,log,now):
    """Football game id -> side -> the hold-back reason from its own papers, or nothing. A headline
    naming both teams speaks of the one named first ("Roma, away fans banned at Bologna" is Roma's)."""
    soccer=[g for g in games if g.get("sport")=="soccer"]
    by_id={g["id"]:g for g in soccer}
    out={}
    for gid,sides in match(soccer,log,now,per_team=None).items():
        g=by_id[gid]
        res={v:team_re(g[v]) for v in ("home","away")}
        def subject(t):
            at={v:m.start() for v,r in res.items() for m in [r.search(t)] if m}
            return min(at,key=at.get) if at else None
        for side,items in sides.items():
            hit=next(((HOLD_TAGS[t],it) for it in items for t in it["tags"] if t in HOLD_TAGS and not LIFTED.search(fold(it["t"])) and subject(it["t"]) in (side,None)),None)
            if hit: out.setdefault(gid,{})[side]=f"local press, {hit[0]}: {hit[1]['t'][:100]} ({hit[1]['p']})"
    return out

def load_log(path=LOG):
    try: return json.load(open(path)) if os.path.exists(path) else {}
    except ValueError: return {}

def main():
    arg=lambda name,default:sys.argv[sys.argv.index(name)+1] if name in sys.argv else default
    board_path,log_path,out_path=arg("--board",BOARD),arg("--log",LOG),arg("--out",OUT)
    weekly=json.load(open(board_path)) if os.path.exists(board_path) else {}
    games=(weekly.get("board") or {}).get("games",[])
    log=load_log(log_path)
    now=dt.datetime.now(dt.timezone.utc)
    # --fetch-only runs before weekly.py, so it reads every source rather than this week's competitions.
    fetch_only="--fetch-only" in sys.argv
    srcs=sources(set(ESPN_NEWS)|{k+".x" for k in FEEDS}) if fetch_only else sources({g["competition"] for g in games})
    fetched=[] if "--no-fetch" in sys.argv else collect(srcs)
    new=update(log,fetched,now)
    json.dump(log,open(log_path,"w"),ensure_ascii=False)
    if fetch_only:
        print(f"Local press: {len(srcs)} feeds, {sum(i is None for _,i in fetched)} failed, {new} new headlines, {len(log)} kept"); return
    games_out=match(games,log,now)
    failed=sorted({f"{s[1]} ({s[0]})" for s,items in fetched if items is None})
    json.dump({"built":now.strftime("%Y-%m-%dT%H:%MZ"),"feeds":len(srcs),"failed":failed,"games":games_out},open(out_path,"w"),ensure_ascii=False)
    print(f"Local press: {len(srcs)} feeds, {len(failed)} failed, {new} new headlines, {len(log)} kept; {len(games_out)} of {len(games)} games have some")

if __name__=="__main__":
    main()
