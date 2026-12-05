"""Each player's impact on the chances his team makes and allows, goalkeepers and defenders included.

A regularised plus-minus fit (ridge regression), as used in basketball and football analytics: every
game gives two rows, one per team. A row's target is the chances that team made (shot-quality estimate,
blended with goals); its inputs are the players on the pitch for it (attack) and for the opponent
(defence), weighted by how much of the game they played (a starter 1, taken off 0.7, a substitute 0.3),
with home advantage. Ridge shrinks players seen little toward average, and older games count less
(half-life a year). A player's ratings follow him across clubs, so a new signing is rated from his
first game for us.

  attack   chances his team makes per game above an average player in his place
  defence  chances his team allows per game above an average player (negative is good)
  impact   attack minus defence: what he is worth to his side per game, in goals

fit() uses only games before `until`, so the walk-forward test can refit month by month."""
import datetime as dt,math
import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.linalg import lsqr

HALF_LIFE_DAYS=365
LAMBDA=30.0
STARTER,TAKEN_OFF,SUB=1.0,0.7,0.3

def xg(st):
    shots=st.get("totalShots",0); sot=st.get("shotsOnTarget",0)
    return 0.30*sot+0.04*max(shots-sot,0)

def lineup(t,side):
    """[(player id, share of the game played)] for one side, or None without its eleven."""
    xi=(t.get("xi") or {}).get(side)
    if not xi or len(xi)<11: return None
    ps=(t.get("ps") or {}).get(side,{})
    out=[(p[0],TAKEN_OFF if len(ps.get(p[0],[]))>6 and ps[p[0]][6] else STARTER) for p in xi]
    out+=[(p,SUB) for p in (t.get("sub") or {}).get(side,[])]
    return out

def target(t,m,side):
    goals=m["hs"] if side=="home" else m["as"]
    st=(t.get("st") or {}).get(side)
    return 0.7*xg(st)+0.3*goals if st else float(goals)

def _t(s):
    d=dt.datetime.fromisoformat(s.replace("Z","+00:00"))
    return d if d.tzinfo else d.replace(tzinfo=dt.timezone.utc)

def days(a,b):
    return (_t(b)-_t(a)).total_seconds()/86400

def fit(matches,tactics,until,lam=LAMBDA,half_life=HALF_LIFE_DAYS):
    """{player id: (attack, defence, games)} from finished games before `until` (ISO date)."""
    idx={}; rows=[]; cols=[]; vals=[]; ys=[]; ws=[]; seen={}
    games=[m for m in matches if m.get("hs") is not None and m["date"]<until and m["id"] in tactics]
    for m in games:
        t=tactics[m["id"]]
        sides={v:lineup(t,v) for v in ("home","away")}
        if not sides["home"] or not sides["away"]: continue
        w=0.5**(days(m["date"],until)/half_life)
        for v,o in (("home","away"),("away","home")):
            r=len(ys)
            for p,share in sides[v]:
                j=idx.setdefault(p,len(idx)); rows.append(r); cols.append(2*j); vals.append(share); seen[p]=seen.get(p,0)+1
            for p,share in sides[o]:
                j=idx.setdefault(p,len(idx)); rows.append(r); cols.append(2*j+1); vals.append(share)
            rows.append(r); cols.append(-1 if v=="home" else -2); vals.append(1.0)
            ys.append(target(t,m,v)); ws.append(w)
    if not ys: return {}
    n=2*len(idx)
    cols=[c if c>=0 else n+(-c-1) for c in cols]   # home advantage column, then a constant
    for r in range(len(ys)): rows.append(r); cols.append(n+1); vals.append(1.0)
    A=csr_matrix((vals,(rows,cols)),shape=(len(ys),n+2))
    y=np.array(ys); sw=np.sqrt(np.array(ws))
    from scipy.sparse import diags
    Aw=diags(sw)@A
    # The constant and home advantage are barely penalised: centring y does most of their work.
    mu=float(np.average(y,weights=ws))
    sol=lsqr(Aw,sw*(y-mu),damp=math.sqrt(lam),iter_lim=400)[0]
    return {p:(float(sol[2*j]),float(sol[2*j+1]),seen.get(p,0)) for p,j in idx.items()}

def side_strength(ratings,players):
    """Summed attack and defence of the players expected or named to start; unknown players are average."""
    a=d=0.0
    for p in players:
        r=ratings.get(p)
        if r: a+=r[0]; d+=r[1]
    return a,d
