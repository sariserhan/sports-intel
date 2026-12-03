"""Rules the owner approved from the loss review (losses.py), applied when the weekly picks are built.

rules.json holds every decision: {"rules": {"hold-market-basketball winner": {"decision": "approved",
"on": "2026-12-20", "why": "..."}}}. Only approved rules act. A rule holds a leg the way a failed
market check does: the leg stays on Build a slip, marked with the rule, and never goes on the
engine's slips or list. Rule ids name what they hold: hold-market-<sport> <market>,
hold-competition-<code>, hold-sport-<sport>, hold-band-<lo>%-<hi>%.
"""
import json,os
HERE=os.path.dirname(os.path.abspath(__file__))
RULES=os.path.join(HERE,"rules.json")

def approved(path=RULES):
    if not os.path.exists(path): return {}
    return {k:v for k,v in json.load(open(path)).get("rules",{}).items() if v.get("decision")=="approved"}

def _band(rid):
    lo,hi=rid.split("-")[-2:]
    return float(lo.rstrip("%"))/100,float(hi.rstrip("%"))/100

def held_by(leg,chance,rules):
    """The approved rule that holds this leg, as a note for the page, or None."""
    for rid,v in rules.items():
        kind=rid.split("-")[1]; value=rid.split("-",2)[2]
        hit=(kind=="market" and value==f"{leg['sport']} {leg['market']}") or (kind=="competition" and value==leg["competition"]) \
            or (kind=="sport" and value==leg["sport"])
        if kind=="band":
            lo,hi=_band(rid); hit=lo<=chance<(hi if hi<1 else 1.0001)
        if hit: return f"held by rule {rid}, approved {v.get('on','')}".strip()
    return None
