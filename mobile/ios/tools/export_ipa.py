#!/usr/bin/env python3
"""Manual local IPA export on a GitHub-hosted macOS runner; never submits to Apple."""
import argparse
import base64
import os
import plistlib
import re
import secrets
import shlex
import shutil
import subprocess
import tempfile
from pathlib import Path

from ios_artifacts import BUNDLE, CheckError, check_archive_metadata, inspect_device_app, profile_preflight, project_version
from ios_artifacts import require, run, sha256, validate_sha, verify_source, write_receipt

MATERIAL = (
    "QMAPS_IOS_DISTRIBUTION_P12_B64", "QMAPS_IOS_DISTRIBUTION_P12_PASSWORD",
    "QMAPS_IOS_APP_STORE_PROFILE_B64", "QMAPS_IOS_TEAM_ID", "QMAPS_IOS_DISTRIBUTION_CERT_SHA256",
)


def export_inputs(source_sha, output, env):
    validate_sha(source_sha)
    require(env.get("GITHUB_EVENT_NAME") == "workflow_dispatch" and env.get("GITHUB_REF") == "refs/heads/main", "Export requires a manual dispatch from main")
    require(env.get("GITHUB_SHA") == source_sha and env.get("RUNNER_ENVIRONMENT") == "github-hosted", "Export requires the exact main SHA on a hosted runner")
    require(all(env.get(name) for name in MATERIAL), "QMAPS iOS export configuration missing; refusing to import or sign")
    require(re.fullmatch(r"[A-Z0-9]{10}", env["QMAPS_IOS_TEAM_ID"]), "Invalid expected Apple team")
    require(re.fullmatch(r"[0-9a-fA-F]{64}", env["QMAPS_IOS_DISTRIBUTION_CERT_SHA256"]), "Invalid expected certificate SHA256")
    runner_temp = Path(env.get("RUNNER_TEMP", "")).resolve()
    output = Path(output).resolve()
    require(env.get("RUNNER_TEMP") and output.is_relative_to(runner_temp) and output != runner_temp and not output.exists(), "Output must be a new directory inside RUNNER_TEMP")
    return output


def decode_material(value):
    try:
        return base64.b64decode("".join(value.split()), validate=True)
    except ValueError:
        raise CheckError("Invalid base64 signing material") from None


def verify_signed_app(app, version, profile_bytes, profile, certificate_sha256, temp):
    inspect_device_app(app, version)
    run("codesign", "--verify", "--deep", "--strict", app)
    require((app / "embedded.mobileprovision").read_bytes() == profile_bytes, "Embedded profile differs from the selected existing profile")
    with tempfile.TemporaryDirectory(prefix="certificate-", dir=temp) as cert_dir:
        prefix = Path(cert_dir) / "leaf-"
        run("codesign", "-d", "--extract-certificates", prefix, app)
        require(sha256(Path(str(prefix) + "0")) == certificate_sha256.lower(), "Signed app uses another certificate")
    entitlements = plistlib.loads(run("codesign", "-d", "--entitlements", ":-", app))
    require(entitlements.get("application-identifier") == profile["app_id"] and entitlements.get("com.apple.developer.team-identifier") == profile["team"] and entitlements.get("get-task-allow", False) is False, "Signed app entitlements differ from the distribution profile")


def verify_signed_archive(archive, version, profile_bytes, profile, certificate_sha256, temp):
    archive = Path(archive)
    require(archive.is_dir() and archive.suffix == ".xcarchive" and not archive.is_symlink(), "Expected an xcarchive directory")
    check_archive_metadata(plistlib.loads((archive / "Info.plist").read_bytes()), version)
    verify_signed_app(archive / "Products/Applications/QMAPS.app", version, profile_bytes, profile, certificate_sha256, temp)


