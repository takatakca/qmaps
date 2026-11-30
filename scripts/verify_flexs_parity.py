#!/usr/bin/env python3
"""Vérifier le cliché public FLEXS et, facultativement, la parité d'identité QMAPS hors ligne."""

import argparse
from collections import Counter
import csv
import hashlib
import io
import json
from pathlib import Path
import re
import sys


IDENTITY_HEADER = ("id", "source", "source_ref")
SNAPSHOT_HEADER = IDENTITY_HEADER + (
    "name", "other_name", "city", "region", "province", "trade", "category_slug", "status",
)
SOURCE_LICENCES = {
    "mtl_food": "CC BY 4.0", "mtl_shops": "CC BY 4.0", "opc": "CC BY 4.0",
    "osm": "ODbL 1.0", "rbq": "CC BY 4.0", "shb": "CC0 1.0", "sit": "CC BY 4.0",
}
SOURCE_FILES = {
    "flexs-basic-cc.csv": set(SOURCE_LICENCES) - {"osm"},
    "flexs-basic-osm-odbl.csv": {"osm"},
}
VISIBILITY = {"listed", "claimed"}
UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
SHA256 = re.compile(r"[0-9a-f]{64}")


class VerificationError(ValueError):
    """A redacted failure that can be reported without showing any CSV record."""


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise VerificationError("Clé répétée dans le manifeste JSON.")
        result[key] = value
    return result


def read_manifest(path):
    try:
        raw = path.read_bytes()
        manifest = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object)
    except VerificationError:
        raise
    except (OSError, ValueError, RecursionError):
        raise VerificationError("Impossible de lire le manifeste JSON UTF-8.") from None
    if not isinstance(manifest, dict) or manifest.get("province") != "QC":
        raise VerificationError("Le manifeste doit décrire le catalogue QC.")
    if manifest.get("selectedColumns") != list(SNAPSHOT_HEADER):
        raise VerificationError("Projection du manifeste invalide.")
    if manifest.get("sourceLicences") != SOURCE_LICENCES:
        raise VerificationError("Sources ou licences du manifeste invalides.")
    if any(type(manifest.get(key)) is not int or manifest[key] != 0
           for key in ("duplicateIds", "duplicateSourceReferences")):
        raise VerificationError("Le manifeste ne confirme pas des identités uniques.")
    total = manifest.get("rows")
    if type(total) is not int or total <= 0:
        raise VerificationError("Total du manifeste invalide.")
    for key, keys, minimum in (("sourceCounts", SOURCE_LICENCES, 1), ("sourceVisibilityCounts", VISIBILITY, 0)):
        counts = manifest.get(key)
        if (not isinstance(counts, dict) or counts.keys() != set(keys)
                or any(type(count) is not int or count < minimum for count in counts.values())
                or sum(counts.values()) != total):
            raise VerificationError("Comptes par source ou état public du manifeste invalides.")
    files = manifest.get("files")
    if not isinstance(files, dict) or files.keys() != SOURCE_FILES.keys():
        raise VerificationError("Les deux fichiers attendus doivent être nommés dans le manifeste.")
    for basename, allowed_sources in SOURCE_FILES.items():
        metadata = files[basename]
        expected_count = sum(manifest["sourceCounts"][source] for source in allowed_sources)
        if (not isinstance(metadata, dict) or type(metadata.get("rows")) is not int
                or metadata["rows"] != expected_count or not isinstance(metadata.get("sha256"), str)
                or not SHA256.fullmatch(metadata["sha256"])):
            raise VerificationError("Compte ou empreinte de fichier invalide dans le manifeste.")
    return manifest, hashlib.sha256(raw).hexdigest()


