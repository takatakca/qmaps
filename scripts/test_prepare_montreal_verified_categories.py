import contextlib
import csv
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import prepare_montreal_verified_categories as prepare
from scripts.verify_flexs_parity import SNAPSHOT_HEADER, SOURCE_FILES, SOURCE_LICENCES, VerificationError


def identifier(number):
    return f"00000000-0000-4000-8000-{number:012d}"


def csv_bytes(header, rows):
    stream = io.StringIO(newline="")
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerows([header, *rows])
    return stream.getvalue().encode("utf-8")


def snapshot_row(number, ref, name, *, source="mtl_food", city="Montréal", trade="Restaurant", alias=""):
    return (identifier(number), source, ref, name, alias, city, "", "QC", trade, "", "listed")


def municipal(ref, name, city="Montréal", state="Québec, Canada", kind="Restaurant", status="Ouvert"):
    return (ref, name, city, state, kind, status, "Adresse confidentielle de fixture")


class PrepareCategoriesTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.manifest_path = self.root / "flexs-basic-snapshot.json"
        self.registry_path = self.root / "businesses.csv"
        self.output = self.root / "private"
        self.output.mkdir()
        self.registry_rows = [
            municipal("10", "Cafe de l'Etoile"),
            municipal("12", "Table double"),
            municipal("12", "Table double", status="Fermé"),
            municipal("13", "Ancien camion", kind="Camion-cuisine"),
            municipal("14", "Table fermée", status="Fermé"),
            municipal("15", "Table du quartier", city="Montreal"),
            municipal("16", "Table hors état", state="Ontario, Canada"),
            municipal("17", "Même surnom"),
            municipal("20", "Table vérifiée"),
            municipal("21", "Autre source"),
        ]
        self.rows = [
            snapshot_row(20, "20", "Table vérifiée"),
            snapshot_row(10, "10", "Café de l’Étoile"),
            snapshot_row(11, "11", "Table absente"),
            snapshot_row(12, "12", "Table double"),
            snapshot_row(13, "13", "Ancien camion"),
            snapshot_row(14, "14", "Table fermée"),
            snapshot_row(15, "15", "Table du quartier"),
            snapshot_row(16, "16", "Table hors état"),
            snapshot_row(17, "17", "Nom ne correspond pas", alias="Même surnom"),
            snapshot_row(18, "0018", "Table à référence ambiguë"),
            snapshot_row(21, "21", "Autre source", source="mtl_shops"),
        ] + [
            snapshot_row(30 + i, "20", "Table vérifiée", source=source)
            for i, source in enumerate(SOURCE_LICENCES) if source not in ("mtl_food", "mtl_shops")
        ]
        self.write_inputs()

    def write_inputs(self):
        files = {}
        for name, sources in SOURCE_FILES.items():
            rows = [row for row in self.rows if row[1] in sources]
            data = csv_bytes(SNAPSHOT_HEADER, rows)
            (self.root / name).write_bytes(data)
            files[name] = {"rows": len(rows), "sha256": prepare.sha(data)}
        manifest = {
            "province": "QC", "selectedColumns": list(SNAPSHOT_HEADER), "sourceLicences": SOURCE_LICENCES,
            "rows": len(self.rows), "duplicateIds": 0, "duplicateSourceReferences": 0,
            "sourceCounts": {source: sum(row[1] == source for row in self.rows) for source in SOURCE_LICENCES},
            "sourceVisibilityCounts": {"listed": len(self.rows), "claimed": 0}, "files": files,
        }
        self.manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        self.registry_path.write_bytes(csv_bytes(
            ("business_id", "name", "city", "state", "type", "statut", "address"), self.registry_rows,
        ))

    def args(self):
        return (
            self.manifest_path, prepare.sha(self.manifest_path.read_bytes()),
            self.registry_path, prepare.sha(self.registry_path.read_bytes()),
        )

    def test_exact_positive_join_and_privacy(self):
        data, receipt = prepare.build_batch(*self.args())
        self.assertEqual(data, csv_bytes(prepare.HEADER, [
            (identifier(10), "10", hashlib.sha256("Café de l’Étoile".encode()).hexdigest()),
            (identifier(20), "20", hashlib.sha256("Table vérifiée".encode()).hexdigest()),
        ]))
        self.assertEqual(receipt["candidate_counts"]["matched"], 2)
        self.assertEqual(receipt["candidate_counts"]["flexs_exact_scope"], 10)
        self.assertEqual(receipt["candidate_counts"]["excluded"], dict.fromkeys(prepare.REJECTIONS, 1))
        self.assertEqual(receipt["registry_totals"]["duplicate_references"], 1)
        self.assertEqual(receipt["official_source"]["licence"], "CC BY 4.0")
        self.assertEqual(receipt["batch_input"]["sha256"], prepare.sha(data))
        self.assertNotIn("Adresse confidentielle", json.dumps(receipt, ensure_ascii=False))

    def test_approved_hashes_detect_tampering(self):
        args = self.args()
        self.registry_path.write_bytes(self.registry_path.read_bytes() + b"\n")
        with self.assertRaisesRegex(VerificationError, "Registre municipal différent"):
            prepare.build_batch(*args)
        self.write_inputs()
        (self.root / prepare.SOURCE_FILE).write_bytes(b"changed")
        with self.assertRaisesRegex(VerificationError, "empreinte SHA-256 différente"):
            prepare.build_batch(*args)

    def test_registry_size_and_schema_are_bounded(self):
        with patch.object(prepare, "MAX_OFFICIAL_BYTES", 8):
            with self.assertRaisesRegex(VerificationError, "hors limite"):
                prepare.build_batch(*self.args())
        self.registry_path.write_bytes(csv_bytes(("business_id", "name"), [("10", "sensitif")]))
        with self.assertRaisesRegex(VerificationError, "En-tête"):
            prepare.build_batch(*self.args())

    def test_cli_writes_private_files_without_overwrite(self):
        a, a_sha, b, b_sha = self.args()
        args = [str(a), str(b), "--flexs-manifest-sha256", a_sha, "--official-csv-sha256", b_sha,
                "--output-dir", str(self.output)]
        with contextlib.redirect_stdout(io.StringIO()) as standard:
            self.assertEqual(prepare.main(args), 0)
        self.assertEqual(json.loads(standard.getvalue())["batch_input"]["rows"], 2)
        for filename in (prepare.CSV_NAME, prepare.RECEIPT_NAME):
            self.assertEqual((self.output / filename).stat().st_mode & 0o777, 0o600)
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(prepare.main(args), 2)
        self.assertEqual(len(list(self.output.iterdir())), 2)


if __name__ == "__main__":
    unittest.main()
