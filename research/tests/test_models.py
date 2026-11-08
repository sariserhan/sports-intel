"""Leakage is proved by changing the future and checking the past did not move."""
import numpy as np
import pandas as pd
import pytest

from sportsintel import data, elo, features, goals, markets, metrics, walkforward as wf


def league(seasons=5, teams=12, code="xx.1", seed=1, start="2015-08-01"):
    """A double round-robin per season, simulated from known strengths."""
    rng = np.random.default_rng(seed)
    strength = dict(zip([f"t{i}" for i in range(teams)], rng.normal(0, 0.3, teams)))
    pairs = [(home, away) for home in strength for away in strength if home != away]
    rows = []
    day = pd.Timestamp(start)
    for season in range(seasons):
        order = rng.permutation(len(pairs))
        for position, pair in enumerate(order):
            home, away = pairs[pair]
            gh = rng.poisson(np.exp(0.35 + strength[home] - strength[away]))
            ga = rng.poisson(np.exp(0.05 + strength[away] - strength[home]))
            rows.append(dict(natural_key=f"{code}{len(rows):05d}", code=code, season=str(2015 + season), date=day.strftime("%Y-%m-%d"),
                             home_key=home, away_key=away, ft_home=gh, ft_away=ga, ht_home=None, ht_away=None))
            if position % (teams // 2) == teams // 2 - 1:
                day += pd.Timedelta(days=4)
        day += pd.Timedelta(days=60)
    return data.prepare(pd.DataFrame(rows))


FRAME = league()


def changed_after(frame, day):
    """Same fixtures, with every result from `day` on replaced."""
    changed = frame.copy()
    later = changed["day"] >= day
    changed.loc[later, "ft_home"] = 9
    changed.loc[later, "ft_away"] = 0
    return data.prepare(changed.drop(columns=["day", "available_day", "outcome", "over25", "btts"]).assign(date=changed["date"].dt.strftime("%Y-%m-%d")))


SPLIT = int(FRAME["day"].iloc[len(FRAME) * 2 // 3])
EARLIER = FRAME["day"] < SPLIT


def test_elo_ignores_the_future():
    pd.testing.assert_frame_equal(elo.rate(FRAME)[EARLIER], elo.rate(changed_after(FRAME, SPLIT))[EARLIER])


def test_goal_rates_ignore_the_future():
    first, last = int(FRAME["day"].iloc[300]), SPLIT
    original = wf.goal_rates(FRAME, goals.GoalConfig(), first, last, workers=1)
    assert len(original) > 50
    pd.testing.assert_frame_equal(original, wf.goal_rates(changed_after(FRAME, SPLIT), goals.GoalConfig(), first, last, workers=1))


def test_base_rates_ignore_the_future():
    first, last = int(FRAME["day"].iloc[300]), SPLIT
    pd.testing.assert_frame_equal(wf.base_rates(FRAME, first, last), wf.base_rates(changed_after(FRAME, SPLIT), first, last))


def test_elo_probabilities_ignore_the_future():
    first, last = int(FRAME["day"].iloc[300]), SPLIT
    left, _ = wf.elo_probabilities(FRAME, elo.EloConfig(), first, last)
    right, _ = wf.elo_probabilities(changed_after(FRAME, SPLIT), elo.EloConfig(), first, last)
    pd.testing.assert_frame_equal(left, right)


def test_form_ignores_the_future():
    pd.testing.assert_frame_equal(features.team_form(FRAME)[EARLIER], features.team_form(changed_after(FRAME, SPLIT))[EARLIER])


def test_gbm_ignores_the_future():
    def run(frame):
        first, last = int(frame["day"].iloc[180]), int(frame["day"].iloc[-1]) + 1
        rates = wf.goal_rates(frame, goals.GoalConfig(), first, last, workers=1)
        _, ratings = wf.elo_probabilities(frame, elo.EloConfig(), first, last)
        table = wf.gbm_table(frame, rates, ratings)
        config = wf.GbmConfig(rounds=20, first_train_rows=100, min_child_samples=20, refit_days=91)
        return wf.gbm_probabilities(frame, table, config, first + 200, last)

    left = run(FRAME)
    right = run(changed_after(FRAME, SPLIT))
    keep = left.index[FRAME.loc[left.index, "day"] < SPLIT]
    assert len(keep) > 20
    pd.testing.assert_frame_equal(left.loc[keep], right.loc[keep])


def two_matches(gap_days):
    base = pd.DataFrame([
        dict(natural_key="a", code="c", season="1", date="2020-01-01", home_key="A", away_key="B", ft_home=5, ft_away=0, ht_home=None, ht_away=None),
        dict(natural_key="b", code="c", season="1", date=str((pd.Timestamp("2020-01-01") + pd.Timedelta(days=gap_days)).date()), home_key="A", away_key="C", ft_home=1, ft_away=1, ht_home=None, ht_away=None),
    ])
    return data.prepare(base)


@pytest.mark.parametrize("gap,changes", [(0, False), (1, False), (2, True)])
def test_a_result_counts_exactly_two_days_later(gap, changes):
    rating = elo.rate(two_matches(gap))
    assert bool(rating["elo_home"].iloc[1] != rating["elo_home"].iloc[0]) is changes


def test_form_uses_the_same_two_day_rule():
    assert features.team_form(two_matches(1))["known_home"].iloc[1] == 0
    assert features.team_form(two_matches(2))["known_home"].iloc[1] == 1


def test_rest_days_use_the_schedule_not_the_result():
    assert features.team_form(two_matches(1))["rest_home"].iloc[1] == 1


def test_goal_fit_excludes_unavailable_results():
    cutoff = int(FRAME["day"].iloc[400])
    window = FRAME[FRAME["available_day"] <= cutoff]
    late = FRAME[(FRAME["available_day"] > cutoff) & (FRAME["day"] <= cutoff)]
    left = goals.fit(window, cutoff, goals.GoalConfig())
    right = goals.fit(pd.concat([window, late.assign(ft_home=9)]), cutoff, goals.GoalConfig())
    np.testing.assert_array_equal(left.attack, right.attack)


def test_week_cutoff_precedes_every_predicted_match():
    rates = wf.goal_rates(FRAME, goals.GoalConfig(), int(FRAME["day"].iloc[300]), SPLIT, workers=1)
    assert (rates["cutoff_day"] <= FRAME.loc[rates.index, "day"]).all()


def test_development_code_refuses_holdout_rows():
    with pytest.raises(ValueError, match="Holdout"):
        data.assert_no_holdout(pd.DataFrame({"date": [pd.Timestamp("2025-07-01")]}))


def test_new_team_starts_weak():
    model = goals.fit(FRAME, int(FRAME["day"].iloc[-1]), goals.GoalConfig())
    frame = pd.DataFrame({"home_key": ["brand new", "t0"], "away_key": ["t1", "t1"]})
    home, _ = goals.predict_rates(model, frame)
    assert model.new_attack <= np.mean(model.attack)
    assert model.new_defence <= np.mean(model.defence)
    assert home[0] > 0


def test_fit_recovers_a_known_home_advantage():
    big = league(seasons=8, teams=14, seed=3)
    model = goals.fit(big, int(big["day"].iloc[-1]) + 3, goals.GoalConfig(decay_per_day=0.0, lookback_days=5000, ridge=0.1))
    assert model.home == pytest.approx(0.30, abs=0.06)


def test_score_grid_sums_to_one_and_markets_agree():
    grid = markets.score_grid(np.array([1.4, 2.2]), np.array([1.1, 0.6]), -0.1)
    np.testing.assert_allclose(grid.sum(axis=(1, 2)), 1.0)
    result = markets.markets(grid)
    np.testing.assert_allclose(result["p_home"] + result["p_draw"] + result["p_away"], 1.0)


def test_rho_zero_is_independent_poisson():
    np.testing.assert_allclose(markets.score_grid(np.array([1.3]), np.array([0.9]), 0.0),
                               markets.poisson_pmf(np.array([1.3]))[:, :, None] * markets.poisson_pmf(np.array([0.9]))[:, None, :])


def test_negative_rho_raises_low_draws():
    plain = markets.score_grid(np.array([1.3]), np.array([1.1]), 0.0)
    adjusted = markets.score_grid(np.array([1.3]), np.array([1.1]), -0.1)
    assert adjusted[0, 0, 0] > plain[0, 0, 0]
    assert adjusted[0, 1, 1] > plain[0, 1, 1]


def test_metrics_on_known_values():
    probabilities = np.array([[0.5, 0.25, 0.25]])
    assert metrics.log_loss_multi(probabilities, np.array([0]))[0] == pytest.approx(np.log(2))
    assert metrics.brier_multi(probabilities, np.array([0]))[0] == pytest.approx(0.375)
    assert metrics.rps(np.array([[1.0, 0.0, 0.0]]), np.array([2]))[0] == pytest.approx(1.0)


def test_perfectly_calibrated_probabilities_score_near_zero():
    rng = np.random.default_rng(1)
    p = rng.uniform(0.1, 0.9, 50000)
    y = (rng.uniform(size=p.size) < p).astype(int)
    report = metrics.calibration(p, y)
    assert report["ece"] < 0.01
    assert report["slope"] == pytest.approx(1.0, abs=0.05)


def test_overconfident_probabilities_show_a_low_slope():
    rng = np.random.default_rng(1)
    p = rng.uniform(0.2, 0.8, 50000)
    y = (rng.uniform(size=p.size) < p).astype(int)
    stretched = 1 / (1 + np.exp(-2 * np.log(p / (1 - p))))
    assert metrics.calibration(stretched, y)["slope"] == pytest.approx(0.5, abs=0.05)


def test_paired_interval_spans_zero_for_noise():
    rng = np.random.default_rng(1)
    left, right = rng.normal(size=5000), rng.normal(size=5000)
    interval = metrics.paired_interval(left, right, np.arange(5000) // 5)
    assert interval["low"] < 0 < interval["high"]


def test_pool_returns_a_distribution_and_its_endpoints():
    left, right = np.array([[0.6, 0.2, 0.2]]), np.array([[0.2, 0.3, 0.5]])
    np.testing.assert_allclose(wf.pool(left, right, 1.0), left)
    np.testing.assert_allclose(wf.pool(left, right, 0.5).sum(), 1.0)


def test_a_future_row_cannot_affect_anything():
    """Upcoming fixtures carry placeholder scores, which must never be read."""
    frame = FRAME.copy()
    tail = frame.index[-20:]
    frame.loc[tail, "available_day"] = 10 ** 7
    other = frame.copy()
    other.loc[tail, "ft_home"] = 9
    pd.testing.assert_frame_equal(elo.rate(frame), elo.rate(other))
    first, last = int(frame["day"].iloc[200]), int(frame["day"].iloc[-1]) + 1
    pd.testing.assert_frame_equal(wf.goal_rates(frame, goals.GoalConfig(), first, last, workers=1), wf.goal_rates(other, goals.GoalConfig(), first, last, workers=1))
    pd.testing.assert_frame_equal(features.team_form(frame), features.team_form(other))


def test_forward_refit_date_is_fixed_by_the_calendar():
    import forward
    assert forward.last_refit("2015-07-01", 182, data.day_of("2026-11-06")) == forward.last_refit("2015-07-01", 182, data.day_of("2026-11-07"))
    assert forward.last_refit("2015-07-01", 182, data.day_of("2026-11-06")) <= data.day_of("2026-11-06")


def test_league_table_sees_only_available_results():
    from sportsintel import standings
    table = standings.league_table(FRAME)
    first_day = FRAME["day"].min()
    opening = FRAME["day"] < first_day + data.AVAILABILITY_DAYS
    # Nothing is known before the first results become available, so every opening table is the prior.
    assert np.allclose(table.loc[opening, "st_ppg_home"], standings.PRIOR_PPG)
    assert table.loc[opening, "st_rank_home"].isna().all()
    # Changing a match's own score cannot move the table it was given.
    changed = FRAME.copy()
    changed.loc[100, ["ft_home", "ft_away"]] = [9, 0]
    assert np.allclose(standings.league_table(changed).loc[100].fillna(-1), table.loc[100].fillna(-1))


def test_league_table_ranks_the_strongest_near_the_top_and_remembers_last_season():
    from sportsintel import standings
    table = standings.league_table(FRAME)
    late = FRAME.index[FRAME["season"] == "2019"][-50:]
    assert table.loc[late, ["st_rank_home", "st_rank_away"]].stack().between(0, 1).all()
    assert table.loc[late, "prev_ppg_home"].notna().all()
    assert standings.previous_season("2026-27") == "2025-26" and standings.previous_season("2026") == "2025"


def test_recalibration_uses_only_the_past_and_leaves_thin_windows_alone():
    from sportsintel import calibrate
    probabilities = pd.DataFrame({"p_home": 0.45, "p_draw": 0.27, "p_away": 0.28}, index=FRAME.index)
    first, last = int(FRAME["day"].min()), int(FRAME["day"].max()) + 1
    fixed = calibrate.recalibrate(FRAME, probabilities, first, last, refit_days=120, min_rows=200)
    early = FRAME["available_day"] <= first + 120
    assert np.allclose(fixed.loc[FRAME.index[FRAME["day"] < first + 120], "p_home"], 0.45)
    later = fixed.loc[FRAME.index[FRAME["day"] >= first + 500]]
    assert np.allclose(later[calibrate.COLUMNS].sum(axis=1), 1)
    # A constant forecast is corrected towards how often each result happened before.
    assert abs(later["p_home"].mean() - (FRAME["outcome"] == 0).mean()) < 0.05
    assert early.any()