def read_rows(path, header, label, expected_hash=None):
    try:
        raw = path.read_bytes()
        if expected_hash is not None and hashlib.sha256(raw).hexdigest() != expected_hash:
            raise VerificationError(f"{label} — empreinte SHA-256 différente du manifeste.")
        # Hash and parse the same bytes, even if the input file changes later.
        records = csv.reader(io.StringIO(raw.decode("utf-8"), newline=""), strict=True)
        if tuple(next(records, ())) != header:
            raise VerificationError(f"{label} — en-tête CSV invalide.")
        for row in records:
            if len(row) != len(header) or any("\0" in value for value in row):
                raise VerificationError(f"{label} — format d’une ligne CSV invalide.")
            yield row
    except (OSError, UnicodeError, csv.Error):
        raise VerificationError(f"{label} — fichier CSV UTF-8 illisible.") from None


class Identities:
    def __init__(self):
        self.by_id = {}
        self.references = set()

    def add(self, identifier, source, reference, allowed_sources, label):
        if (not UUID.fullmatch(identifier) or source not in allowed_sources
                or not 1 <= len(reference) <= 240 or reference != reference.strip()
                or any(ord(char) < 32 or ord(char) == 127 for char in reference)):
            raise VerificationError(f"{label} — identifiant, source ou référence invalide.")
        key = (source, reference)
        if identifier in self.by_id or key in self.references:
            raise VerificationError(f"{label} — identifiant ou couple source/référence répété.")
        self.by_id[identifier] = key
        self.references.add(key)


def verify_snapshot(manifest_path, published_path=None):
    manifest_path = Path(manifest_path)
    manifest, manifest_hash = read_manifest(manifest_path)
    expected = Identities()
    source_counts, state_counts = Counter(), Counter()
    for basename, allowed_sources in SOURCE_FILES.items():
        metadata = manifest["files"][basename]
        file_count = 0
        for row in read_rows(manifest_path.parent / basename, SNAPSHOT_HEADER, basename, metadata["sha256"]):
            identifier, source, reference, name, _, city, _, province, trade, _, status = row
            if province != "QC" or status not in VISIBILITY or not all(value.strip() for value in (name, city, trade)):
                raise VerificationError(f"{basename} — province, état public ou champ essentiel invalide.")
            expected.add(identifier, source, reference, allowed_sources, basename)
            source_counts[source] += 1
            state_counts[status] += 1
            file_count += 1
        if file_count != metadata["rows"]:
            raise VerificationError(f"{basename} — compte différent du manifeste.")

    if (len(expected.by_id) != manifest["rows"] or source_counts != Counter(manifest["sourceCounts"])
            or state_counts != Counter(manifest["sourceVisibilityCounts"])):
        raise VerificationError("Les comptes par source ou état public diffèrent du manifeste.")
    licence_counts = Counter()
    for source, count in source_counts.items():
        licence_counts[SOURCE_LICENCES[source]] += count
    result = {
        "passed": True, "scope": "source_snapshot_only", "manifest_sha256": manifest_hash,
        "snapshot_rows": manifest["rows"], "source_counts": dict(source_counts),
        "licence_counts": dict(licence_counts), "visibility_counts": manifest["sourceVisibilityCounts"],
    }
    if published_path is not None:
        published = Identities()
        label = "Export QMAPS"
        for identifier, source, reference in read_rows(Path(published_path), IDENTITY_HEADER, label):
            published.add(identifier, source, reference, SOURCE_LICENCES, label)
        matched = sum(published.by_id.get(identifier) == key for identifier, key in expected.by_id.items())
        missing = len(expected.by_id) - matched
        unexpected = len(published.by_id) - matched
        result.update(passed=missing == unexpected == 0, scope="published_identity_comparison", published={
            "rows": len(published.by_id), "matched": matched, "missing": missing, "unexpected": unexpected,
        })
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="Manifeste JSON près de ses deux CSV FLEXS")
    parser.add_argument("--published", type=Path, help="CSV QMAPS invité de la cohorte FLEXS, id,source,source_ref")
    args = parser.parse_args(argv)
    try:
        result = verify_snapshot(args.manifest, args.published)
    except VerificationError as error:
        print(json.dumps({"passed": False, "error": str(error)}, ensure_ascii=False))
        return 2
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
