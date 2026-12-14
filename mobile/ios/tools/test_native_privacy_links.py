"""Source-level contract for native account legal links; no network or credentials."""
import re
import unittest
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[3]
ANDROID = ROOT / "mobile/android/app/src/main/java/ca/qmaps/mobile/MainActivity.kt"
IOS = ROOT / "mobile/ios/QMAPS/Account.swift"
LINKS = {
    "Politique de confidentialité": "https://qmaps.ca/privacy",
    "Supprimer mon compte QMAPS": "https://qmaps.ca/compte/fermeture",
}


def android_links(source):
    account = source.split("private fun account() {", 1)[1].split(
        "private fun merchant() {", 1
    )[0]
    return re.findall(
        r'content\.addView\(action\("([^"]+)", availableWhileLoading=true\) \{\s*'
        r'val url = "([^"]+)"\s*try \{\s*'
        r'startActivity\(Intent\(Intent\.ACTION_VIEW, Uri\.parse\(url\)\)\)\s*\}',
        account,
    )


def ios_links(source):
    section = source.split('Section("Confidentialité") {', 1)[1].split("}", 1)[0]
    return re.findall(
        r'Link\("([^"]+)", destination: URL\(string: "([^"]+)"\)!\)', section
    )


class NativePrivacyLinksTests(unittest.TestCase):
    def assert_legal_links(self, pairs):
        self.assertEqual(len(pairs), len(LINKS), "missing or duplicate legal link")
        self.assertEqual(dict(pairs), LINKS)
        for _, value in pairs:
            url = urlsplit(value)
            self.assertEqual(url.scheme, "https")
            self.assertEqual(url.netloc, "qmaps.ca")
            self.assertFalse(url.query or url.fragment or url.username or url.password)

    def test_android_account_opens_only_fixed_legal_urls(self):
        self.assert_legal_links(android_links(ANDROID.read_text(encoding="utf-8")))

    def test_ios_account_exposes_both_fixed_legal_urls(self):
        self.assert_legal_links(ios_links(IOS.read_text(encoding="utf-8")))

    def test_rejects_missing_policy_and_query_credentials(self):
        with self.assertRaises(AssertionError):
            self.assert_legal_links([("Supprimer mon compte QMAPS", LINKS["Supprimer mon compte QMAPS"])])
        for bad in ("https://qmaps.ca/privacy?session=fixture",
                    "https://example.invalid/privacy",
                    "http://qmaps.ca/privacy",
                    "https://qmaps.ca/privacy#fixture"):
            with self.subTest(bad=bad), self.assertRaises(AssertionError):
                self.assert_legal_links([
                    ("Politique de confidentialité", bad),
                    ("Supprimer mon compte QMAPS", LINKS["Supprimer mon compte QMAPS"]),
                ])


if __name__ == "__main__":
    unittest.main()
