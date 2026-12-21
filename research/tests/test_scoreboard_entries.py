import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "multi"))
import us_games


class ScoreboardEntries(unittest.TestCase):
    def test_placeholder_does_not_hide_other_games(self):
        teams = [{"homeAway": side, "team": {"id": side}} for side in ("home", "away")]
        game = {"id": "123", "date": "2026-12-21", "competitions": [{"competitors": teams}],
                "status": {"type": {"completed": False, "state": "pre"}}}
        with patch.object(us_games, "get", return_value={"events": [{}, {"competitions": []}, game]}):
            rows = us_games.scoreboard(("nba", "202612"))
        self.assertEqual([row["id"] for row in rows], ["123"])

    def test_missing_finished_result_still_fails(self):
        game = {"id": "123", "status": {"type": {"completed": True}}}
        with patch.object(us_games, "get", return_value={"events": [game]}):
            with self.assertRaisesRegex(RuntimeError, "missing matchup"):
                us_games.scoreboard(("nba", "202612"))
