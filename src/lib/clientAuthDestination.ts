const collectionIntent = "collection:";

export function classicCollectionKey(value: string) {
  if (value === "saved") return value;
  return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value) ? value.toLowerCase() : null;
}

export function classicCollectionSignIn(value: string) {
  const key = classicCollectionKey(value);
  return key ? `/auth?${new URLSearchParams({ next: collectionIntent + key })}` : "/auth";
}

/** Keep login redirects on named, same-origin application routes. */
export function clientAuthDestination(intent: string | null) {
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
