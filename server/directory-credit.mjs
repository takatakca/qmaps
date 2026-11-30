const sourceLicences = new Map([
  ["rbq", "CC-BY-4.0"],
  ["mtl_food", "CC-BY-4.0"],
  ["mtl_shops", "CC-BY-4.0"],
  ["opc", "CC-BY-4.0"],
  ["sit", "CC-BY-4.0"],
  ["shb", "CC0-1.0"],
  ["osm", "ODbL-1.0"],
]);

const municipalReference = /^[1-9][0-9]{0,19}$/;
const externalReference = /^[A-Za-z0-9][A-Za-z0-9_.:\/-]{0,239}$/;
const montrealCohort = /^mtl-[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9][a-z0-9-]{0,31}$/;

export function publicDirectoryImport(marker) {
  if (!marker) return null;
  const { source, licence, external_id, cohort } = marker;
  const expectedLicence = sourceLicences.get(source);
  if (!expectedLicence || licence !== expectedLicence || typeof external_id !== "string") return null;

  const municipal = source === "mtl_food";
  if (!(municipal ? municipalReference : externalReference).test(external_id)) return null;

  const credit = { source, licence, external_id };
  if (municipal && typeof cohort === "string" && montrealCohort.test(cohort))
    credit.cohort = cohort;
  return credit;
}
