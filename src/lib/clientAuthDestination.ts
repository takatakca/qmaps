const collectionIntent = "collection:";
const claimIntent = "business-claim:";

export function classicCollectionKey(value: string) {
  if (value === "saved") return value;
  return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value) ? value.toLowerCase() : null;
}

export function classicCollectionSignIn(value: string) {
  const key = classicCollectionKey(value);
  return key ? `/auth?${new URLSearchParams({ next: collectionIntent + key })}` : "/auth";
}

function classicClaimId(value: string) {
  return value.length === 36 && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
    ? value.toLowerCase() : null;
}

export function classicClaimSignIn(value: string) {
  const id = classicClaimId(value);
  return id ? `/auth?${new URLSearchParams({ next: claimIntent + id })}` : "/auth";
}

export function wantsClassicClaimResume(params: URLSearchParams) {
  return params.getAll("revendiquer").length === 1 && params.get("revendiquer") === "1";
}

export function classicClaimResumeDestination(intent: string | null) {
  const id = intent?.startsWith(claimIntent) ? classicClaimId(intent.slice(claimIntent.length)) : null;
  return id ? `/business/${id}?revendiquer=1` : null;
}

/** Keep login redirects on named, same-origin application routes. */
export function clientAuthDestination(intent: string | null) {
  const claimDestination = classicClaimResumeDestination(intent);
  if (claimDestination) return claimDestination;
  if (intent?.startsWith(collectionIntent)) {
    const key = classicCollectionKey(intent.slice(collectionIntent.length));
    return key ? `/collections?${new URLSearchParams({ collection: key })}` : "/";
  }
  switch (intent) {
    case "review": return "/add-review";
    case "photo": return "/add-photo";
    case "console": return "/console";
    case "project": return "/projects/new";
    case "notifications": return "/notifications";
    case "profile-edit": return "/edit-profile";
    case "my-reviews": return "/my-reviews";
    case "new-message": return "/messages/new";
    case "messages": return "/messages";
    case "add-business": return "/add-business";
    case "account-deletion": return "/settings/delete-account";
    default: return "/";
  }
}
