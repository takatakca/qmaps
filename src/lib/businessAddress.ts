// Comparaison « déplacement réel » d'une adresse de commerce. Le serveur
// décide de retirer ou non le repère ; ces helpers ne servent qu'à prévenir
// l'utilisateur dans l'éditeur. Mêmes règles que la décision SQL de la
// migration 024 : espaces normalisés, NFC, minuscules, QC/Québec équivalents,
// code postal insensible aux espaces et à la casse.
const collapse = (value: string) => value.trim().replace(/\s+/g, " ");
export const addressComparable = (value: string | null) => collapse(value ?? "").normalize("NFC").toLocaleLowerCase("fr-CA");
export const regionComparable = (value: string | null) => {
  const normalized = addressComparable(value && value.trim() ? value : "Québec");
  return normalized === "qc" || normalized === "quebec" ? "québec" : normalized;
};
export const postalComparable = (value: string | null) => (value ?? "").replace(/\s+/g, "").toUpperCase();

export type AddressValues = { address: string | null; city: string | null; region: string | null; postal_code: string | null };

export function addressMoved(next: AddressValues, saved: AddressValues): boolean {
  return addressComparable(next.address) !== addressComparable(saved.address)
    || addressComparable(next.city) !== addressComparable(saved.city)
    || regionComparable(next.region) !== regionComparable(saved.region)
    || postalComparable(next.postal_code) !== postalComparable(saved.postal_code);
}
