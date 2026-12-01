import Foundation

@main
struct MunicipalCreditCheck {
    static func main() throws {
        func place(attributes: Any? = nil) throws -> Place {
            var payload: [String: Any] = ["id": "fixture", "name": "Restaurant de recette", "city": "Montréal"]
            payload["attributes"] = attributes
            return try JSONDecoder().decode(Place.self, from: JSONSerialization.data(withJSONObject: payload))
        }

        func marker(source: Any = "mtl_food", licence: Any = "CC-BY-4.0", reference: Any = "123") -> [String: Any] {
            ["qmaps_directory_import": ["source": source, "licence": licence, "external_id": reference,
                                        "url": "https://unused.invalid/", "label": "Untrusted",
                                        "licenceUrl": "https://unused.invalid/licence", "datasetNoticeUrl": "https://unused.invalid/notice"]]
        }

        for reference in ["1", "123", "12345678901234567890"] {
            let decoded = try place(attributes: marker(reference: reference))
            precondition(decoded.attributes?.credit?.reference == reference)
        }
        let invalids: [Any] = ["", "0", "0123", "-1", "1\n", "1 2", "١٢", "123456789012345678901", 123, NSNull()]
        for reference in invalids {
            let decoded = try place(attributes: marker(reference: reference))
            precondition(decoded.attributes?.credit?.reference == nil)
        }
        let malformed: [Any?] = [nil, NSNull(), [], ["qmaps_directory_import": "wrong"],
            marker(source: "on2go.ca"), marker(source: "MTL_FOOD"), marker(licence: "ODbL-1.0")]
        for attributes in malformed {
            let decoded = try place(attributes: attributes)
            precondition(decoded.attributes?.credit?.reference == nil && decoded.name == "Restaurant de recette")
        }
        let ccBy = "https://creativecommons.org/licenses/by/4.0/deed.fr"
        let dataQuébec = "https://www.donneesquebec.ca/recherche/dataset/"
        let fixtures = [
            ("rbq", "CC-BY-4.0", "RBQ-1234-5678", "Régie du bâtiment du Québec, « Liste des licences actives »", dataQuébec + "licencesactives", "CC BY 4.0", ccBy),
            ("mtl_food", "CC-BY-4.0", "123", "Ville de Montréal, « Établissements alimentaires »", dataQuébec + "vmtl-etablissements-alimentaires", "CC BY 4.0", ccBy),
            ("mtl_shops", "CC-BY-4.0", "MTL.23/Loc:3_", "Ville de Montréal, « Locaux commerciaux et statuts d’occupation »", dataQuébec + "vmtl-locaux-commerciaux", "CC BY 4.0", ccBy),
            ("opc", "CC-BY-4.0", "P-123-", "Office de la protection du consommateur, « Liste des permis et des exemptions en vigueur »", dataQuébec + "liste-des-permis-actifs", "CC BY 4.0", ccBy),
            ("sit", "CC-BY-4.0", "X", "Ministère du Tourisme, Système d’information touristique Québec", "https://www.quebec.ca/tourisme-et-loisirs/services-industrie-touristique/accueil-et-informations-touristiques/systeme-information-touristique-quebec-sit-quebec", "CC BY 4.0", ccBy),
            ("shb", "CC0-1.0", "shb_123", "Entreprendre Sherbrooke, « Répertoire des locaux et entreprises du territoire de Sherbrooke »", dataQuébec + "repertoire-des-entreprises", "CC0 1.0", "https://creativecommons.org/publicdomain/zero/1.0/deed.fr"),
            ("osm", "ODbL-1.0", "node/123", "© les contributeurs d’OpenStreetMap", "https://www.openstreetmap.org/copyright/fr", "ODbL 1.0", "https://opendatacommons.org/licenses/odbl/1-0/"),
        ]
        for (source, licence, reference, label, sourceURL, licenceLabel, licenceURL) in fixtures {
            let decoded = try place(attributes: marker(source: source, licence: licence, reference: reference))
            guard let credit = decoded.attributes?.credit else { preconditionFailure("Missing credit for \(source)") }
            precondition(credit.reference == reference && credit.label == label)
            precondition(credit.sourceURL.absoluteString == sourceURL && credit.licenceURL.absoluteString == licenceURL)
            precondition(credit.licenceLabel == licenceLabel && credit.municipal == (source == "mtl_food"))
            precondition(credit.datasetNoticeURL?.absoluteString == (source == "osm" ? "https://qmaps.ca/downloads/flexs-quebec-osm-odbl.html" : nil))
            for mismatch in ["CC-BY-4.0", "CC0-1.0", "ODbL-1.0"] where mismatch != licence {
                let wronglyLicensed = try place(attributes: marker(source: source, licence: mismatch, reference: reference))
                precondition(wronglyLicensed.attributes?.credit == nil && wronglyLicensed.id == "fixture")
            }
        }
        let longest = "a" + String(repeating: "-", count: 239)
        let bounded = try place(attributes: marker(source: "osm", licence: "ODbL-1.0", reference: longest))
        precondition(bounded.attributes?.credit?.reference == longest)
        let badExternal: [Any] = ["", "-abc", "/12", "a?x", "a#x", "a%2F", "A B", "Aé", "A\n", longest + "Z", 123, false, NSNull()]
        for reference in badExternal {
            let decoded = try place(attributes: marker(source: "osm", licence: "ODbL-1.0", reference: reference))
            precondition(decoded.attributes?.credit == nil && decoded.city == "Montréal")
        }
        print("All seven FLEXS source credits, fixed links and rejected markers passed")
    }
}
