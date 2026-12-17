#!/usr/bin/env python3
"""Inspect QMAPS iOS artifacts using Apple tools; profile checks are preflight only."""
import argparse
import datetime as dt
import hashlib
import json
import plistlib
import re
import subprocess
import uuid
from pathlib import Path

BUNDLE = "ca.qmaps.mobile"
PROJECT = Path(__file__).resolve().parents[1] / "QMAPS.xcodeproj/project.pbxproj"


class CheckError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise CheckError(message)


def run(*args):
    result = subprocess.run([str(arg) for arg in args], capture_output=True, check=False)
    require(result.returncode == 0, f"Apple/build tool failed: {Path(str(args[0])).name}")
    return result.stdout


def sha256(path):
    with Path(path).open("rb") as source:
        digest = hashlib.sha256()
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
        return digest.hexdigest()


def validate_sha(value):
    require(re.fullmatch(r"[0-9a-f]{40}", value or "") is not None, "Expected a full lowercase commit SHA")
    return value


def verify_source(value):
    validate_sha(value)
    require(run("git", "rev-parse", "HEAD").decode().strip() == value, "Checkout differs from the selected SHA")


def project_version():
    project = json.loads(run("plutil", "-convert", "json", "-o", "-", PROJECT))
    objects = project["objects"]
    targets = [obj for obj in objects.values() if obj.get("isa") == "PBXNativeTarget" and obj.get("name") == "QMAPS"]
    require(len(targets) == 1, "Expected one QMAPS application target")
    configs = objects[targets[0]["buildConfigurationList"]]["buildConfigurations"]
    releases = [objects[key]["buildSettings"] for key in configs if objects[key]["name"] == "Release"]
    require(len(releases) == 1, "Expected one Release configuration")
    settings = releases[0]
    require(settings["PRODUCT_BUNDLE_IDENTIFIER"] == BUNDLE, "Unexpected project bundle identifier")
    version, build = str(settings["MARKETING_VERSION"]), str(settings["CURRENT_PROJECT_VERSION"])
    require(re.fullmatch(r"\d+\.\d+(?:\.\d+)?", version) and re.fullmatch(r"\d+", build), "Invalid project version")
    return version, build


def release_metadata(version):
    return {
        "CFBundleIdentifier": BUNDLE,
        "CFBundleShortVersionString": version[0],
        "CFBundleVersion": version[1],
    }


def check_archive_metadata(info, version):
    properties = info.get("ApplicationProperties") if isinstance(info, dict) else None
    expected = {
        **release_metadata(version),
        "ApplicationPath": "Applications/QMAPS.app",
        "Architectures": ["arm64"],
    }
    require(isinstance(properties, dict) and all(properties.get(k) == v for k, v in expected.items()),
            "Archive metadata differs from the device Release target")


def check_app_metadata(info, version):
    expected = {
        **release_metadata(version),
        "CFBundleExecutable": "QMAPS",
        "CFBundlePackageType": "APPL",
        "CFBundleSupportedPlatforms": ["iPhoneOS"],
        "DTPlatformName": "iphoneos",
    }
    require(isinstance(info, dict) and all(info.get(key) == value for key, value in expected.items()),
            "Application metadata differs from the device Release target")


def inspect_device_app(app, version):
    app = Path(app)
    require(app.is_dir() and not app.is_symlink(), "Expected a device application directory")
    check_app_metadata(plistlib.loads((app / "Info.plist").read_bytes()), version)
    binary = app / "QMAPS"
    require(binary.is_file() and not binary.is_symlink(), "Expected the QMAPS executable")
    require(run("xcrun", "lipo", "-archs", binary).decode().strip() == "arm64", "Expected a device arm64 binary")
    platforms = re.findall(r"^\s*platform\s+(\S+)\s*$", run("xcrun", "vtool", "-show-build", binary).decode(), re.M)
    require(platforms == ["IOS"], "Mach-O platform must be iOS device")


