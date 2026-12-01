/** Keep login redirects on named, same-origin application routes. */
export function clientAuthDestination(intent: string | null) {
  switch (intent) {
    case "review": return "/add-review";
    case "photo": return "/add-photo";
    case "console": return "/console";
    case "project": return "/projects/new";
    default: return "/";
  }
}
