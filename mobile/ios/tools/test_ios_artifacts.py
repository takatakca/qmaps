"""No Apple credentials: synthetic metadata and fail-closed CLI checks only."""
import copy
import datetime as dt
import hashlib
import plistlib
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from export_ipa import MATERIAL, decode_material, export_inputs, verify_signed_archive
from ios_artifacts import BUNDLE, CheckError, check_app_metadata, check_archive_metadata
from ios_artifacts import profile_preflight, unsigned_archive, validate_sha

SHA = "8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396"
TEAM = "TESTTEAM01"
# Deliberately not a certificate. Only metadata matching is tested here.
CERT = b"synthetic metadata fixture; not an Apple certificate"
FINGERPRINT = hashlib.sha256(CERT).hexdigest()
NOW = dt.datetime(2026, 12, 7, tzinfo=dt.timezone.utc)


def profile_fixture():
    return {
        "UUID": "68DE02C1-73AE-401B-BCAB-4616E8230C71",
        "TeamIdentifier": [TEAM],
        "ApplicationIdentifierPrefix": ["LEGACYPREF"],
        "Platform": ["iOS"],
        "ExpirationDate": dt.datetime(2027, 1, 1),
        "DeveloperCertificates": [CERT],
        "Entitlements": {
            "application-identifier": "LEGACYPREF." + BUNDLE,
            "com.apple.developer.team-identifier": TEAM,
            "get-task-allow": False,
        },
    }


class ProfilePreflightTests(unittest.TestCase):
    def test_explicit_bundle_with_legacy_prefix(self):
        result = profile_preflight(profile_fixture(), TEAM, FINGERPRINT, NOW)
        self.assertEqual(result["app_id"], "LEGACYPREF.ca.qmaps.mobile")
        self.assertEqual(result["certificate_sha1"], hashlib.sha1(CERT).hexdigest().upper())

    def test_rejects_other_team_bundle_debug_devices_enterprise_and_expiration(self):
        changes = [
            ("TeamIdentifier", ["OTHERTEAM1"]),
            ("ProvisionedDevices", []),
            ("ProvisionsAllDevices", True),
            ("ExpirationDate", dt.datetime(2026, 12, 6)),
            ("ExpirationDate", None),
            ("Platform", ["macOS"]),
            ("UUID", "../../profile"),
            ("DeveloperCertificates", [b"another certificate"]),
            ("DeveloperCertificates", [CERT, CERT]),
            ("ApplicationIdentifierPrefix", ["*"]),
        ]
        for key, value in changes:
            with self.subTest(key=key, value=value):
                profile = profile_fixture()
                profile[key] = value
                with self.assertRaises(CheckError):
                    profile_preflight(profile, TEAM, FINGERPRINT, NOW)
        for key, value in [
            ("application-identifier", "LEGACYPREF.*"),
            ("application-identifier", "LEGACYPREF.ca.another.mobile"),
            ("get-task-allow", True),
            ("get-task-allow", None),
            ("com.apple.developer.team-identifier", "OTHERTEAM1"),
        ]:
            with self.subTest(entitlement=key, value=value):
                profile = profile_fixture()
                profile["Entitlements"][key] = value
                with self.assertRaises(CheckError):
                    profile_preflight(profile, TEAM, FINGERPRINT, NOW)

    def test_rejects_missing_and_malformed_identity(self):
        for team, fingerprint in [("", FINGERPRINT), ("TEST TEAM", FINGERPRINT), (TEAM, "not-a-hash")]:
            with self.subTest(team=team, fingerprint=fingerprint), self.assertRaises(CheckError):
                profile_preflight(profile_fixture(), team, fingerprint, NOW)
        for invalid in [None, [], {"Entitlements": []}]:
            with self.subTest(profile=invalid), self.assertRaises(CheckError):
                profile_preflight(invalid, TEAM, FINGERPRINT, NOW)