def export(source_sha, output):
    output = export_inputs(source_sha, output, os.environ)
    # Remove secret material from the environment inherited by child processes.
    material = {key: os.environ.pop(key) for key in MATERIAL}
    verify_source(source_sha)
    version = project_version()
    help_result = subprocess.run(["xcodebuild", "-help"], capture_output=True, check=False)
    require(help_result.returncode == 0 and b"app-store-connect" in help_result.stdout + help_result.stderr, "Xcode does not advertise the required local export method")
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="qmaps-ios-signing-", dir=os.environ["RUNNER_TEMP"]) as directory:
        temp = Path(directory)
        p12, profile_file = temp / "owner.p12", temp / "owner.mobileprovision"
        p12.write_bytes(decode_material(material["QMAPS_IOS_DISTRIBUTION_P12_B64"]))
        profile_bytes = decode_material(material["QMAPS_IOS_APP_STORE_PROFILE_B64"])
        profile_file.write_bytes(profile_bytes)
        profile = profile_preflight(
            plistlib.loads(run("security", "cms", "-D", "-i", profile_file)),
            material["QMAPS_IOS_TEAM_ID"], material["QMAPS_IOS_DISTRIBUTION_CERT_SHA256"],
        )
        profiles_dir = Path.home() / "Library/Developer/Xcode/UserData/Provisioning Profiles"
        profiles_dir.mkdir(parents=True, exist_ok=True)
        installed_profile = profiles_dir / (profile["uuid"] + ".mobileprovision")
        require(not installed_profile.exists(), "Refusing to replace an existing runner profile")
        old_keychains = shlex.split(run("security", "list-keychains", "-d", "user").decode())
        keychain, password = temp / "signing.keychain-db", secrets.token_urlsafe(32)
        keychain_created, profile_created = False, False
        try:
            run("security", "create-keychain", "-p", password, keychain)
            keychain_created = True
            run("security", "set-keychain-settings", "-lut", "7200", keychain)
            run("security", "unlock-keychain", "-p", password, keychain)
            run("security", "import", p12, "-k", keychain, "-P", material["QMAPS_IOS_DISTRIBUTION_P12_PASSWORD"], "-T", "/usr/bin/codesign", "-T", "/usr/bin/security")
            run("security", "set-key-partition-list", "-S", "apple-tool:,apple:,codesign:", "-s", "-k", password, keychain)
            identities = run("security", "find-identity", "-v", "-p", "codesigning", keychain).decode()
            require(re.search(r"\)\s+" + profile["certificate_sha1"] + r'\s+"(?:Apple Distribution|iPhone Distribution):', identities), "Expected valid distribution identity/private key is unavailable")
            run("security", "list-keychains", "-d", "user", "-s", keychain, *old_keychains)
            with installed_profile.open("xb") as target:
                profile_created = True
                target.write(profile_bytes)
            archive = temp / "QMAPS.xcarchive"
            run("xcodebuild", "-project", "QMAPS.xcodeproj", "-scheme", "QMAPS", "-configuration", "Release",
                "-destination", "generic/platform=iOS", "-derivedDataPath", temp / "build", "-archivePath", archive,
                "CODE_SIGN_STYLE=Manual", "CODE_SIGNING_ALLOWED=YES", "CODE_SIGNING_REQUIRED=YES",
                "DEVELOPMENT_TEAM=" + material["QMAPS_IOS_TEAM_ID"], "CODE_SIGN_IDENTITY=" + profile["certificate_sha1"],
                "PROVISIONING_PROFILE_SPECIFIER=" + profile["uuid"], "OTHER_CODE_SIGN_FLAGS=--keychain " + shlex.quote(str(keychain)), "archive")
            verify_signed_archive(archive, version, profile_bytes, profile, material["QMAPS_IOS_DISTRIBUTION_CERT_SHA256"], temp)
            options = {
                "method": "app-store-connect", "destination": "export", "signingStyle": "manual",
                "teamID": material["QMAPS_IOS_TEAM_ID"], "signingCertificate": profile["certificate_sha1"],
                "provisioningProfiles": {BUNDLE: profile["uuid"]},
                "manageAppVersionAndBuildNumber": False, "uploadSymbols": False,
            }
            options_file = temp / "ExportOptions.plist"
            options_file.write_bytes(plistlib.dumps(options))
            run("xcodebuild", "-exportArchive", "-archivePath", archive, "-exportPath", temp / "export", "-exportOptionsPlist", options_file)
            packages = list((temp / "export").glob("*.ipa"))
            require(len(packages) == 1, "Expected exactly one exported IPA")
            run("ditto", "-x", "-k", packages[0], temp / "unpacked")
            verify_signed_app(temp / "unpacked/Payload/QMAPS.app", version, profile_bytes, profile, material["QMAPS_IOS_DISTRIBUTION_CERT_SHA256"], temp)
            output.mkdir()
            shutil.copyfile(packages[0], output / "QMAPS.ipa")
            write_receipt(output, {
                "kind": "owner-signed-ios-local-export", "source_sha": source_sha, "bundle_id": BUNDLE,
                "version": version[0], "build": version[1], "xcode": run("xcodebuild", "-version").decode().strip(),
                "ipa_sha256": sha256(output / "QMAPS.ipa"), "certificate_sha256": material["QMAPS_IOS_DISTRIBUTION_CERT_SHA256"].lower(),
                "signed": True, "physical_device_tested": False, "store_submission": False, "store_acceptance": False,
            })
        finally:
            # Never remove another profile; hosted runners also discard their VM at job end.
            try:
                if profile_created:
                    installed_profile.unlink(missing_ok=True)
            finally:
                if keychain_created:
                    restored = subprocess.run(["security", "list-keychains", "-d", "user", "-s", *old_keychains], capture_output=True, check=False)
                    deleted = subprocess.run(["security", "delete-keychain", str(keychain)], capture_output=True, check=False)
                    require(restored.returncode == 0 and deleted.returncode == 0, "Temporary signing keychain cleanup failed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-sha", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    try:
        export(args.source_sha, args.output)
    except (CheckError, OSError, ValueError, KeyError, TypeError) as error:
        # Apple output and exception payloads can contain profile or certificate details.
        parser.exit(1, (str(error) if isinstance(error, CheckError) else "Invalid or unreadable signing inputs") + "\n")


if __name__ == "__main__":
    main()
