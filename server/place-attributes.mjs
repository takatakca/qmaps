// Attributs de préférence du commerce — port serveur de EditAttributesModal :
// trois listes fermées (paiements, langues, accessibilité), stockées dans les
// colonnes text[] payment_methods / languages / accessibility.
export const PAYMENT_METHODS = [
  "Espèces", "Débit", "Carte de crédit", "Apple Pay", "Google Pay", "Interac", "Paiement en ligne",
];
export const LANGUAGES = ["Français", "Anglais", "Espagnol", "Arabe", "Autre"];
export const ACCESSIBILITY = [
  "Entrée accessible en fauteuil roulant", "Toilettes accessibles", "Stationnement accessible",
  "Entrée sans marches", "Service en bordure de trottoir",
];
export const ATTRIBUTE_LISTS = { payment_methods: PAYMENT_METHODS, languages: LANGUAGES, accessibility: ACCESSIBILITY };

// Ne garde que les valeurs du référentiel, sans doublon, dans l'ordre du
// référentiel. Renvoie null si l'entrée n'est pas un tableau de chaînes.
export function sanitizeAttributeList(input, allowed) {
  if (!Array.isArray(input) || input.some((x) => typeof x !== "string")) return null;
  const chosen = new Set(input);
  return allowed.filter((option) => chosen.has(option));
}
