import os,sys
from datetime import datetime, timezone
sys.path.insert(0,os.path.join(os.path.dirname(__file__),".."))
from value_v2 import summarize

def test_first_published_groups_and_missing_close():
    bet = dict(id="1", sport="basketball", home="H", away="A", market="winner", side="home",
               price=2.1, line=None, fair=.5, edge=.05, found="2026-12-01T10:00Z",
               kickoff="2026-12-02T12:00Z", rating="strong")
    entries = [bet, dict(bet,id="2",rating="mixed"),dict(bet,id="3",found=bet["kickoff"])]
    close = {"1":dict(o={"H":1.8,"A":2.0},hs=110,finish="Final",**{"as":100}),
             "2":dict(o={},hs=90,finish="Final",**{"as":100})}
    baseline,supported,strong = summarize(entries,close,datetime(2026,12,3,tzinfo=timezone.utc))
    assert baseline["roi"] == .05 and baseline["closed"] == 1 and baseline["settled"] == 2
    assert strong["clv"] > 0 and supported["roi"] == 1.1 and strong["n"] == 1
