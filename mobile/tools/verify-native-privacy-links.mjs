import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const android = readFileSync("mobile/android/app/src/main/java/ca/qmaps/mobile/MainActivity.kt", "utf8");
const ios = readFileSync("mobile/ios/QMAPS/Account.swift", "utf8");
const workflow = readFileSync(".github/workflows/qmaps-native.yml", "utf8");

const privacyURL = "https://qmaps.ca/privacy";
const deletionURL = "https://qmaps.ca/compte/fermeture";
const parsedPrivacyURL = new URL(privacyURL);
assert.equal(parsedPrivacyURL.protocol, "https:");
assert.equal(parsedPrivacyURL.hostname, "qmaps.ca");
assert.equal(parsedPrivacyURL.pathname, "/privacy");
assert.equal(parsedPrivacyURL.search, "");
assert.equal(parsedPrivacyURL.hash, "");
assert.equal(parsedPrivacyURL.username, "");
assert.equal(parsedPrivacyURL.password, "");

const parsedDeletionURL = new URL(deletionURL);
assert.equal(parsedDeletionURL.protocol, "https:");
assert.equal(parsedDeletionURL.hostname, "qmaps.ca");
assert.equal(parsedDeletionURL.pathname, "/compte/fermeture");
assert.equal(parsedDeletionURL.search, "");
assert.equal(parsedDeletionURL.hash, "");
assert.equal(parsedDeletionURL.username, "");
assert.equal(parsedDeletionURL.password, "");

const androidStart = android.indexOf("private fun account()");
assert.notEqual(androidStart, -1, "Android account screen exists");
const androidEnd = android.indexOf("\n    private fun ", androidStart + 1);
const androidAccount = android.slice(androidStart, androidEnd === -1 ? android.length : androidEnd);
const androidPrivacy = 'action("Politique de confidentialité", availableWhileLoading=true) {\n            openExternalLink("https://qmaps.ca/privacy")\n        }';
const androidPrivacyIndex = androidAccount.indexOf(androidPrivacy);
const androidDeletionIndex = androidAccount.indexOf('action("Supprimer mon compte QMAPS"');
assert.notEqual(androidPrivacyIndex, -1, "Android account screen links directly to privacy policy");
assert.ok(androidPrivacyIndex < androidDeletionIndex, "Android privacy link appears before account deletion");
assert.ok(androidPrivacyIndex < androidAccount.indexOf("if(vault.read()!=null)"), "Android privacy link is available while signed out");
assert.ok(androidAccount.includes(deletionURL), "Android account deletion link is preserved");
assert.doesNotMatch(androidPrivacy, /Bearer|Authorization|session|token/i, "Android privacy URL carries no session data");

const iosSectionStart = ios.indexOf('Section("Confidentialité")');
assert.notEqual(iosSectionStart, -1, "iOS privacy section exists");
const iosSectionEnd = ios.indexOf("\n            }", iosSectionStart);
assert.notEqual(iosSectionEnd, -1, "iOS privacy section closes");
const iosSection = ios.slice(iosSectionStart, iosSectionEnd);
assert.ok(iosSection.includes('Link("Politique de confidentialité", destination: URL(string: "https://qmaps.ca/privacy")!)'),
  "iOS account screen links directly to privacy policy");
assert.ok(iosSection.includes('Link("Supprimer mon compte QMAPS", destination: URL(string: "https://qmaps.ca/compte/fermeture")!)'),
  "iOS account deletion link is preserved");
assert.doesNotMatch(iosSection, /Bearer|Authorization|session|token/i, "iOS privacy URL carries no session data");

const openExternalStart = android.indexOf("private fun openExternalLink(url: String)");
assert.notEqual(openExternalStart, -1, "Android external-link helper exists");
const openExternalEnd = android.indexOf("\n    }", openExternalStart);
const openExternal = android.slice(openExternalStart, openExternalEnd === -1 ? android.length : openExternalEnd);
assert.match(openExternal, /Intent\(Intent\.ACTION_VIEW, Uri\.parse\(url\)\)/);
assert.doesNotMatch(openExternal, /Authorization|Bearer/);

assert.match(workflow, /node mobile\/tools\/verify-native-privacy-links\.mjs/,
  "native workflow executes the privacy-link contract test");

console.log("QMAPS native privacy-link checks passed: exact HTTPS destination, no URL token, signed-out access, deletion link preserved.");