class ArtifactMetadataTests(unittest.TestCase):
    archive_properties = {
        "ApplicationPath": "Applications/QMAPS.app", "Architectures": ["arm64"],
        "CFBundleIdentifier": BUNDLE, "CFBundleShortVersionString": "1.0.0", "CFBundleVersion": "4",
    }

    def test_archive_requires_complete_release_metadata(self):
        version = ("1.0.0", "4")
        check_archive_metadata({"ApplicationProperties": {**self.archive_properties, "Team": ""}}, version)
        for invalid in [[], {}, {"ApplicationProperties": []}]:
            with self.subTest(invalid=invalid), self.assertRaises(CheckError):
                check_archive_metadata(invalid, version)
        for key in self.archive_properties:
            incomplete = self.archive_properties.copy()
            del incomplete[key]
            with self.subTest(missing=key), self.assertRaises(CheckError):
                check_archive_metadata({"ApplicationProperties": incomplete}, version)

    def test_rejects_inconsistent_archive_before_inspecting_device_app(self):
        with tempfile.TemporaryDirectory() as directory, patch("ios_artifacts.verify_source"), \
                patch("ios_artifacts.project_version", return_value=("1.0.0", "4")), \
                patch("ios_artifacts.inspect_device_app") as inspect:
            archive = Path(directory) / "QMAPS.xcarchive"
            archive.mkdir()
            output = Path(directory) / "output"
            inspect.side_effect = AssertionError("Mismatched archive reached the device check")
            for key, value in [
                ("ApplicationPath", "Applications/Other.app"), ("Architectures", ["x86_64"]),
                ("CFBundleIdentifier", "ca.other.mobile"), ("CFBundleShortVersionString", "0.9.0"),
                ("CFBundleVersion", "3"), ("CFBundleVersion", 4),
            ]:
                with self.subTest(key=key, value=value):
                    altered = {**self.archive_properties, key: value}
                    (archive / "Info.plist").write_bytes(plistlib.dumps({"ApplicationProperties": altered}))
                    with self.assertRaises(CheckError):
                        unsigned_archive(archive, SHA, output)
                    self.assertFalse(output.exists())

    def test_signed_archive_validates_metadata_before_signed_app(self):
        version = ("1.0.0", "4")
        with tempfile.TemporaryDirectory() as directory, patch("export_ipa.verify_signed_app") as inspect:
            temp = Path(directory)
            archive = temp / "QMAPS.xcarchive"
            archive.mkdir()
            args = (version, b"synthetic profile", {}, FINGERPRINT, temp)
            metadata = archive / "Info.plist"
            metadata.write_bytes(plistlib.dumps({"ApplicationProperties": self.archive_properties}))
            verify_signed_archive(archive, *args)
            inspect.assert_called_once_with(archive / "Products/Applications/QMAPS.app", *args)
            inspect.reset_mock()
            for key, value in [
                ("ApplicationPath", "Applications/Other.app"), ("Architectures", ["x86_64"]),
                ("CFBundleIdentifier", "ca.other.mobile"), ("CFBundleShortVersionString", "0.9.0"),
                ("CFBundleVersion", "3"), ("CFBundleVersion", 4),
            ]:
                with self.subTest(key=key, value=value):
                    metadata.write_bytes(plistlib.dumps({"ApplicationProperties": {**self.archive_properties, key: value}}))
                    with self.assertRaises(CheckError):
                        verify_signed_archive(archive, *args)
                    inspect.assert_not_called()
            metadata.write_bytes(plistlib.dumps({"ApplicationProperties": []}))
            with self.assertRaises(CheckError):
                verify_signed_archive(archive, *args)
            inspect.assert_not_called()

    def test_rejects_simulator_other_bundle_and_stale_build(self):
        info = {
            "CFBundleIdentifier": BUNDLE, "CFBundleExecutable": "QMAPS", "CFBundlePackageType": "APPL",
            "CFBundleShortVersionString": "1.0.0", "CFBundleVersion": "4",
            "CFBundleSupportedPlatforms": ["iPhoneOS"], "DTPlatformName": "iphoneos",
        }
        check_app_metadata(info, ("1.0.0", "4"))
        for key, value in [
            ("CFBundleIdentifier", "ca.other.mobile"),
            ("CFBundleExecutable", "../QMAPS"),
            ("CFBundlePackageType", "BNDL"),
            ("CFBundleShortVersionString", "0.9.0"),
            ("CFBundleVersion", "3"),
            ("CFBundleSupportedPlatforms", ["iPhoneSimulator"]),
            ("DTPlatformName", "iphonesimulator"),
        ]:
            with self.subTest(key=key):
                altered = copy.deepcopy(info)
                altered[key] = value
                with self.assertRaises(CheckError):
                    check_app_metadata(altered, ("1.0.0", "4"))

    def test_commit_and_base64_inputs_are_literal(self):
        self.assertEqual(validate_sha(SHA), SHA)
        for invalid in ["main", SHA[:7], SHA.upper(), SHA + "\n", "--help", "a" * 41]:
            with self.subTest(value=invalid), self.assertRaises(CheckError):
                validate_sha(invalid)
        self.assertEqual(decode_material(" dGVzdA==\n"), b"test")
        with self.assertRaises(CheckError):
            decode_material("not*base64")


