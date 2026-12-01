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
struct Settings: Decodable { let reservations, waitlist: Bool }
enum PublicPlaceSupplementRoute: String { case posts; case guestSettings = "guest-settings" }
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

private final class NoNativeRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor
final class Session: ObservableObject {
    @Published private(set) var token = Vault.read()
    @Published private var waitlist = GuestWaitlistTracker()
    @Published private var listingReports = ListingReportTracker()
    private var revision: UInt64 = 0
    var publicPlaceViewer: PublicPlaceViewer { PublicPlaceViewer(token: token, revision: revision) }
    func apply(_ next: String?) throws {
        try Vault.store(next)
        if next != token {
            revision &+= 1
            waitlist = GuestWaitlistTracker()
            listingReports = ListingReportTracker()
        }
        token = next
    }
    func publicPlace(_ id: String) async throws -> PublicPlaceReadResult<Place> {
        guard UUID(uuidString: id) != nil else { throw APIError.failed("Fiche introuvable") }
        return try await readPublicPlace(currentViewer: { self.publicPlaceViewer },
                                         clearSession: { try self.apply(nil) }) { viewer in
            try await self.requestForViewer("places/" + id, requestToken: viewer)
        }
    }
    func publicPlaceSupplement<Value: Decodable>(_ id: String, route: PublicPlaceSupplementRoute,
                                                 viewer: PublicPlaceViewer) async throws -> Value {
        guard UUID(uuidString: id) != nil else { throw APIError.failed("Fiche introuvable") }
        guard publicPlaceViewer == viewer else { throw CancellationError() }
        do {
            return try await requestForViewer("places/" + id + "/" + route.rawValue, requestToken: viewer.token)
        } catch let error as APIHTTPError where error.rejectedSession && publicPlaceViewer == viewer {
            try apply(nil)
            throw error
        }
    }
    func blockedPublishers(_ viewer: PublicPlaceViewer) async throws -> [BlockedPublisher] {
        try await blockedPublisherRequest("me/blocked-publishers", method: "GET", viewer: viewer)
    }
    func unblockPublisher(_ id: String, viewer: PublicPlaceViewer) async throws {
        guard UUID(uuidString: id)?.uuidString.lowercased() == id else { throw APIError.failed("Éditeur introuvable") }
        let _: Empty = try await blockedPublisherRequest("me/blocked-publishers/" + id, method: "DELETE", viewer: viewer)
    }
    private func blockedPublisherRequest<Value: Decodable>(
        _ path: String, method: String, viewer: PublicPlaceViewer
    ) async throws -> Value {
        try Task.checkCancellation()
        guard publicPlaceViewer == viewer, let bearer = viewer.token else { throw CancellationError() }
        do {
            let value: Value = try await requestForViewer(path, requestToken: bearer, method: method,
                                                         exactJSONRead: method == "GET")
            guard publicPlaceViewer == viewer else { throw CancellationError() }
            return value
        } catch let error as APIHTTPError where error.rejectedSession && publicPlaceViewer == viewer {
            try apply(nil)
            throw error
        }
    }
    func createMerchantPlace(_ attempt: MerchantPlaceCreationGate.Attempt) async -> MerchantPlaceCreationResponse {
        await merchantWrite("places", viewer: attempt.viewer, body: attempt.draft.body) {
            MerchantPlaceCreationResponse.read(status: $0, contentType: $1, data: $2, submitted: attempt.draft)
        }
    }
    func publishMerchantNews(_ placeID: String, attempt: MerchantNewsCreationGate.Attempt) async -> MerchantNewsCreationResponse {
        guard isMerchantReceiptID(placeID) else { return .rejected("Fiche introuvable") }
        return await merchantWrite("places/" + placeID + "/posts", viewer: attempt.viewer, body: attempt.draft.body) {
            MerchantNewsCreationResponse.read(status: $0, contentType: $1, data: $2, submitted: attempt.draft)
        }
    }
    func readMerchantNews(_ placeID: String, viewer: PublicPlaceViewer) async throws -> [Story] {
        guard isMerchantReceiptID(placeID) else { throw APIError.failed("Fiche introuvable") }
        return try await verifyMerchantNewsFeed(viewer: viewer, currentViewer: { self.publicPlaceViewer },
                                               clearSession: { try self.apply(nil) }) { token in
            var request = URLRequest(url: URL(string: "https://qmaps.ca/api/v1/places/" + placeID + "/posts")!, timeoutInterval: 18)
            request.httpMethod = "GET"
            request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            let (data, response) = try await URLSession.shared.data(for: request, delegate: NoNativeRedirect())
            guard let http = response as? HTTPURLResponse else { throw APIError.failed("Réponse invalide") }
            return (http.statusCode, http.value(forHTTPHeaderField: "Content-Type"), data)
        }
    }
    private func merchantWrite<Receipt: MerchantWriteReceipt>(
        _ path: String, viewer: PublicPlaceViewer, body: [String: String],
        decode: (Int, String?, Data) -> MerchantWriteResponse<Receipt>
    ) async -> MerchantWriteResponse<Receipt> {
        await submitMerchantWrite(viewer: viewer, currentViewer: { self.publicPlaceViewer },
                                  clearSession: { try self.apply(nil) }) { token in
            let reply = try await self.postOnce(path, token: token, body: body)
            return decode(reply.status, reply.mime, reply.data)
        }
    }
    func waitlistPhase(_ placeID: String) -> GuestWaitlistTracker.Phase? {
        waitlist.phase(placeID, viewer: publicPlaceViewer)
    }
    func joinWaitlist(_ placeID: String, viewer: PublicPlaceViewer, draft: GuestWaitlistDraft) async {
        guard publicPlaceViewer == viewer, let attempt = waitlist.begin(placeID, viewer: viewer, draft: draft) else { return }
        let outcome = await submitGuestWaitlist(viewer: attempt.viewer, currentViewer: { self.publicPlaceViewer },
                                                clearSession: { try self.apply(nil) }) { token in
            let reply = try await self.postOnce("places/" + attempt.placeID + "/waitlist", token: token, body: attempt.draft)
            return GuestWaitlistOutcome.read(status: reply.status, contentType: reply.mime, data: reply.data)
        }
        waitlist.finish(attempt, viewer: publicPlaceViewer, outcome: outcome)
    }
    func listingReportPhase(_ key: ListingReportTracker.Key) -> ListingReportTracker.Phase? {
        listingReports.phase(key, viewer: publicPlaceViewer)
    }
    func reopenConfirmedListingReport(_ key: ListingReportTracker.Key) {
        listingReports.reopenConfirmed(key, viewer: publicPlaceViewer)
    }
    func submitReport(_ key: ListingReportTracker.Key, viewer: PublicPlaceViewer, draft: ListingReportDraft) async {
        guard publicPlaceViewer == viewer, let attempt = listingReports.begin(key, viewer: viewer, draft: draft) else { return }
        let outcome = await submitListingReport(viewer: attempt.viewer, currentViewer: { self.publicPlaceViewer },
                                                clearSession: { try self.apply(nil) }) { token in
            let reply = try await self.postOnce("places/" + attempt.key.placeID + "/report", token: token, body: attempt.draft)
            return ListingReportOutcome.read(status: reply.status, contentType: reply.mime, data: reply.data,
                                             declaresBody: reply.declaresBody)
        }
        listingReports.finish(attempt, viewer: publicPlaceViewer, outcome: outcome)
    }
    private func postOnce<Payload: Encodable>(_ path: String, token: String, body: Payload) async throws
    -> (status: Int, mime: String?, data: Data, declaresBody: Bool) {
        var request = URLRequest(url: URL(string: "https://qmaps.ca/api/v1/" + path)!, timeoutInterval: 18)
        request.httpMethod = "POST"
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = try JSONEncoder().encode(body)
        let (data, response) = try await URLSession.shared.data(for: request, delegate: NoNativeRedirect())
        guard let http = response as? HTTPURLResponse else { throw APIError.failed("Réponse invalide") }
        let declaresBody = http.value(forHTTPHeaderField: "Transfer-Encoding") != nil
            || (http.value(forHTTPHeaderField: "Content-Length").map { $0 != "0" } ?? false)
        return (http.statusCode, http.value(forHTTPHeaderField: "Content-Type"), data, declaresBody)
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
                                                 query: [URLQueryItem] = [], body: [String: Any]? = nil,
                                                 exactJSONRead: Bool = false) async throws -> T {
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
        if exactJSONRead && (res.statusCode != 200 || res.mimeType?.lowercased() != "application/json") {
            throw APIError.failed("Réponse invalide")
        }
        if T.self == Empty.self { return try JSONDecoder().decode(T.self, from: Data("{}".utf8)) }
        return try JSONDecoder().decode(T.self, from: data)
    }
}
