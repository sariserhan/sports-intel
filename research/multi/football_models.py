"""Team rating and goals model for the football games outside the frozen model's ten leagues.

The same two models the ten leagues show beside LightGBM (research/sportsintel), with the frozen
settings (research/frozen_config.json), run on the results the pick engine collects
(research/engine/matches.json): this season and last for every league it follows.

  Team rating   Elo on every league game, carried across leagues by ESPN's team id; the rating gap
                becomes home · draw · away through a logistic fit on each league's past gaps
                (all leagues pooled where one has fewer than 200 games).
  Goals model   Dixon-Coles, fitted per league on its results with the frozen decay and ridge;
                a league with fewer than 150 results gets none.

Only league games get them: a cup or UEFA tie sets clubs from different leagues against each other,
and neither model has tested how those leagues compare. A result counts two days after the game,
the availability rule the ten leagues use. Not tested outside the ten leagues: the record under the
Predictions table scores them once games are played."""
from __future__ import annotations

import json,os,re,sys
import datetime as dt

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression

ROOT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"..")
sys.path.insert(0,ROOT)
from sportsintel import elo as elo_module, goals as goal_module  # noqa: E402
from sportsintel.data import AVAILABILITY_DAYS  # noqa: E402
from sportsintel.markets import markets, score_grid  # noqa: E402

LEAGUE=re.compile(r"^[a-z]{3}\.\d$")
MIN_MAPPING_GAMES=200
NEVER=10**9  # available_day of a game not yet played: its result never enters

def frozen_configs(path=os.path.join(ROOT,"frozen_config.json")):
    c=json.load(open(path))["configs"]
    return elo_module.EloConfig(**c["elo"]),goal_module.GoalConfig(**c["goal"])

def _day(date:str)->int:
    return int((pd.Timestamp(date[:10])-pd.Timestamp("2000-01-01")).days)

def _frame(matches)->pd.DataFrame:
    """League games with both teams known: played ones with their score, the rest as targets."""
    rows=[]
    for m in matches:
        if not LEAGUE.match(m.get("league","")) or not m.get("hid") or not m.get("aid"): continue
        played=m.get("state")=="post" and m.get("hs") is not None and m.get("as") is not None
        day=_day(m["date"])
        rows.append({"id":m["id"],"code":m["league"],"season":str(m.get("season","")),"home_key":m["hid"],"away_key":m["aid"],
                     "date":m["date"],"day":day,"available_day":day+AVAILABILITY_DAYS if played else NEVER,
                     "ft_home":m["hs"] if played else np.nan,"ft_away":m["as"] if played else np.nan,"played":played})
    f=pd.DataFrame(rows)
    if f.empty: return f
    f["outcome"]=np.where(f["played"],(f["ft_home"]<f["ft_away"]).astype(int)*2+(f["ft_home"]==f["ft_away"]).astype(int),-1)
    return f.sort_values(["day","id"]).reset_index(drop=True)

def _three(p)->list[float]:
    p=np.asarray(p,float); p=p/p.sum()
    return [round(float(x),4) for x in p]

def rating_forecasts(f:pd.DataFrame,targets:pd.Index,config,today:int)->dict[str,list[float]]:
    """Home · draw · away from the Elo gap, for the target rows."""
    ratings=elo_module.rate(f,config)
    gap=((ratings["elo_home"]-ratings["elo_away"])/400.0).to_numpy()
    known=(f["available_day"]<=today).to_numpy()
    # The first season's ratings start everyone level; a gap means little until teams have played.
    settled=known&(f["day"]>=f["day"].min()+120).to_numpy()
    out={}
    pooled=None
    for code,idx in f.loc[targets].groupby("code").groups.items():
        own=settled&(f["code"]==code).to_numpy()
        if own.sum()>=MIN_MAPPING_GAMES and len(np.unique(f["outcome"][own]))==3:
            model=LogisticRegression(C=10.0,max_iter=200).fit(gap[own,None],f["outcome"][own])
        else:
            if pooled is None:
                if settled.sum()<MIN_MAPPING_GAMES: continue
                pooled=LogisticRegression(C=10.0,max_iter=200).fit(gap[settled,None],f["outcome"][settled])
            model=pooled
        pos=f.index.get_indexer(idx)
        for i,p in zip(idx,model.predict_proba(gap[pos,None])):
            out[f.at[i,"id"]]=_three(p)
    return out

def goal_forecasts(f:pd.DataFrame,targets:pd.Index,config,today:int)->dict[str,list[float]]:
    """Home · draw · away from each league's Dixon-Coles fit, for the target rows."""
    out={}
    played=f[f["played"]]
    for code,idx in f.loc[targets].groupby("code").groups.items():
        fit=goal_module.fit(played[played["code"]==code],today,config)
        if fit is None: continue
        rows=f.loc[idx]
        home,away=goal_module.predict_rates(fit,rows)
        grid=markets(score_grid(home,away,fit.rho))
        for k,i in enumerate(idx):
            out[f.at[i,"id"]]=_three([grid["p_home"][k],grid["p_draw"][k],grid["p_away"][k]])
    return out

def forecasts(matches,ids,now:str)->dict[str,dict]:
    """{id: {"rating": [h,d,a] | None, "goals": [h,d,a] | None}} for the given games not yet played."""
    f=_frame(matches)
    if f.empty: return {}
    today=_day(now)
    # A result not yet available by now is as good as unplayed: no model sees it.
    late=f["available_day"]>today
    f.loc[late,"available_day"]=NEVER; f.loc[late,"played"]=False
    want=set(ids)
    targets=f.index[(~f["played"])&f["id"].isin(want)]
    if not len(targets): return {}
    elo_config,goal_config=frozen_configs()
    rating=rating_forecasts(f,targets,elo_config,today)
    goals=goal_forecasts(f,targets,goal_config,today)
    return {gid:{"rating":rating.get(gid),"goals":goals.get(gid)} for gid in f.loc[targets,"id"] if gid in rating or gid in goals}

if __name__=="__main__":
    m=json.load(open(os.path.join(ROOT,"engine","matches.json")))
    now=dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    soon=[x["id"] for x in m if x.get("state")!="post" and x["date"]>=now and x["date"][:10]<=(dt.date.today()+dt.timedelta(days=8)).isoformat()]
    out=forecasts(m,soon,now)
    print(f"{len(out)} of {len(soon)} upcoming games forecast")
