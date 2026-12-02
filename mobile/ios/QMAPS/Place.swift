import Foundation

struct Place: Identifiable, Decodable {
    let id, name, city: String
    let address, description: String?
    let can_block: Bool?
    let attributes: ListingSourceAttribution?
    let claimable: Bool?

    private enum Key: String, CodingKey {
        case id, name, city, address, description, can_block, attributes, claimable
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: Key.self)
        id = try values.decode(String.self, forKey: .id)
        name = try values.decode(String.self, forKey: .name)
        city = try values.decode(String.self, forKey: .city)
        address = try values.decodeIfPresent(String.self, forKey: .address)
        description = try values.decodeIfPresent(String.self, forKey: .description)
        can_block = try values.decodeIfPresent(Bool.self, forKey: .can_block)
        attributes = try values.decodeIfPresent(ListingSourceAttribution.self, forKey: .attributes)
        // Old or malformed eligibility must not hide the public detail.
        claimable = try? values.decode(Bool.self, forKey: .claimable)
    }

    private static let demoTitles = [
        "a9bf0001-0000-4000-8000-000000000001": "Bistro de nuit",
        "a9bf0001-0000-4000-8000-000000000002": "Café du quartier",
        "a9bf0001-0000-4000-8000-000000000003": "Atelier de services",
    ]

    // Call only for a detail read that still belongs to the current viewer.
    func claimManagementURL(selectedID: String) -> URL? {
        guard claimable == true, id == selectedID,
              UUID(uuidString: selectedID)?.uuidString.lowercased() == selectedID else { return nil }
        if let title = Self.demoTitles[id], name == title || name == "QMAPS Démo — " + title { return nil }
        var url = URLComponents()
        url.scheme = "https"
        url.host = "qmaps.ca"
        url.path = "/compte"
        url.queryItems = [
            URLQueryItem(name: "fiche", value: selectedID),
            URLQueryItem(name: "mode", value: "revendication"),
        ]
        return url.url
    }
}

struct DirectoryFilters {
    static let pageSize = 24
    let name: String
    let city: String

    init(name: String, city: String) {
        self.name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        self.city = city.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var isValid: Bool { name.utf16.count <= 150 && city.utf16.count <= 120 }

    var legacyQuery: [URLQueryItem] {
        [URLQueryItem(name: "q", value: name), URLQueryItem(name: "city", value: city)]
    }

    func query(after: String?) -> [URLQueryItem] {
        var items = legacyQuery + [URLQueryItem(name: "limit", value: String(Self.pageSize))]
        if let after { items.append(URLQueryItem(name: "after", value: after)) }
        return items
    }

    static func allowsLegacy(after: String?, status: Int, jsonMessage: String?) -> Bool {
        after == nil && status == 404 && jsonMessage == "Introuvable"
    }
}

struct DirectoryPage: Decodable {
    let items: [Place]
    let next: String?

    private enum Key: String, CodingKey { case items, next }

    init(from decoder: Decoder) throws {
        let value = try decoder.container(keyedBy: Key.self)
        items = try value.decode([Place].self, forKey: .items)
        guard items.count <= DirectoryFilters.pageSize else {
            throw DecodingError.dataCorruptedError(forKey: .items, in: value, debugDescription: "Page trop grande")
        }
        // The server must explicitly send either an opaque cursor or null.
        if try value.decodeNil(forKey: .next) {
            next = nil
        } else {
            let cursor = try value.decode(String.self, forKey: .next)
            guard (1...512).contains(cursor.utf8.count), cursor.utf8.allSatisfy({ byte in
                switch byte {
                case 48...57, 65...90, 97...122, 45, 95: return true
                default: return false
                }
            }) else {
                throw DecodingError.dataCorruptedError(forKey: .next, in: value, debugDescription: "Curseur invalide")
            }
            next = cursor
        }
    }
}

enum DirectoryPageError: Error { case repeatedCursor }

struct DirectoryPages {
    private(set) var items: [Place] = []
    private(set) var next: String?
    private(set) var legacyCapped = false
    private var seenIds: Set<String> = []
    private var seenCursors: Set<String> = []

    mutating func append(_ page: DirectoryPage) throws {
        if let cursor = page.next, !seenCursors.insert(cursor).inserted { throw DirectoryPageError.repeatedCursor }
        add(page.items)
        next = page.next
    }

    mutating func replaceWithLegacy(_ rows: [Place]) {
        self = DirectoryPages()
        legacyCapped = rows.count == 100
        add(rows)
    }

    private mutating func add(_ rows: [Place]) {
        for row in rows where seenIds.insert(row.id).inserted { items.append(row) }
    }
}

struct ListingSourceAttribution: Decodable {
    struct Credit {
        let label: String
        let sourceURL: URL
        let licenceLabel: String
        let licenceURL: URL
        let reference: String
        let municipal: Bool
        let datasetNoticeURL: URL?
    }

