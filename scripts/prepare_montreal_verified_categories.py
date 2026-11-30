#!/usr/bin/env python3
"""Préparer hors ligne le lot de catégories montréalais. Aucun accès à QMAPS."""

import argparse
from collections import Counter
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sys
import unicodedata

if __package__:
    from .verify_flexs_parity import (
        SHA256, SNAPSHOT_HEADER, VerificationError, read_manifest, read_rows, verify_snapshot,
    )
else:
    from verify_flexs_parity import (
        SHA256, SNAPSHOT_HEADER, VerificationError, read_manifest, read_rows, verify_snapshot,
    )

REGISTRY_URL = (
    "https://donnees.montreal.ca/dataset/c1d65779-d3cb-44e8-af0a-b9f2c5f7766d"
    "/resource/28a4957d-732e-48f9-8adb-0624867d9bb0/download/businesses.csv"
)
DATASET_URL = "https://donnees.montreal.ca/dataset/etablissements-alimentaires"
LICENCE_URL = "https://creativecommons.org/licenses/by/4.0/"
REGISTRY_FIELDS = {"business_id", "name", "city", "state", "type", "statut"}
HEADER = ("id", "source_ref", "reviewed_name_sha256")
CSV_NAME = "montreal-verified-restaurant-categories.csv"
RECEIPT_NAME = "montreal-verified-restaurant-categories.receipt.json"
SOURCE_FILE = "flexs-basic-cc.csv"
POSITIVE_REFERENCE = re.compile(r"[1-9][0-9]{0,19}")
MAX_OFFICIAL_BYTES = 24 * 1024 * 1024
MAX_SNAPSHOT_FILE_BYTES = 64 * 1024 * 1024
MAX_MANIFEST_BYTES = 256 * 1024
MAX_OUTPUT_ROWS = 10_000
REJECTIONS = (
    "invalid_flexs_reference", "missing_official_reference", "duplicate_official_reference",
    "other_official_city", "other_official_state", "other_official_type", "other_official_status",
    "name_mismatch",
)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def bounded_read(path, limit, label):
    try:
        with path.open("rb") as source:
            data = source.read(limit + 1)
    except OSError:
        raise VerificationError(f"{label} illisible.") from None
    if not data or len(data) > limit:
        raise VerificationError(f"Taille de {label} hors limite.")
    return data


def approved_hash(value, label):
    if not isinstance(value, str) or not SHA256.fullmatch(value):
        raise VerificationError(f"Empreinte approuvée de {label} invalide.")
    return value


def folded_name(value):
    decomposed = unicodedata.normalize("NFKD", value.casefold().replace("œ", "oe").replace("æ", "ae"))
    return "".join(ch for ch in decomposed if ch.isalnum())


def index_registry(raw):
    """Mark any duplicate whole-register reference ambiguous, regardless of type/status."""
    index = {}
    totals = Counter(rows=0, invalid_reference_rows=0, exact_target_rows=0, duplicate_references=0)
    try:
        reader = csv.reader(io.StringIO(raw.decode("utf-8-sig"), newline=""), strict=True)
        header = next(reader, [])
        if not REGISTRY_FIELDS.issubset(header) or len(set(header)) != len(header):
            raise VerificationError("En-tête du registre municipal invalide.")
        fields = {key: header.index(key) for key in REGISTRY_FIELDS}
        for row in reader:
            if len(row) != len(header) or any("\0" in value for value in row):
                raise VerificationError("Ligne du registre municipal invalide.")
            totals["rows"] += 1
            ref, name, city, state, kind, status = (
                row[fields[k]] for k in ("business_id", "name", "city", "state", "type", "statut")
            )
            if (city, state, kind, status) == ("Montréal", "Québec, Canada", "Restaurant", "Ouvert"):
                totals["exact_target_rows"] += 1
            if not POSITIVE_REFERENCE.fullmatch(ref):
                totals["invalid_reference_rows"] += 1
                continue
            if ref in index:
                index[ref] = None
            else:
                index[ref] = (name, city, state, kind, status)
    except (UnicodeDecodeError, csv.Error):
        raise VerificationError("Registre municipal CSV UTF-8 illisible.") from None
    if not totals["rows"]:
        raise VerificationError("Le registre municipal est vide.")
    totals["unique_numeric_references"] = sum(row is not None for row in index.values())
    totals["duplicate_references"] = len(index) - totals["unique_numeric_references"]
    return index, dict(totals)


