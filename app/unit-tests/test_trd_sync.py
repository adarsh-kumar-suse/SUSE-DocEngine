import sys, unittest, tempfile, json, hashlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import sync_trd_catalog as s
from trd_catalog import PIN


class RefreshTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.target = Path(self.tmp.name) / "catalog/trd.json"
        self.fallback = Path(__file__).resolve().parents[1] / "catalog/trd.json"
        self.commit = "1" * 40
        self.tree = "2" * 40
        self.name = "references/wso2/adoc/rc_suse-rancher_wso2-vars.adoc"
        self.raw = b":comp9: example\n:comp9-provider: Example\n"
        self.blob = hashlib.sha1(
            b"blob " + str(len(self.raw)).encode() + b"\0" + self.raw
        ).hexdigest()

    def tearDown(self):
        self.tmp.cleanup()

    def fixture(self, url, limit):
        if url.endswith("/commits/main"):
            return json.dumps(
                {"sha": self.commit, "commit": {"tree": {"sha": self.tree}}}
            ).encode()
        if "/git/trees/" in url:
            return json.dumps(
                {
                    "sha": self.tree,
                    "truncated": False,
                    "tree": [
                        {
                            "path": self.name,
                            "sha": self.blob,
                            "type": "blob",
                            "mode": "100644",
                            "size": len(self.raw),
                        }
                    ],
                }
            ).encode()
        if url.startswith(s.RAW + "/"):
            return self.raw
        raise ValueError("unexpected URL")

    def test_existing_inventory_coverage(self):
        old = s.read_catalog(self.fallback)
        self.assertTrue(
            all(s.SOURCE.fullmatch(f["path"]) for f in old["files"]),
            [f["path"] for f in old["files"] if not s.SOURCE.fullmatch(f["path"])],
        )

    def test_update_no_change_and_bad_blob_keeps_last_good(self):
        r = s.refresh(self.target, self.fallback, self.fixture)
        self.assertEqual(r["status"], "updated")
        data = s.read_catalog(self.target)
        self.assertEqual(data["commit"], self.commit)
        self.assertEqual(data["files"][0]["rows"][0]["key"], "comp9")
        before = self.target.read_bytes()
        self.assertEqual(
            s.refresh(self.target, self.fallback, self.fixture)["status"], "up-to-date"
        )
        self.commit = "3" * 40
        self.raw = b":comp9: tampered\n"
        # new blob entry declared, downloaded bytes don't match its hash
        self.blob = "4" * 40
        with self.assertRaises(ValueError):
            s.refresh(self.target, self.fallback, self.fixture)
        self.assertEqual(self.target.read_bytes(), before)

    def test_empty_tree_retains_bundled(self):
        def bad(url, limit):
            if "/git/trees/" in url:
                return b'{"sha":"2222222222222222222222222222222222222222","truncated":true,"tree":[]}'
            return self.fixture(url, limit)

        with self.assertRaises(ValueError):
            s.refresh(self.target, self.fallback, bad)
        self.assertFalse(self.target.exists())

    def test_fixed_repo_network_scope(self):
        with self.assertRaises(ValueError):
            s.fetch("https://example.com/", 10)


if __name__ == "__main__":
    unittest.main()
