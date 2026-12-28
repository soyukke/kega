import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
import koto_spec
import tla
import verify_cache


class KotoModelTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tool = koto_spec.prepare()

    def check(self, machines, mutate=None):
        model = tla.Model(machines)
        seen = model.explore()[0]
        source = koto_spec.render(model, len(seen) + 1)
        if mutate:
            changed = mutate(source)
            self.assertNotEqual(source, changed)
            source = changed
        with tempfile.TemporaryDirectory() as tmp, patch.object(koto_spec, "render", return_value=source):
            return koto_spec.check(self.tool, Path(tmp) / "model.koto", model, seen)

    def test_chain(self):
        chain = {
            "page": {"initial": ["a", "b"], "moves": {"a": ["b"], "b": ["a"]}},
            "item": {"initial": ["x"], "reset": ["y"], "parent": ["page", "b"],
                     "moves": {"x": ["y"], "y": ["x"]}},
            "child": {"initial": ["on"], "parent": ["item", "y"],
                      "moves": {"on": ["off"], "off": []}, "ends": ["off"]},
        }
        self.assertIsNone(self.check(chain))
        self.assertIn("違う", self.check(chain, lambda text: text.replace("    require m0 == State0::V0_1\n    require m1", "    require m1")))

    def test_disjoint_initial_states(self):
        machine = {"flow": {"initial": ["a", "b"], "moves": {"a": [], "b": []}, "ends": ["a", "b"]}}
        self.assertIsNone(self.check(machine))
        self.assertIn("FAIL", self.check(machine, lambda text: text.replace(" or m0 == State0::V0_1", "", 1)))

    def test_two_self_loops(self):
        machine = {"a": {"initial": ["x"], "moves": {"x": ["x"]}},
                   "b": {"initial": ["y"], "parent": ["a", "x"], "moves": {"y": ["y"]}}}
        self.assertIsNone(self.check(machine))

    def test_dead_end_and_unreachable(self):
        machine = {"flow": {"initial": ["start"], "moves": {"start": ["end"], "end": []}, "ends": ["end"]}}
        self.assertIsNone(self.check(machine))
        self.assertIn("NoDeadEnd", self.check(machine, lambda text: text.replace("invariant NoDeadEnd {", "invariant NoDeadEnd { false and ")))
        self.assertIn("FAIL", self.check(machine, lambda text: text.replace("require m0 == State0::V0_0", "require false")))
        self.assertIn("検証失敗", self.check(machine, lambda text: text.replace("max_states = 3", "max_states = 1")))

    def test_cache_boundaries(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            game = root / "game"
            game.mkdir()
            def key(stage="koto"):
                return verify_cache.stage_key(root, game, root / "binary", stage, "fixed")
            first = key()
            self.assertNotEqual(first, key("spec"))
            (game / "draw.kizu").write_text("edit")
            self.assertEqual(first, key())
            for name in ("states.json", "machines.json"):
                before = key()
                (game / name).write_text("{}")
                self.assertNotEqual(before, key())


if __name__ == "__main__":
    unittest.main()
