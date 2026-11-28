"""Factor engine: each factor turns a home-minus-away difference into win/draw/loss chances
(an ordered logit fitted on past matches), then the factors are blended with fixed weights.
Every feature uses only matches played before kickoff."""
import json,math,datetime as dt
from collections import defaultdict
WEIGHTS={"market":20,"table":15,"venue":15,"form":15,"goals":10,"elo":10,"mismatch":5,"streak":5,"rest":5}
FACTORS=[f for f in WEIGHTS if f!="market"]
P=lambda k,l:math.exp(-l)*l**k/math.factorial(k)
sig=lambda z:1/(1+math.exp(-max(-30,min(30,z))))
ts=lambda s:dt.datetime.fromisoformat(s.replace("Z","+00:00"))

def features(matches, leagues):
    """Yield (match, x) for each match, x = factor -> home-minus-away difference, from earlier matches only."""
    order=sorted(matches,key=lambda m:m["date"])
    lastplayed={}                       # team id -> kickoff of its last match in any competition
    hist=defaultdict(list)              # (league, team) -> [(date, venue, gf, ga)]
    elo=defaultdict(lambda:1500.0)
    for m in order:
        lg=m["league"]
        if lg in leagues:
            H,A=(lg,m["hid"]),(lg,m["aid"]); h,a=hist[H],hist[A]
            if len(h)>=4 and len(a)>=4:
                x={}
                ppg=lambda r:sum(3 if g>c else 1 if g==c else 0 for _,_,g,c in r)/len(r)
                gd=lambda r:sum(g-c for _,_,g,c in r)/len(r)
                x["table"]=(ppg(h)-ppg(a))+0.5*(gd(h)-gd(a))
                hh=[r for r in h if r[1]=="home"] or h; aa=[r for r in a if r[1]=="away"] or a
                x["venue"]=(ppg(hh)-ppg(aa))+0.5*(gd(hh)-gd(aa))
                wf=lambda r:sum(w*((3 if g>c else 1 if g==c else 0)+0.5*(g-c)) for w,(_,_,g,c) in zip([1,2,3,4,5],r[-5:]))/sum([1,2,3,4,5][:len(r[-5:])])
                x["form"]=wf(h)-wf(a)
                # goals model: attack x defence over league average, home/away factors
                teams=[r for k,r in hist.items() if k[0]==lg and r]
                avg=sum(g for r in teams for _,_,g,_ in r)/max(1,sum(len(r) for r in teams))
                lh=(sum(g for *_,g,_ in h)/len(h))*(sum(c for *_,c in a)/len(a))/max(avg,.1)*1.12
                la=(sum(g for *_,g,_ in a)/len(a))*(sum(c for *_,c in h)/len(h))/max(avg,.1)*0.89
                ph=sum(P(i,lh)*P(j,la) for i in range(10) for j in range(10) if i>j); pa=sum(P(i,lh)*P(j,la) for i in range(10) for j in range(10) if j>i)
                x["goals"]=math.log(max(ph,1e-3)/max(pa,1e-3))
                x["elo"]=(elo[H]-elo[A])/100
                # table position: rank by points then goal difference; top five v bottom five
                tbl=sorted([(sum(3 if g>c else 1 if g==c else 0 for _,_,g,c in r),sum(g-c for _,_,g,c in r),k[1]) for k,r in hist.items() if k[0]==lg and r],reverse=True)
                rank={t:i+1 for i,(_,_,t) in enumerate(tbl)}; n=len(tbl)
                rh,ra=rank.get(m["hid"],n),rank.get(m["aid"],n)
                x["mismatch"]=(ra-rh)/max(n-1,1)+(1.0 if rh<=5 and ra>n-5 else -1.0 if ra<=5 and rh>n-5 else 0)
                def streak(r):
                    s=0
                    for _,_,g,c in reversed(r):
                        res=1 if g>c else -1 if g<c else 0
                        if res==0 or (s and (res>0)!=(s>0)): break
                        s+=res
                    return s
                x["streak"]=streak(h)-streak(a)
                rest=lambda t:min(10,(ts(m["date"])-lastplayed[t]).total_seconds()/86400) if t in lastplayed else 7
                x["rest"]=min(rest(m["hid"]),7)-min(rest(m["aid"]),7)   # beyond a week, rest stops mattering
                x["_rank"]=(rh,ra,n)
                yield m,x
        if m.get("hs") is None: continue
        lastplayed[m["hid"]]=lastplayed[m["aid"]]=ts(m["date"])
        if lg in leagues:
            g,c=m["hs"],m["as"]
            hist[(lg,m["hid"])].append((m["date"],"home",g,c)); hist[(lg,m["aid"])].append((m["date"],"away",c,g))
            exp=1/(1+10**(-(elo[(lg,m["hid"])]+60-elo[(lg,m["aid"])])/400)); s=1 if g>c else .5 if g==c else 0
            k=20*(1+math.log1p(abs(g-c)))
            elo[(lg,m["hid"])]+=k*(s-exp); elo[(lg,m["aid"])]-=k*(s-exp)

def ologit(xs,b,c1,c2):
    """P(away), P(draw), P(home) for difference x: away if latent < c1, home if > c2."""
    pa=sig(c1-b*xs); ph=1-sig(c2-b*xs); return (ph,max(1e-6,1-ph-pa),pa)
def fit(rows):
    """Ordered logit by gradient descent; rows = [(x, outcome 0 home / 1 draw / 2 away)]."""
    b,c1,c2=0.0,-0.3,0.3
    for it in range(1500):
        gb=gc1=gc2=0
        for x,y in rows:
            e=1e-4
            for name in ("b","c1","c2"):
                pass
            def ll(b_,c1_,c2_): return math.log(ologit(x,b_,c1_,c2_)[y])
            base=ll(b,c1,c2)
            gb+=(ll(b+e,c1,c2)-base)/e; gc1+=(ll(b,c1+e,c2)-base)/e; gc2+=(ll(b,c1,c2+e)-base)/e
        n=len(rows); lr=0.5
        b+=lr*gb/n; c1+=lr*gc1/n; c2=max(c1+0.05,c2+lr*gc2/n)
    return b,c1,c2