class ManualExportGateTests(unittest.TestCase):
    def env(self, directory):
        return {
            "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_REF": "refs/heads/main",
            "GITHUB_SHA": SHA, "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_TEMP": directory,
            **{key: "fixture-not-a-secret" for key in MATERIAL},
            "QMAPS_IOS_TEAM_ID": TEAM, "QMAPS_IOS_DISTRIBUTION_CERT_SHA256": FINGERPRINT,
        }

    def test_only_manual_exact_main_on_hosted_runner(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "export"
            env = self.env(directory)
            self.assertEqual(export_inputs(SHA, output, env), output.resolve())
            for key, value in [
                ("GITHUB_EVENT_NAME", "pull_request"), ("GITHUB_EVENT_NAME", "push"),
                ("GITHUB_REF", "refs/heads/unreviewed"), ("GITHUB_SHA", "0" * 40),
                ("RUNNER_ENVIRONMENT", "self-hosted"), ("RUNNER_TEMP", ""),
                ("QMAPS_IOS_TEAM_ID", "invalid"), ("QMAPS_IOS_DISTRIBUTION_CERT_SHA256", "invalid"),
            ]:
                with self.subTest(key=key, value=value), self.assertRaises(CheckError):
                    export_inputs(SHA, output, {**env, key: value})
            for invalid_output in [directory, Path(directory).parent / "outside"]:
                with self.subTest(output=str(invalid_output)), self.assertRaises(CheckError):
                    export_inputs(SHA, invalid_output, env)

    def test_missing_material_stops_cli_before_any_apple_command(self):
        script = Path(__file__).with_name("export_ipa.py")
        with tempfile.TemporaryDirectory() as directory:
            for missing in MATERIAL:
                env = self.env(directory)
                env.pop(missing)
                # No tool on PATH: reaching git/security/Xcode would fail differently.
                env["PATH"] = ""
                result = subprocess.run(
                    [sys.executable, str(script), "--source-sha", SHA, "--output", str(Path(directory) / "export")],
                    env=env, capture_output=True, text=True, check=False,
                )
                with self.subTest(missing=missing):
                    self.assertEqual(result.returncode, 1)
                    self.assertIn("configuration missing; refusing to import or sign", result.stderr)
                    self.assertNotIn("fixture-not-a-secret", result.stdout + result.stderr)
                    self.assertNotIn("Traceback", result.stderr)
                    self.assertFalse((Path(directory) / "export").exists())


if __name__ == "__main__":
    unittest.main()
