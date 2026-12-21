"""Produce only pre-kickoff V6 and V5 core probabilities for the current V4 refresh."""

from .forward import ROOT, OUT, read, save, at, utcnow, run


def release(ledger, v4, now):
    games = []
    for key, item in v4.items():
        peer = item["last"]
        row = ledger.get(key)
        if not row or "result" in row or row["late"] or "result" in peer:
            continue
        if (
            peer["espn"] != row["id"]
            or peer["league"] != row["league"]
            or at(peer["kickoff"]) != at(row["kickoff"])
            or not at(row["sourceIssued"])
            <= at(peer["issued"])
            <= at(row["issued"])
            <= now
            < at(row["kickoff"])
            or (now - at(row["issued"])).total_seconds() > 2700
            or row["models"].get("V4") != peer["models"]["v4"]
        ):
            continue
        games.append(
            dict(
                id=row["id"],
                key=key,
                kickoff=row["kickoff"],
                league=row["league"],
                v4Issued=peer["issued"],
                issued=row["issued"],
                V6=row["models"]["V6"],
                V5=row["models"]["V5core"],
            )
        )
    return games


if __name__ == "__main__":
    # Local evaluation copy only. The independent scoring workflow owns its ledger.
    run()
    games = release(read(ROOT / "ledger.gz"), read(OUT.parent / "v4-ledger.json"), utcnow())
    save(ROOT / "ready.json", games)
    print(f"V6 · {len(games)} validated soccer forecasts ready for publication")