def build_batch(flexs_manifest, expected_flexs_sha, registry_csv, expected_registry_sha):
    flexs_manifest = Path(flexs_manifest)
    registry_csv = Path(registry_csv)
    expected_flexs_sha = approved_hash(expected_flexs_sha, "FLEXS")
    expected_registry_sha = approved_hash(expected_registry_sha, "du registre municipal")
    if sha(bounded_read(flexs_manifest, MAX_MANIFEST_BYTES, "manifeste FLEXS")) != expected_flexs_sha:
        raise VerificationError("Manifeste FLEXS différent de l’empreinte approuvée.")
    manifest, manifest_sha = read_manifest(flexs_manifest)
    if manifest_sha != expected_flexs_sha:
        raise VerificationError("Manifeste FLEXS modifié pendant la lecture.")
    for basename in manifest["files"]:
        try:
            size = (flexs_manifest.parent / basename).stat().st_size
        except OSError:
            raise VerificationError("Fichier du cliché FLEXS illisible.") from None
        if not 0 < size <= MAX_SNAPSHOT_FILE_BYTES:
            raise VerificationError("Taille d’un fichier du cliché FLEXS hors limite.")
    verified = verify_snapshot(flexs_manifest)
    if verified["manifest_sha256"] != expected_flexs_sha:
        raise VerificationError("Manifeste FLEXS modifié pendant la lecture.")
    official = bounded_read(registry_csv, MAX_OFFICIAL_BYTES, "registre municipal")
    if sha(official) != expected_registry_sha:
        raise VerificationError("Registre municipal différent de l’empreinte approuvée.")
    registry, registry_totals = index_registry(official)
    counts = Counter({key: 0 for key in REJECTIONS})
    rows = []
    scoped = 0
    open_sha = manifest["files"][SOURCE_FILE]["sha256"]
    for identifier, source, ref, name, _, city, _, province, trade, _, _ in read_rows(
        flexs_manifest.parent / SOURCE_FILE, SNAPSHOT_HEADER, "Fichier FLEXS ouvert", open_sha,
    ):
        # The FLEXS trade is only a candidate scope; it is never sufficient to classify a row.
        if (source, city, province, trade) != ("mtl_food", "Montréal", "QC", "Restaurant"):
            continue
        scoped += 1
        if not POSITIVE_REFERENCE.fullmatch(ref):
            counts["invalid_flexs_reference"] += 1
            continue
        if ref not in registry:
            counts["missing_official_reference"] += 1
            continue
        record = registry[ref]
        if record is None:
            counts["duplicate_official_reference"] += 1
            continue
        official_name, city, state, kind, status = record
        if city != "Montréal":
            counts["other_official_city"] += 1
        elif state != "Québec, Canada":
            counts["other_official_state"] += 1
        elif kind != "Restaurant":
            counts["other_official_type"] += 1
        elif status != "Ouvert":
            counts["other_official_status"] += 1
        else:
            candidate = folded_name(name)
            if not candidate or candidate != folded_name(official_name):
                counts["name_mismatch"] += 1
            else:
                rows.append((identifier, ref, sha(name.encode("utf-8"))))

    if not 1 <= len(rows) <= MAX_OUTPUT_ROWS:
        raise VerificationError("Nombre de correspondances hors limite.")
    output = io.StringIO(newline="")
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(HEADER)
    writer.writerows(sorted(rows))
    csv_bytes = output.getvalue().encode("utf-8")
    receipt = {
        "mode": "preparation_hors_ligne_non_publiee",
        "category": "restaurants",
        "official_source": {
            "title": "Établissements alimentaires",
            "publisher": "Ville de Montréal",
            "dataset_url": DATASET_URL,
            "csv_url": REGISTRY_URL,
            "licence": "CC BY 4.0",
            "licence_url": LICENCE_URL,
            "csv_sha256": expected_registry_sha,
            "csv_bytes": len(official),
            "change_notice": "Sélection de lignes et rapprochement avec les identifiants FLEXS par QMAPS.",
        },
        "flexs_snapshot": {
            "manifest_sha256": expected_flexs_sha,
            "open_csv_sha256": open_sha,
            "verified_snapshot_rows": verified["snapshot_rows"],
        },
        "eligibility": {
            "official_city": "Montréal", "official_state": "Québec, Canada",
            "official_type": "Restaurant", "official_status": "Ouvert",
            "official_status_note": "Statut administratif, sans confirmation des horaires ni de l’ouverture en temps réel.",
            "identity_rule": "Référence numérique exacte et unique dans tout le registre, puis comparaison du nom normalisé.",
            "name_digest_rule": "SHA-256 des octets UTF-8 du nom FLEXS littéral, sans normalisation.",
        },
        "registry_totals": registry_totals,
        "candidate_counts": {
            "flexs_exact_scope": scoped, "matched": len(rows), "excluded": dict(counts),
        },
        "batch_input": {"filename": CSV_NAME, "columns": list(HEADER), "rows": len(rows), "sha256": sha(csv_bytes)},
    }
    return csv_bytes, receipt


def write_batch(output_dir, data, receipt):
    created = []
    try:
        for filename, payload in ((CSV_NAME, data), (
            RECEIPT_NAME, (json.dumps(receipt, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8")
        )):
            target = output_dir / filename
            fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            created.append(target)
            with os.fdopen(fd, "wb") as out:
                out.write(payload)
    except OSError:
        for path in created:
            path.unlink(missing_ok=True)
        raise VerificationError("Impossible d’écrire les deux fichiers privés sans écraser un fichier existant.") from None


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("flexs_manifest", type=Path)
    parser.add_argument("official_csv", type=Path)
    parser.add_argument("--flexs-manifest-sha256", required=True)
    parser.add_argument("--official-csv-sha256", required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        data, receipt = build_batch(
            args.flexs_manifest, args.flexs_manifest_sha256, args.official_csv, args.official_csv_sha256,
        )
        write_batch(args.output_dir, data, receipt)
    except VerificationError as error:
        print(json.dumps({"passed": False, "error": str(error)}, ensure_ascii=False))
        return 2
    print(json.dumps(
        {"passed": True, "mode": receipt["mode"], "batch_input": receipt["batch_input"],
         "candidate_counts": receipt["candidate_counts"]}, ensure_ascii=False, sort_keys=True,
    ))
    return 0


if __name__ == "__main__":
    sys.exit(main())
