import Foundation
import Security
import SwiftUI

enum APIError: LocalizedError {
    case failed(String)
    var errorDescription: String? { if case .failed(let message) = self { return message }; return nil }
}
enum DirectoryReply {
    case page(DirectoryPage)
    case legacy([Place])
}
struct PublisherTerms: Decodable { let accepted: Bool; let version: String }
struct BlockedPublisher: Identifiable, Decodable { let id, label: String }
struct Story: Identifiable, Decodable { let id, title, body: String }
struct Settings: Decodable { let reservations, waitlist: Bool }
struct Empty: Decodable {}
struct Message: Decodable { let error: String }

enum Vault {
    private static let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "ca.qmaps.mobile.session", kSecAttrAccount as String: "current"]
    static func read() -> String? {
        var query = base
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
    static func store(_ value: String?, delete: (CFDictionary) -> OSStatus = SecItemDelete) throws {
        guard let value else {
            let status = delete(base as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else {
                throw APIError.failed("Trousseau indisponible")
            }
            return
        }
        let data = Data(value.utf8)
        let updated = SecItemUpdate(base as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if updated == errSecSuccess { return }
        guard updated == errSecItemNotFound else { throw APIError.failed("Trousseau indisponible") }
        var item = base
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw APIError.failed("Enregistrement de session impossible") }
    }
}

private final class NoMerchantPlaceRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor
final class Session: ObservableObject {
    @Published private(set) var token = Vault.read()
    private var revision: UInt64 = 0
    var publicPlaceViewer: PublicPlaceViewer { PublicPlaceViewer(token: token, revision: revision) }
    func apply(_ next: String?) throws {
        try Vault.store(next)
        if next != token { revision &+= 1 }
        token = next
    }
    func publicPlace(_ id: String) async throws -> PublicPlaceReadResult<Place> {
        guard UUID(uuidString: id) != nil else { throw APIError.failed("Fiche introuvable") }
        return try await readPublicPlace(currentViewer: { self.publicPlaceViewer },
                                         clearSession: { try self.apply(nil) }) { viewer in
            try await self.requestForViewer("places/" + id, requestToken: viewer)
        }
    }
    func createMerchantPlace(_ attempt: MerchantPlaceCreationGate.Attempt) async -> MerchantPlaceCreationResponse {
        guard publicPlaceViewer == attempt.viewer, let token = attempt.viewer.token, !Task.isCancelled else {
            return .unconfirmed
        }
        do {
            var request = URLRequest(url: URL(string: "https://qmaps.ca/api/v1/places")!, timeoutInterval: 18)
            request.httpMethod = "POST"
            request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            request.httpBody = try JSONEncoder().encode(attempt.draft.body)
            let (data, response) = try await URLSession.shared.data(for: request, delegate: NoMerchantPlaceRedirect())
            guard publicPlaceViewer == attempt.viewer, let http = response as? HTTPURLResponse else {
                return .unconfirmed
            }
            return MerchantPlaceCreationResponse.read(status: http.statusCode,
                contentType: http.value(forHTTPHeaderField: "Content-Type"), data: data, submitted: attempt.draft)
        } catch {
            // A transport failure does not prove the server never inserted it.
            return .unconfirmed
        }
    }
    func directoryPage(_ filters: DirectoryFilters, after: String?) async throws -> DirectoryReply {
        let viewer = token
        do {
            let page: DirectoryPage = try await request("directory/results", query: filters.query(after: after))
            return .page(page)
        } catch let failure as APIHTTPError where DirectoryFilters.allowsLegacy(after: after,
            status: failure.status, jsonMessage: failure.isJSON ? failure.message : nil) && token == viewer {
            try Task.checkCancellation()
            let rows: [Place] = try await request("places", query: filters.legacyQuery)
            return .legacy(rows)
        }
    }
    func request<T: Decodable>(_ path: String, method: String = "GET", query: [URLQueryItem] = [], body: [String: Any]? = nil) async throws -> T {
        let requestToken = token
        do {
            return try await requestForViewer(path, requestToken: requestToken, method: method, query: query, body: body)
        } catch let error as APIHTTPError where error.status == 401 && requestToken != nil && token == requestToken {
            try apply(nil)
            throw error
        }
    }
    private func requestForViewer<T: Decodable>(_ path: String, requestToken: String?, method: String = "GET",
                                                 query: [URLQueryItem] = [], body: [String: Any]? = nil) async throws -> T {
        var url = URLComponents(string: "https://qmaps.ca/api/v1/" + path)!
        if !query.isEmpty {
            url.queryItems = query
            url.percentEncodedQuery = url.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        }
        var req = URLRequest(url: url.url!, timeoutInterval: 18)
        req.httpMethod = method
        if let requestToken { req.setValue("Bearer " + requestToken, forHTTPHeaderField: "Authorization") }
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: req)
        try Task.checkCancellation()
        guard let res = response as? HTTPURLResponse else { throw APIError.failed("Réponse invalide") }
        guard (200..<300).contains(res.statusCode) else {
            let value = try? JSONDecoder().decode(Message.self, from: data)
            throw APIHTTPError(status: res.statusCode, message: value?.error,
                               isJSON: res.mimeType?.lowercased() == "application/json")
        }
        if T.self == Empty.self { return try JSONDecoder().decode(T.self, from: Data("{}".utf8)) }
        return try JSONDecoder().decode(T.self, from: data)
    }
}