    private enum Licence: String {
        case ccBy = "CC-BY-4.0", cc0 = "CC0-1.0", odbl = "ODbL-1.0"

        var label: String {
            switch self {
            case .ccBy: return "CC BY 4.0"
            case .cc0: return "CC0 1.0"
            case .odbl: return "ODbL 1.0"
            }
        }

        var url: URL {
            switch self {
            case .ccBy: return URL(string: "https://creativecommons.org/licenses/by/4.0/deed.fr")!
            case .cc0: return URL(string: "https://creativecommons.org/publicdomain/zero/1.0/deed.fr")!
            case .odbl: return URL(string: "https://opendatacommons.org/licenses/odbl/1-0/")!
            }
        }
    }

    private struct Source {
        let label: String
        let url: URL
        let licence: Licence

        init(_ label: String, _ url: String, _ licence: Licence = .ccBy) {
            self.label = label
            self.url = URL(string: url)!
            self.licence = licence
        }
    }

    // Public register URLs are fixed and match the web's FLEXS credit table.
    // Data carried by a listing can never provide a link or a source label.
    private static let sources: [String: Source] = [
        "rbq": Source("Régie du bâtiment du Québec, « Liste des licences actives »",
                      "https://www.donneesquebec.ca/recherche/dataset/licencesactives"),
        "mtl_food": Source("Ville de Montréal, « Établissements alimentaires »",
                           "https://www.donneesquebec.ca/recherche/dataset/vmtl-etablissements-alimentaires"),
        "mtl_shops": Source("Ville de Montréal, « Locaux commerciaux et statuts d’occupation »",
                            "https://www.donneesquebec.ca/recherche/dataset/vmtl-locaux-commerciaux"),
        "opc": Source("Office de la protection du consommateur, « Liste des permis et des exemptions en vigueur »",
                      "https://www.donneesquebec.ca/recherche/dataset/liste-des-permis-actifs"),
        "sit": Source("Ministère du Tourisme, Système d’information touristique Québec",
                      "https://www.quebec.ca/tourisme-et-loisirs/services-industrie-touristique/accueil-et-informations-touristiques/systeme-information-touristique-quebec-sit-quebec"),
        "shb": Source("Entreprendre Sherbrooke, « Répertoire des locaux et entreprises du territoire de Sherbrooke »",
                      "https://www.donneesquebec.ca/recherche/dataset/repertoire-des-entreprises", .cc0),
        "osm": Source("© les contributeurs d’OpenStreetMap", "https://www.openstreetmap.org/copyright/fr", .odbl),
    ]
    private static let odblNoticeURL = URL(string: "https://qmaps.ca/downloads/flexs-quebec-osm-odbl.html")!

    private enum AttributesKey: String, CodingKey { case directoryImport = "qmaps_directory_import" }
    private enum MarkerKey: String, CodingKey {
        case source, licence
        case reference = "external_id"
    }

    let credit: Credit?

    init(from decoder: Decoder) {
        // Optional or malformed metadata must not prevent displaying the place.
        guard let attributes = try? decoder.container(keyedBy: AttributesKey.self),
              let marker = try? attributes.nestedContainer(keyedBy: MarkerKey.self, forKey: .directoryImport),
              let source = try? marker.decode(String.self, forKey: .source),
              let known = Self.sources[source],
              (try? marker.decode(String.self, forKey: .licence)) == known.licence.rawValue,
              let reference = try? marker.decode(String.self, forKey: .reference),
              Self.validReference(reference, municipal: source == "mtl_food") else {
            credit = nil
            return
        }
        credit = Credit(label: known.label, sourceURL: known.url, licenceLabel: known.licence.label,
                        licenceURL: known.licence.url, reference: reference, municipal: source == "mtl_food",
                        datasetNoticeURL: source == "osm" ? Self.odblNoticeURL : nil)
    }

    private static func validReference(_ value: String, municipal: Bool) -> Bool {
        let bytes = value.utf8
        guard let first = bytes.first else { return false }
        if municipal {
            // The native API emits canonical positive decimal Montréal IDs.
            return bytes.count <= 20 && (49...57).contains(first) && bytes.allSatisfy { (48...57).contains($0) }
        }
        return bytes.count <= 240 && alphanumeric(first) && bytes.dropFirst().allSatisfy { byte in
            alphanumeric(byte) || [95, 46, 47, 58, 45].contains(byte) // _ . / : -
        }
    }

    private static func alphanumeric(_ byte: UInt8) -> Bool {
        (48...57).contains(byte) || (65...90).contains(byte) || (97...122).contains(byte)
    }
}
