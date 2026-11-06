import numpy as np
import pandas as pd
import pytest

import market_info
from sportsintel import blend


def world(n=4000, seed=3, informative=True):
    rng = np.random.default_rng(seed)
    truth = rng.dirichlet([6, 4, 5], n)
    noise = rng.dirichlet([40, 40, 40], n) * 3
    market = truth * noise
    market /= market.sum(axis=1, keepdims=True)
    other = rng.dirichlet([6, 4, 5], n)
    model = truth if informative else other
    outcome = np.array([rng.choice(3, p=row) for row in truth])
    return market, model, outcome


def test_market_weights_return_the_market_exactly():
    market, model, _ = world(50)
    assert np.allclose(blend.combine(market, model, blend.MARKET_ONLY), market)


def test_an_informative_model_earns_weight():
    market, model, outcome = world()
    assert blend.fit(market, model, outcome, 1.0)[1] > 0.3


def test_an_empty_model_earns_almost_none():
    market, model, outcome = world(informative=False)
    assert abs(blend.fit(market, model, outcome, 1.0)[1]) < 0.05


def test_a_huge_penalty_stays_at_the_market():
    market, model, outcome = world()
    a, b = blend.fit(market, model, outcome, 1e7)
    assert abs(a - 1) < 0.01 and abs(b) < 0.01


def test_choose_uses_validation_and_refits_on_everything():
    market, model, outcome = world(1000)
    chosen = blend.choose(market, model, outcome, 700, [1, 10, 100])
    assert chosen["lambda"] == min(chosen["trials"], key=lambda t: t["validation_log_loss"])["lambda"]
    assert (chosen["a"], chosen["b"]) == pytest.approx(blend.fit(market, model, outcome, chosen["lambda"]))


def test_the_interval_resamples_weeks_not_matches():
    values = np.array([1.0] * 50 + [-1.0] * 50)
    together = blend.week_interval(values, np.array([0] * 50 + [1] * 50), draws=2000)
    apart = blend.week_interval(values, np.arange(100), draws=2000)
    assert together[1] - together[0] > apart[1] - apart[0]


PROTOCOL = {"split": {"fitMatches": 300, "validationMatches": 100, "testMatches": 800}, "combination": {"lambdaCandidates": [1, 10, 100]}}


def frame(n, start="2026-12-01", first_cohort=0):
    market, model, outcome = world(n)
    return pd.DataFrame({
        "key": [f"m{i:05}" for i in range(n)], "kickoff": pd.date_range(start, periods=n, freq="6h", tz="UTC").astype(str), "week": [f"w{i // 40}" for i in range(n)], "first_cohort": first_cohort,
        "outcome": [("home", "draw", "away")[o] for o in outcome],
        **{f"market_{o}": market[:, i] for i, o in enumerate(("home", "draw", "away"))}, **{f"lightgbm_{o}": model[:, i] for i, o in enumerate(("home", "draw", "away"))},
    })


def test_fit_waits_for_enough_matches():
    with pytest.raises(market_info.NotYet, match="399 of 400"):
        market_info.fit_step(frame(399), PROTOCOL, None)


def test_the_first_cohort_never_counts():
    with pytest.raises(market_info.NotYet, match="0 of 400"):
        market_info.fit_step(frame(500, first_cohort=1), PROTOCOL, None)


def test_unsettled_matches_never_count():
    rows = frame(500)
    rows.loc[rows.index >= 100, "outcome"] = np.nan
    with pytest.raises(market_info.NotYet, match="100 of 400"):
        market_info.fit_step(rows, PROTOCOL, None)


def test_fit_uses_only_the_first_matches_in_kickoff_order():
    assert market_info.fit_step(frame(420), PROTOCOL, None)["last_kickoff"].startswith((pd.Timestamp("2026-12-01", tz="UTC") + pd.Timedelta(hours=6 * 399)).isoformat()[:13])


def test_frozen_weights_cannot_be_refit():
    with pytest.raises(market_info.NotYet, match="stay frozen"):
        market_info.fit_step(frame(500), PROTOCOL, {"frozen_at": "2026-12-01T00:00:00Z", "config": {"a": 1, "b": 0}})


def test_score_cannot_run_before_a_freeze():
    with pytest.raises(market_info.NotYet, match="Nothing is frozen"):
        market_info.score_step(frame(900), PROTOCOL, None)


def test_score_ignores_matches_from_before_the_freeze_and_waits_for_all_800():
    with pytest.raises(market_info.NotYet, match="799 of 800"):
        market_info.score_step(frame(900), PROTOCOL, {"frozen_at": str(pd.Timestamp("2026-12-01", tz="UTC") + pd.Timedelta(hours=6 * 100)), "config": {"a": 1, "b": 0}})


def test_no_improvement_is_claimed_when_the_weights_are_the_market():
    result = market_info.score_step(frame(900), PROTOCOL, {"frozen_at": "2026-11-01T00:00:00Z", "config": {"a": 1, "b": 0}})
    assert result["matches"] == 800 and result["combined_minus_market"] == pytest.approx(0) and result["improvement_established"] is False
