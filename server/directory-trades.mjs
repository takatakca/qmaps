// Keys are lowercase and accent-free in both the web search and the API.
const tradeCategories = new Map([
  ...["plomberie", "plombier", "plombiers", "plumbing", "plumber", "plumbers"].map(term => [term, "plumbers"]),
  ...["electricite", "electricien", "electriciens", "electricienne", "electriciennes",
    "electrician", "electricians"].map(term => [term, "electricians"]),
]);

export const tradeCategorySlug = normalizedTerm => tradeCategories.get(normalizedTerm);
