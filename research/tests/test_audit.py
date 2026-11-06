import audit_paper as audit

PRICES = {"home": 2.0, "draw": 3.5, "away": 4.0}


def test_proportional_removes_the_margin_and_keeps_ratios():
    fair = audit.proportional(PRICES)
    assert abs(sum(fair.values()) - 1) < 1e-12
    assert abs(fair["home"] / fair["away"] - 2.0) < 1e-12


def test_power_takes_more_from_the_longshot():
    assert audit.power(PRICES)["away"] < audit.proportional(PRICES)["away"]
    assert abs(sum(audit.power(PRICES).values()) - 1) < 1e-6


def test_a_book_missing_an_outcome_does_not_count():
    assert audit.consensus({"a": PRICES, "b": {"home": 2.0, "away": 4.0}})["books"] == 1


def test_median_of_an_even_count_is_the_average_of_the_middle_two():
    market = audit.consensus({"a": PRICES, "b": {**PRICES, "away": 5.0}})
    assert market["prices"]["away"] == 4.5


def test_decide_needs_three_books():
    market = audit.consensus({"a": PRICES, "b": PRICES})
    assert audit.decide({"home": 0.9, "draw": 0.05, "away": 0.05}, market)["decision"] == "insufficient_books"


def test_decide_takes_the_highest_value_among_qualifiers():
    market = {"books": 3, "probabilities": {"home": 0.5, "draw": 0.3, "away": 0.2}, "prices": {"home": 1.9, "draw": 3.2, "away": 4.8}}
    result = audit.decide({"home": 0.36, "draw": 0.36, "away": 0.28}, market)
    assert result["pick"]["selection"] == "away"


def test_a_gap_under_five_points_is_no_bet_even_with_high_value():
    market = {"books": 3, "probabilities": {"home": 0.1, "draw": 0.3, "away": 0.6}, "prices": {"home": 20.0, "draw": 3.2, "away": 1.6}}
    assert audit.decide({"home": 0.14, "draw": 0.3, "away": 0.56}, market)["decision"] == "no_edge"


def artifact(at, price, key="h2h"):
    outcomes = [{"name": "A", "price": price}, {"name": "B", "price": 3.0}, {"name": "Draw", "price": 3.1}]
    return {"observedAt": at, "events": [{"id": "e", "home_team": "A", "away_team": "B", "bookmakers": [{"key": "x", "markets": [{"key": key, "outcomes": outcomes}]}]}]}


def test_visible_books_ignores_lay_markets_and_later_quotes():
    registered = audit.parse_time("2026-11-06T18:00:00Z")
    decided = audit.parse_time("2026-11-06T20:00:00Z")
    commence = audit.parse_time("2026-11-07T20:00:00Z")
    artifacts = [artifact("2026-11-06T19:00:00Z", 2.0), artifact("2026-11-06T19:30:00Z", 9.0, "h2h_lay"), artifact("2026-11-06T21:00:00Z", 8.0)]
    assert audit.visible_books(artifacts, "e", decided, registered, commence)["x"]["home"] == 2.0


def test_visible_books_ignores_quotes_before_registration():
    registered = audit.parse_time("2026-11-06T18:00:00Z")
    books = audit.visible_books([artifact("2026-11-06T17:00:00Z", 2.0)], "e", registered, registered, audit.parse_time("2026-11-07T20:00:00Z"))
    assert books == {}


def test_spread_slope_finds_compression():
    market = [0.1, 0.2, 0.3, 0.5, 0.7, 0.8]
    model = [float(p) for p in audit.np.exp(0.7 * audit.logit(audit.np.array(market))) / (1 + audit.np.exp(0.7 * audit.logit(audit.np.array(market))))]
    assert abs(audit.spread_slope(market, model) - 0.7) < 1e-9


def test_calibration_counts_each_bucket():
    rows = audit.calibration([(0.15, 1), (0.15, 0), (0.25, 0)], [0, 0.2, 0.4])
    assert [row["n"] for row in rows] == [2, 1]
    assert rows[0]["observed"] == 0.5


def test_swapped_turns_home_and_away_round():
    assert audit.swapped({"home": 0.5, "draw": 0.3, "away": 0.2}) == {"home": 0.2, "draw": 0.3, "away": 0.5}


def matches():
    rows = []
    for index in range(30):
        home = 0.15 + index * 0.012
        draw = 0.26 + index * 0.001
        market = {"home": home, "draw": draw, "away": 1 - home - draw}
        rows.append({"market": market, "model": {"home": (home + 0.4) / 2, "draw": 0.27, "away": 1 - (home + 0.4) / 2 - 0.27}, "prices": {o: 0.95 / market[o] for o in market}})
    return rows


def test_the_nulls_are_reproducible():
    assert audit.compression_null(matches(), rounds=50) == audit.compression_null(matches(), rounds=50)
    assert audit.no_skill_null(matches(), rounds=50) == audit.no_skill_null(matches(), rounds=50)


def test_pure_compression_backs_outsiders_with_no_match_knowledge():
    assert audit.compression_null(matches(), rounds=200)["underdog_share"] > 0.9
