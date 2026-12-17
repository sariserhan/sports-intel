"""The Analyst's view of a football game before kickoff, from the two teams' earlier games only.
No price is read anywhere: this is the game seen through results, chances and style.

For each team, updated after every game it plays (any competition), exponentially weighted so recent
games count more (HALF_LIFE games):
  rating      Elo from results, goal-difference scaled, with home advantage
  attack, defence   goals and a shot-quality estimate (xg: shots on target and other shots) for and against
  style       possession, pass accuracy, passes, directness (long balls per pass), crossing (crosses
              per pass), pressing (opponent passes per tackle, interception and foul: lower presses
              harder, the PPDA idea), fouls and cards, tempo (shots for plus against)
  shape       the formation it last used: back three or five, two strikers, a lone striker
  rhythm      days since its last game, and games in the last 14 days
  eleven      how settled its line-up is (players kept from one game to the next), and, when the
              line-up is known, how many of its usual starters start (see lineup.py)"""
import datetime as dt,math
from collections import defaultdict,deque

HALF_LIFE=8
ALPHA=1-0.5**(1/HALF_LIFE)
ELO_K=20; ELO_HOME=60
STYLE=("poss","pass_acc","passes","direct","cross","press","fouls","cards","tempo","xg_for","xg_against","gf","ga","shots_for","shots_against","sot_for","sot_against")

def xg(st):
    """A shot-quality estimate from counts alone: about 0.30 a shot on target and 0.04 any other shot."""
    shots=st.get("totalShots",0); sot=st.get("shotsOnTarget",0)
    return 0.30*sot+0.04*max(shots-sot,0)

def shape(formation):
    """Back three (3-5-2, 3-4-3, 5-4-1 counted as a back three or five), two up front, one up front."""
    try: parts=[int(x) for x in str(formation).split("-")]
    except ValueError: return None
    if len(parts)<3 or sum(parts)!=10: return None
    return {"back3":1.0 if parts[0] in (3,5) else 0.0,"two_up":1.0 if parts[-1]>=2 else 0.0,"lone":1.0 if parts[-1]==1 else 0.0}

class Team:
    def __init__(self):
        self.elo=1500.0; self.n=0; self.ns=0; self.s={}; self.last=None; self.dates=deque(maxlen=12)
        self.shape=None; self.xi=None; self.keep=None; self.xis=deque(maxlen=10); self.formations=deque(maxlen=5); self.banned=set(); self.long=deque(maxlen=25)
        # Each player's last game for the team, started or come on: a later injury headline still counts, an older one is past.
        self.played={}
    def ew(self,key,value):
        if value is None: return
        old=self.s.get(key)
        self.s[key]=value if old is None else old+ALPHA*(value-old)

def share(t):
    """Each player's share of the team's last ten starting elevens."""
    c=defaultdict(int)
    for xi in t.xis:
        for p in xi: c[p]+=1
    return {p:n/len(t.xis) for p,n in c.items()} if t.xis else {}

def predicted(t, *, stable=False):
    """The expected eleven before line-ups are out: the eleven players with the most recent starts
    (recent games weigh more), and the formation used most in the last five games."""
    w=defaultdict(float)
    for i,xi in enumerate(reversed(t.xis)):
        for p in xi:
            if p not in t.banned: w[p]+=0.85**i
    # V4 breaks equal start weights by player ID to make independent replays reproducible.
    ordered = sorted(w.items(), key=lambda kv: (-kv[1], kv[0] if stable else ""))
    xi=[p for p,_ in ordered[:11]]
    forms=list(t.formations)
    form=max(set(forms),key=lambda f:(forms.count(f),-forms[::-1].index(f))) if forms else None
    return xi,form

def regulars(t,xi):
    """How many usual starters an eleven has: the sum of its players' shares of recent starts (0 to 11)."""
    sh=share(t)
    return sum(sh.get(p,0.0) for p in xi) if sh and xi else None

PLAYER_ALPHA=1-0.5**(1/10)
PLAYER_PRIOR=0.08

def threat(row):
    """A player's attacking threat in one game: a shot-quality estimate of his shots, plus assists and goals."""
    g,a,sh,sot=row[:4]
    return 0.30*sot+0.04*max(sh-sot,0)+0.15*a+0.10*g

def xi_threat(players,xi):
    """The summed threat of an eleven; a player seen fewer than three times counts as an ordinary one."""
    return sum(players[p][0] if p in players and players[p][1]>=3 else PLAYER_PRIOR for p in xi) if xi else None