def profile_preflight(profile, team, certificate_sha256, now=None):
    """Conservative metadata checks, NOT authentication of Apple's CMS/DER profile."""
    require(re.fullmatch(r"[A-Z0-9]{10}", team or ""), "Invalid expected Apple team")
    require(re.fullmatch(r"[0-9a-fA-F]{64}", certificate_sha256 or ""), "Invalid expected certificate SHA256")
    require(isinstance(profile, dict), "Invalid provisioning profile metadata")
    entitlements = profile.get("Entitlements", {})
    require(isinstance(entitlements, dict), "Invalid profile entitlements")
    require(profile.get("TeamIdentifier") == [team], "Profile belongs to another team")
    require(entitlements.get("com.apple.developer.team-identifier") == team, "Profile entitlement team differs")
    prefixes = profile.get("ApplicationIdentifierPrefix", [])
    require(isinstance(prefixes, list) and prefixes and all(isinstance(p, str) and re.fullmatch(r"[A-Z0-9]+", p) for p in prefixes), "Invalid App ID prefix")
    app_id = entitlements.get("application-identifier")
    require(app_id in [prefix + "." + BUNDLE for prefix in prefixes], "Profile must explicitly name the QMAPS bundle")
    require(entitlements.get("get-task-allow") is False, "Development profiles are not accepted")
    require("ProvisionedDevices" not in profile and profile.get("ProvisionsAllDevices", False) is False, "Device/ad hoc/enterprise profiles are not accepted")
    require("iOS" in profile.get("Platform", []), "Expected an iOS profile")
    expires = profile.get("ExpirationDate")
    require(isinstance(expires, dt.datetime), "Profile expiration is missing")
    expires = expires.replace(tzinfo=dt.timezone.utc) if expires.tzinfo is None else expires
    require(expires > (now or dt.datetime.now(dt.timezone.utc)), "Provisioning profile has expired")
    profile_id = profile.get("UUID", "")
    try:
        require(str(uuid.UUID(profile_id)) == profile_id.lower(), "Invalid profile UUID")
    except (ValueError, AttributeError, TypeError):
        raise CheckError("Invalid profile UUID") from None
    certificates = profile.get("DeveloperCertificates", [])
    matches = [cert for cert in certificates if isinstance(cert, bytes) and hashlib.sha256(cert).hexdigest() == certificate_sha256.lower()]
    require(len(matches) == 1, "Expected certificate is not uniquely allowed by the profile")
    return {"uuid": profile_id, "team": team, "certificate_sha1": hashlib.sha1(matches[0]).hexdigest().upper(), "app_id": app_id}


def write_receipt(output, data):
    (output / "receipt.json").write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def unsigned_archive(archive, source_sha, output):
    verify_source(source_sha)
    archive, output = Path(archive), Path(output)
    require(archive.is_dir() and archive.suffix == ".xcarchive" and not archive.is_symlink(), "Expected an xcarchive directory")
    archive_info = plistlib.loads((archive / "Info.plist").read_bytes())
    version = project_version()
    check_archive_metadata(archive_info, version)
    app = archive / "Products/Applications/QMAPS.app"
    inspect_device_app(app, version)
    require(not (app / "embedded.mobileprovision").exists() and not (app / "_CodeSignature").exists(), "Unsigned archive contains signing material")
    signature = subprocess.run(["codesign", "-d", str(app)], capture_output=True, check=False)
    require(signature.returncode != 0 and b"code object is not signed at all" in signature.stderr, "Apple codesign did not confirm an unsigned application")
    require(not output.exists(), "Output directory already exists")
    output.mkdir(parents=True)
    package = output / "QMAPS-iOS-unsigned.xcarchive.zip"
    run("ditto", "-c", "-k", "--keepParent", archive, package)
    write_receipt(output, {
        "kind": "unsigned-ios-archive", "source_sha": source_sha, "bundle_id": BUNDLE,
        "version": version[0], "build": version[1], "xcode": run("xcodebuild", "-version").decode().strip(),
        "archive_sha256": sha256(package), "signed": False, "distributable": False,
        "physical_device_tested": False, "store_submission": False,
    })


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True)
    parser.add_argument("--source-sha", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    try:
        unsigned_archive(args.archive, args.source_sha, args.output)
    except (CheckError, OSError, ValueError, KeyError, TypeError) as error:
        message = str(error) if isinstance(error, CheckError) else "Invalid or unreadable iOS artifact"
        parser.exit(1, message + "\n")


if __name__ == "__main__":
    main()
