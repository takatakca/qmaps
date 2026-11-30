import contextlib
import csv
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest

from scripts.verify_flexs_parity import (
    IDENTITY_HEADER, SNAPSHOT_HEADER, SOURCE_FILES, SOURCE_LICENCES, VerificationError, main, verify_snapshot,
)


def ident(number):
    return f"00000000-0000-4000-8000-{number:012d}"


class ParityTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        self.manifest_path = self.path / "flexs-basic-snapshot.json"
        self.published = self.path / "guest-export.csv"
        self.rows = [
            [ident(index), source, f"reference privée {index}", 'Nom "Café", entrée', "", "Montréal", "", "QC",
             "Restaurant", "restaurants", "claimed" if source == "rbq" else "listed"]
            for index, source in enumerate(SOURCE_LICENCES, 1)
        ]
        self.manifest = {
            "province": "QC", "selectedColumns": list(SNAPSHOT_HEADER), "sourceLicences": SOURCE_LICENCES.copy(),
            "rows": 7, "duplicateIds": 0, "duplicateSourceReferences": 0,
            "sourceCounts": {source: 1 for source in SOURCE_LICENCES},
            "sourceVisibilityCounts": {"listed": 6, "claimed": 1}, "files": {},
        }
        self.write_snapshot()

    @staticmethod
    def write_csv(path, header, rows):
        with path.open("w", encoding="utf-8", newline="") as out:
            writer = csv.writer(out)
            writer.writerow(header)
            writer.writerows(rows)

    def write_manifest(self):
        self.manifest_path.write_text(json.dumps(self.manifest), encoding="utf-8")

    def write_snapshot(self):
        for basename, sources in SOURCE_FILES.items():
            self.write_source(basename, [r for r in self.rows if r[1] in sources])

    def write_source(self, basename, rows, header=SNAPSHOT_HEADER):
        path = self.path / basename
        self.write_csv(path, header, rows)
        self.manifest["files"][basename] = {"rows": len(rows), "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
        self.write_manifest()

    def cli(self, published=None):
        args = [str(self.manifest_path)]
        if published is not None:
            args.extend(["--published", str(published)])
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = main(args)
        raw = output.getvalue()
        for value in ("Nom", "Café", "Montréal", "reference privée", ident(1), str(self.path)):
            self.assertNotIn(value, raw)
        return code, json.loads(raw)

    def test_source_snapshot_is_not_a_publication_claim(self):
        code, result = self.cli()
        self.assertEqual(code, 0)
        self.assertEqual(result["scope"], "source_snapshot_only")
        self.assertNotIn("published", result)
        self.assertEqual(result["snapshot_rows"], 7)
        self.assertEqual(result["source_counts"], {source: 1 for source in SOURCE_LICENCES})
        self.assertEqual(result["licence_counts"], {"CC BY 4.0": 5, "CC0 1.0": 1, "ODbL 1.0": 1})
        self.assertEqual(result["visibility_counts"], {"listed": 6, "claimed": 1})

    def test_published_parity_ignores_csv_sort_order(self):
        self.write_csv(self.published, IDENTITY_HEADER, [r[:3] for r in reversed(self.rows)])
        code, result = self.cli(self.published)
        self.assertEqual(code, 0)
        self.assertEqual(result["scope"], "published_identity_comparison")
        self.assertEqual(result["published"], {"rows": 7, "matched": 7, "missing": 0, "unexpected": 0})

    def test_same_counts_and_separate_sets_can_hide_swapped_identity_pairs(self):
        published = [r[:3] for r in self.rows]
        published[0][1:], published[1][1:] = published[1][1:], published[0][1:]
        self.write_csv(self.published, IDENTITY_HEADER, published)
        code, result = self.cli(self.published)
        self.assertEqual(code, 1)
        self.assertFalse(result["passed"])
        self.assertEqual(result["published"], {"rows": 7, "matched": 5, "missing": 2, "unexpected": 2})

    def test_distinguishes_extra_missing_and_empty_publication(self):
        for rows, expected in (([], (7, 0)), ([r[:3] for r in self.rows[:-2]] + [[ident(8), "rbq", "extra"]], (2, 1))):
            with self.subTest(expected=expected):
                self.write_csv(self.published, IDENTITY_HEADER, rows)
                code, result = self.cli(self.published)
                self.assertEqual(code, 1)
                self.assertEqual((result["published"]["missing"], result["published"]["unexpected"]), expected)

    def test_tamper_edition_or_unopenable_input_fails_without_echo(self):
        path = self.path / "flexs-basic-cc.csv"
        path.write_bytes(path.read_bytes().replace(b"Restaurant", b"Terrasse!!", 1))
        code, result = self.cli()
        self.assertEqual(code, 2)
        self.assertIn("SHA-256", result["error"])
        path.unlink()
        code, result = self.cli()
        self.assertEqual(code, 2)
        self.assertIn("illisible", result["error"])

    def test_rehashed_wrong_schema_fails(self):
        open_rows = [r for r in self.rows if r[1] != "osm"]
        self.write_source("flexs-basic-cc.csv", open_rows, SNAPSHOT_HEADER[:-1] + ("courriel",))
        with self.assertRaisesRegex(VerificationError, "en-tête"):
            verify_snapshot(self.manifest_path)

    def test_rehashed_wrong_province_and_nonpublic_status_fail(self):
        for index, value in ((7, "ON"), (10, "removed")):
            with self.subTest(index=index):
                original = self.rows[0][index]
                self.rows[0][index] = value
                self.write_snapshot()
                with self.assertRaisesRegex(VerificationError, "province, état public"):
                    verify_snapshot(self.manifest_path)
                self.rows[0][index] = original

    def test_inaccurate_source_and_public_status_counts_fail_even_at_same_total(self):
        self.rows[0][1] = self.rows[1][1]
        self.write_snapshot()
        with self.assertRaisesRegex(VerificationError, "comptes par source"):
            verify_snapshot(self.manifest_path)
        self.rows[0][1] = "mtl_food"
        self.rows[0][10] = "claimed"
        self.write_snapshot()
        with self.assertRaisesRegex(VerificationError, "état public diffèrent"):
            verify_snapshot(self.manifest_path)

    def test_conflicting_source_or_license_partition_fails(self):
        self.manifest["sourceLicences"]["osm"] = "CC BY 4.0"
        self.write_manifest()
        with self.assertRaisesRegex(VerificationError, "licences"):
            verify_snapshot(self.manifest_path)
        self.manifest["sourceLicences"] = SOURCE_LICENCES.copy()
        self.write_manifest()
        open_rows = [r for r in self.rows if r[1] != "osm"]
        open_rows[0] = next(r for r in self.rows if r[1] == "osm")
        self.write_source("flexs-basic-cc.csv", open_rows)
        with self.assertRaisesRegex(VerificationError, "source ou référence"):
            verify_snapshot(self.manifest_path)

    def test_duplicate_uuid_across_files_and_duplicate_source_reference_within_file_fail(self):
        osm = next(r for r in self.rows if r[1] == "osm")
        original_id = osm[0]
        osm[0] = self.rows[0][0]
        self.write_snapshot()
        with self.assertRaisesRegex(VerificationError, "répété"):
            verify_snapshot(self.manifest_path)
        osm[0] = original_id
        self.rows[1][1:3] = self.rows[0][1:3]
        self.write_snapshot()
        with self.assertRaisesRegex(VerificationError, "répété"):
            verify_snapshot(self.manifest_path)

    def test_published_rejects_duplicates_extra_columns_and_bad_uuid(self):
        for header, rows in (
            (IDENTITY_HEADER, [self.rows[0][:3]] * 2),
            (IDENTITY_HEADER, [self.rows[0][:3], [ident(8), *self.rows[0][1:3]]]),
            (IDENTITY_HEADER + ("name",), [self.rows[0][:4]]),
            (IDENTITY_HEADER, [["invalide", *self.rows[0][1:3]]]),
        ):
            with self.subTest(length=len(rows), columns=len(header)):
                self.write_csv(self.published, header, rows)
                code, result = self.cli(self.published)
                self.assertEqual(code, 2)
                self.assertIn("Export QMAPS", result["error"])

    def test_manifest_rejects_path_substitution_duplicate_keys_and_bool_counts(self):
        key = "flexs-basic-cc.csv"
        self.manifest["files"][f"../{key}"] = self.manifest["files"].pop(key)
        self.write_manifest()
        with self.assertRaisesRegex(VerificationError, "deux fichiers attendus"):
            verify_snapshot(self.manifest_path)
        self.manifest["files"][key] = self.manifest["files"].pop(f"../{key}")
        self.manifest["sourceCounts"]["rbq"] = True
        self.write_manifest()
        with self.assertRaisesRegex(VerificationError, "comptes|Comptes"):
            verify_snapshot(self.manifest_path)
        self.manifest_path.write_text('{"rows": 7, "rows": 8}', encoding="utf-8")
        with self.assertRaisesRegex(VerificationError, "Clé répétée"):
            verify_snapshot(self.manifest_path)