def per_game(me,them,gf,ga):
    """One team's numbers from one game."""
    tp=me.get("totalPasses") or 0
    opp_passes=them.get("totalPasses") or 0
    actions=(me.get("totalTackles") or 0)+(me.get("interceptions") or 0)+(me.get("foulsCommitted") or 0)
    return {"poss":me.get("possessionPct"),"pass_acc":(me.get("accuratePasses",0)/tp) if tp else None,"passes":tp or None,
            "direct":(me.get("totalLongBalls",0)/tp) if tp else None,"cross":(me.get("totalCrosses",0)/tp) if tp else None,
            "press":(opp_passes/actions) if actions and opp_passes else None,"fouls":me.get("foulsCommitted"),
            "cards":(me.get("yellowCards") or 0)+2*(me.get("redCards") or 0),"tempo":(me.get("totalShots") or 0)+(them.get("totalShots") or 0),
            "xg_for":xg(me),"xg_against":xg(them),"gf":gf,"ga":ga,"shots_for":me.get("totalShots"),"shots_against":them.get("totalShots"),
            "sot_for":me.get("shotsOnTarget"),"sot_against":them.get("shotsOnTarget")}

def comp_type(league):
    """0 a domestic league, 1 a domestic cup, 2 a UEFA competition."""
    if league.startswith("uefa."): return 2
    return 0 if league.split(".",1)[-1].isdigit() else 1

class Table:
    """A league season's table as it stands: points, games and goal difference per team."""
    def __init__(self): self.t={}
    def add(self,team,gf,ga):
        p,n,gd=self.t.get(team,(0,0,0)); self.t[team]=(p+(3 if gf>ga else 1 if gf==ga else 0),n+1,gd+gf-ga)
    def context(self,team):
        """Position as a share of the table, points a game, and the gaps to the top and to the bottom three
        per game left (season length from the number of teams seen), and how far through the season."""
        if team not in self.t or len(self.t)<6: return None
        order=sorted(self.t,key=lambda k:(-self.t[k][0],-self.t[k][2]))
        n=len(order); p,g,_=self.t[team]; total=2*(n-1); left=max(total-g,1)
        top=self.t[order[0]][0]; safe=self.t[order[max(n-4,0)]][0]
        return {"gap_fourth": self.t[order[3]][0]-p, "rank":order.index(team)/(n-1),"ppg":p/max(g,1),"gap_top":(top-p)/left,"gap_drop":(p-safe)/left,"progress":min(g/total,1.0)}

def days(a,b):
    return (dt.datetime.fromisoformat(b.replace("Z","+00:00"))-dt.datetime.fromisoformat(a.replace("Z","+00:00"))).total_seconds()/86400

def snapshot(t,when,players=None, *, stable=False):
    """A team's numbers as they stand before a game at `when`."""
    out={"elo":t.elo,"n":t.n,"ns":t.ns}
    for k in STYLE: out[k]=t.s.get(k)
    out["rest"]=min(days(t.last,when),14.0) if t.last else None
    out["load14"]=sum(1 for d in t.dates if 0<days(d,when)<=14)
    out.update(t.shape or {"back3":None,"two_up":None,"lone":None})
    out["keep"]=t.keep
    xi,_=predicted(t, stable=stable)
    out["pred_regulars"]=regulars(t,xi) if len(t.xis)>=3 else None
    out["pred_att"]=xi_threat(players or {},xi) if len(t.xis)>=3 else None
    out["pred_xi"]=xi if len(t.xis)>=3 else []
    return out

