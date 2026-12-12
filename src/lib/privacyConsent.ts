export type OptionalConsentCategory = "analytics" | "marketing";

export type PrivacyConsent = {
  version: 1;
  analytics: boolean;
  marketing: boolean;
  savedAt: string;
};

const CONSENT_KEY = "qmaps:privacy-consent:v1";
export const CONSENT_EVENT = "qmaps:privacy-consent-changed";
let volatileConsent: PrivacyConsent | null = null;

const valid = (value: unknown): value is PrivacyConsent => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return row.version === 1 &&
    typeof row.analytics === "boolean" &&
    typeof row.marketing === "boolean" &&
    typeof row.savedAt === "string";
};

export function readPrivacyConsent(): PrivacyConsent | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CONSENT_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (valid(parsed)) {
      volatileConsent = parsed;
      return parsed;
    }
    return volatileConsent;
  } catch {
    return volatileConsent;
  }
}

export function hasOptionalConsent(category: OptionalConsentCategory): boolean {
  return readPrivacyConsent()?.[category] === true;
}

export function savePrivacyConsent(
  choice: Pick<PrivacyConsent, "analytics" | "marketing">,
): PrivacyConsent {
  const value: PrivacyConsent = {
    version: 1,
    analytics: choice.analytics,
    marketing: choice.marketing,
    savedAt: new Date().toISOString(),
  };
  volatileConsent = value;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(CONSENT_KEY, JSON.stringify(value));
    } catch {
      // The choice still applies to the current interaction even when storage is unavailable.
    }
    window.dispatchEvent(new CustomEvent(CONSENT_EVENT, { detail: value }));
  }
  return value;
}

export function clearPrivacyConsent(): void {
  volatileConsent = null;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(CONSENT_KEY);
  } catch {
    // no-op
  }
  window.dispatchEvent(new CustomEvent(CONSENT_EVENT));
}

export const privacyConsentStorageKey = CONSENT_KEY;
