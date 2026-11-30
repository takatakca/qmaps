type SourceCredit = {
  label: string;
  url: string;
  licence: string;
  licenceLabel: string;
  licenceUrl: string;
  datasetNoticeUrl?: string;
};

const ccBy = {
  licence: "CC-BY-4.0",
  licenceLabel: "CC BY 4.0",
  licenceUrl: "https://creativecommons.org/licenses/by/4.0/deed.fr",
};

// Fixed URLs and credits from the FLEXS snapshot's upstream public registers.
// Never turn listing-supplied metadata into a link.
const sources = new Map<string, SourceCredit>([
  ["rbq", {
    ...ccBy,
    label: "Régie du bâtiment du Québec, « Liste des licences actives »",
    url: "https://www.donneesquebec.ca/recherche/dataset/licencesactives",
  }],
  ["mtl_food", {
    ...ccBy,
    label: "Ville de Montréal, « Établissements alimentaires »",
    url: "https://www.donneesquebec.ca/recherche/dataset/vmtl-etablissements-alimentaires",
  }],
  ["mtl_shops", {
    ...ccBy,
    label: "Ville de Montréal, « Locaux commerciaux et statuts d’occupation »",
    url: "https://www.donneesquebec.ca/recherche/dataset/vmtl-locaux-commerciaux",
  }],
  ["opc", {
    ...ccBy,
    label: "Office de la protection du consommateur, « Liste des permis et des exemptions en vigueur »",
    url: "https://www.donneesquebec.ca/recherche/dataset/liste-des-permis-actifs",
  }],
  ["sit", {
    ...ccBy,
    label: "Ministère du Tourisme, Système d’information touristique Québec",
    url: "https://www.quebec.ca/tourisme-et-loisirs/services-industrie-touristique/accueil-et-informations-touristiques/systeme-information-touristique-quebec-sit-quebec",
  }],
  ["shb", {
    label: "Entreprendre Sherbrooke, « Répertoire des locaux et entreprises du territoire de Sherbrooke »",
    url: "https://www.donneesquebec.ca/recherche/dataset/repertoire-des-entreprises",
    licence: "CC0-1.0",
    licenceLabel: "CC0 1.0",
    licenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/deed.fr",
  }],
  ["osm", {
    label: "© les contributeurs d’OpenStreetMap",
    url: "https://www.openstreetmap.org/copyright/fr",
    licence: "ODbL-1.0",
    licenceLabel: "ODbL 1.0",
    licenceUrl: "https://opendatacommons.org/licenses/odbl/1-0/",
    datasetNoticeUrl: "/downloads/flexs-quebec-osm-odbl.html",
  }],
]);

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;

export function flexsSourceCredit(attributes: unknown) {
  const marker = asRecord(asRecord(attributes)?.qmaps_directory_import);
  if (typeof marker?.source !== "string" || typeof marker.external_id !== "string") return null;
  const credit = sources.get(marker.source);
  if (!credit || marker.licence !== credit.licence) return null;
  const municipal = marker.source === "mtl_food";
  const referencePattern = municipal ? /^[0-9]{1,20}$/ : /^[A-Za-z0-9][A-Za-z0-9_./:-]{0,239}$/;
  if (!referencePattern.test(marker.external_id)) return null;
  return { ...credit, municipal, reference: marker.external_id };
}