def walk(matches,tactics,state=None, *, stable=False):
    """Every finished game in date order with both teams' snapshots taken before it, then updates
    the teams with it. Yields (game, home snapshot, away snapshot)."""
    teams=defaultdict(Team)
    players={}   # player id -> [weighted threat per appearance, appearances]
    tables=defaultdict(Table); home_edge=defaultdict(lambda:0.6)
    for m in sorted((m for m in matches if m.get("hs") is not None),key=lambda m:m["date"]):
        H=teams[m["hid"]]; A=teams[m["aid"]]
        t=tactics.get(m["id"]) or {}
        hs,as_=snapshot(H,m["date"],players,stable=stable),snapshot(A,m["date"],players,stable=stable)
        # The eleven that actually started, scored against each team's past: known about an hour before
        # kickoff, so only the confirmed-line-up model may use it.
        for snap,team,side in ((hs,H,"home"),(as_,A,"away")):
            xi=[p[0] for p in (t.get("xi") or {}).get(side,[])]
            snap["xi_regulars"]=regulars(team,xi) if len(xi)>=11 and len(team.xis)>=3 else None
            snap["xi_att"]=xi_threat(players,xi) if len(xi)>=11 and len(team.xis)>=3 else None
            snap["xi_ids"]=xi if len(xi)>=11 else []
        lg=m.get("league",""); ct=comp_type(lg); table=tables[(lg,m.get("season"))]
        for snap,tid in ((hs,m["hid"]),(as_,m["aid"])):
            snap["comp"]=ct; snap["league_home"]=home_edge[lg]
            snap["table"]=table.context(tid) if ct==0 else None
        yield m,hs,as_
        if ct==0: table.add(m["hid"],m["hs"],m["as"]); table.add(m["aid"],m["as"],m["hs"])
        home_edge[lg]+=0.01*((1.0 if m["hs"]>m["as"] else 0.5 if m["hs"]==m["as"] else 0.0)-home_edge[lg])
        # Elo, with the goal difference scaling the step (World Football Elo's multiplier).
        exp=1/(1+10**(-(H.elo+ELO_HOME-A.elo)/400)); res=1.0 if m["hs"]>m["as"] else 0.5 if m["hs"]==m["as"] else 0.0
        gd=abs(m["hs"]-m["as"]); mult=1 if gd<=1 else 1.5 if gd==2 else (11+gd)/8
        H.elo+=ELO_K*mult*(res-exp); A.elo-=ELO_K*mult*(res-exp)
        st=t.get("st") or {}
        for me,them,side,gf,ga in ((H,A,"home",m["hs"],m["as"]),(A,H,"away",m["as"],m["hs"])):
            me.n+=1; me.last=m["date"]; me.dates.append(m["date"])
            if st.get("home") and st.get("away"):
                me.ns+=1
                for k,v in per_game(st[side],st["away" if side=="home" else "home"],gf,ga).items(): me.ew(k,v)
            else:
                me.ew("gf",gf); me.ew("ga",ga)
            f=(t.get("f") or {}).get(side)
            if f and shape(f): me.shape=shape(f); me.formations.append(f)
            xi={p[0] for p in (t.get("xi") or {}).get(side,[])}
            for p in xi|set((t.get("sub") or {}).get(side,[])):
                if m["date"]>me.played.get(p,""): me.played[p]=m["date"]
            if len(xi)>=11:
                if me.xi: me.ew("keep_raw",len(xi&me.xi)/11); me.keep=me.s.get("keep_raw")
                me.xi=xi; me.xis.append(xi); me.long.append(xi)
                ps=(t.get("ps") or {}).get(side,{})
                came=set((t.get("sub") or {}).get(side,[]))
                for p in xi|came:
                    row=ps.get(p,[0]*7); v=threat(row)
                    if p in came: v*=1.6   # a substitute's threat in fewer minutes, scaled toward a full game
                    old=players.get(p)
                    players[p]=[v,1] if old is None else [old[0]+PLAYER_ALPHA*(v-old[0]),old[1]+1]
                # A player sent off misses the next game.
                me.banned={p for p,row in ps.items() if len(row)>5 and row[5]>0}
    if state is not None: state.update(teams=teams,players=players,tables=tables,home_edge=home_edge)

def row(h,a):
    """Model inputs for one game: both teams' numbers, their differences, and the match-ups the owner
    asked about (a pressing side against a side that builds slowly, back three against back four)."""
    f={"elo_diff":h["elo"]-a["elo"]+ELO_HOME}
    for k in STYLE:
        f[f"h_{k}"]=h[k]; f[f"a_{k}"]=a[k]
        f[f"d_{k}"]=None if h[k] is None or a[k] is None else h[k]-a[k]
    for k in ("rest","load14","back3","two_up","lone","keep"):
        f[f"h_{k}"]=h[k]; f[f"a_{k}"]=a[k]
    # Match-ups: pressing (lower press is harder pressing) against the other side's passing game.
    for me,them,p in ((h,a,"h"),(a,h,"a")):
        f[f"{p}_press_vs_build"]=None if me["press"] is None or them["pass_acc"] is None else them["pass_acc"]/me["press"]
        f[f"{p}_attack_vs_def"]=None if me["xg_for"] is None or them["xg_against"] is None else me["xg_for"]*them["xg_against"]
    f["shape_back3_v_back4"]=None if h["back3"] is None or a["back3"] is None else h["back3"]-a["back3"]
    f["min_games"]=min(h["ns"],a["ns"])
    f["comp"]=h.get("comp"); f["league_home"]=h.get("league_home")
    for p,x in (("h",h),("a",a)):
        tc=x.get("table") or {}
        for k in ("rank","ppg","gap_top","gap_drop","progress"): f[f"{p}_{k}"]=tc.get(k)
    # Players' impact (impact.py), filled in by the caller from a fit on earlier games only.
    for k in ("imp_att","imp_def","imp","xi_imp","imp_drop"):
        for p,x in (("h",h),("a",a)): f[f"{p}_{k}"]=x.get(k)
    f["d_imp"]=None if h.get("imp") is None or a.get("imp") is None else h["imp"]-a["imp"]
    # Line-up: before line-ups the expected eleven's strength; once confirmed, the actual one's
    # against it (1 is the usual side, lower means regulars are missing).
    for p,x in (("h",h),("a",a)):
        f[f"{p}_pred_regulars"]=x.get("pred_regulars")
        f[f"{p}_xi_ratio"]=None if not x.get("xi_regulars") or not x.get("pred_regulars") else x["xi_regulars"]/x["pred_regulars"]
        f[f"{p}_pred_att"]=x.get("pred_att")
        f[f"{p}_att_ratio"]=None if not x.get("xi_att") or not x.get("pred_att") else x["xi_att"]/x["pred_att"]
    return f
