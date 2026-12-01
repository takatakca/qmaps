/** Keep login redirects on named, same-origin application routes. */
export function clientAuthDestination(intent: string | null) {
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
