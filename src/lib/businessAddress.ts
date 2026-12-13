// Comparaison « déplacement réel » d'une adresse de commerce. Le serveur
// décide de retirer ou non le repère ; ces helpers ne servent qu'à prévenir
// l'utilisateur dans l'éditeur. La décision SQL normalise la forme et écarte
// le complément d’unité reconnu quand elle compare l’entrée du commerce.
const collapse = (value: string) => value.trim().replace(/\s+/g, " ");
export const addressComparable = (value: string | null) => collapse(value ?? "").normalize("NFC").toLocaleLowerCase("fr-CA");
const unitSuffix = /, *(?:(?:app|appartement|apt|bureau|local|ste|suite|unit[eé]?)[.]? +#? *|# *)[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/** Split only a recognized trailing unit for the owner's two address inputs. */
export function splitAddressUnit(value: string | null): [string, string] {
  const address = value ?? "";
  const comma = address.lastIndexOf(",");
  if (comma > 0 && address.slice(0, comma).trim() && unitSuffix.test(addressComparable(address.slice(comma)))) {
    return [address.slice(0, comma).trimEnd(), address.slice(comma + 1).trim()];
  }
  return [address, ""];
}

const entranceComparable = (value: string | null) => {
  const wholeAddress = addressComparable(value);
  return wholeAddress.replace(unitSuffix, "").trim() || wholeAddress;
};

export const regionComparable = (value: string | null) => {
  const normalized = addressComparable(value && value.trim() ? value : "Québec");
  return normalized === "qc" || normalized === "quebec" ? "québec" : normalized;
};
export const postalComparable = (value: string | null) => (value ?? "").replace(/\s+/g, "").toUpperCase();

export type AddressValues = { address: string | null; city: string | null; region: string | null; postal_code: string | null };

export function addressMoved(next: AddressValues, saved: AddressValues): boolean {
  return entranceComparable(next.address) !== entranceComparable(saved.address)
    || addressComparable(next.city) !== addressComparable(saved.city)
    || regionComparable(next.region) !== regionComparable(saved.region)
    || postalComparable(next.postal_code) !== postalComparable(saved.postal_code);
}
