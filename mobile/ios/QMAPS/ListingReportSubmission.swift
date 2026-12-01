import Foundation

enum ListingReportSubject: String, Encodable, Hashable { case business, user }

struct ListingReportDraft: Encodable, Equatable {
    let subject: ListingReportSubject
    let details: String
    var valid: Bool { (3...1000).contains(details.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count) }
}

enum ListingReportOutcome: Equatable {
    case confirmed
    case rejected(String)
    case expiredSession
    case unconfirmed

    static func read(status: Int, contentType: String?, data: Data, declaresBody: Bool = false) -> Self {
        // QMAPS confirms accepted (possibly already open) reports without a payload.
        if status == 204 { return data.isEmpty && !declaresBody ? .confirmed : .unconfirmed }
        let mime = contentType?.split(separator: ";", maxSplits: 1, omittingEmptySubsequences: false).first?
            .trimmingCharacters(in: .whitespaces).lowercased()
        struct Refusal: Decodable { let error: String }
        guard [400, 401, 403, 404, 409, 422, 429].contains(status), mime == "application/json",
              let result = try? JSONDecoder().decode(Refusal.self, from: data),
              !result.error.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              result.error.utf16.count <= 400 else { return .unconfirmed }
        if status == 401 {
            return APIHTTPError(status: status, message: result.error, isJSON: true).rejectedSession
                ? .expiredSession : .unconfirmed
        }
        return .rejected(result.error)
    }
}

struct ListingReportTracker {
    struct Key: Hashable { let placeID: String; let subject: ListingReportSubject }
    struct Attempt: Equatable {
        let nonce: UUID
        let key: Key
        let viewer: PublicPlaceViewer
        let draft: ListingReportDraft
    }
    enum Phase: Equatable {
        case sending(Attempt)
        case uncertain(ListingReportDraft)
        case rejected(ListingReportDraft, String)
        case confirmed

        var draft: ListingReportDraft? {
            switch self {
            case .sending(let attempt): return attempt.draft
            case .uncertain(let draft), .rejected(let draft, _): return draft
            case .confirmed: return nil
            }
        }
        var blocksSubmission: Bool {
            if case .rejected = self { return false }
            return true
        }
    }
    private var states: [Key: Phase] = [:]
    private var owner: PublicPlaceViewer?

    func phase(_ key: Key, viewer: PublicPlaceViewer) -> Phase? { owner == viewer ? states[key] : nil }

    mutating func reopenConfirmed(_ key: Key, viewer: PublicPlaceViewer) {
        guard phase(key, viewer: viewer) == .confirmed else { return }
        states.removeValue(forKey: key)
    }

    mutating func begin(_ key: Key, viewer: PublicPlaceViewer, draft: ListingReportDraft) -> Attempt? {
        guard viewer.token != nil, UUID(uuidString: key.placeID)?.uuidString.lowercased() == key.placeID,
              draft.subject == key.subject, draft.valid else { return nil }
        if owner != viewer { owner = viewer; states.removeAll() }
        guard phase(key, viewer: viewer)?.blocksSubmission != true else { return nil }
        let attempt = Attempt(nonce: UUID(), key: key, viewer: viewer, draft: draft)
        states[key] = .sending(attempt)
        return attempt
    }

    @discardableResult mutating func finish(_ attempt: Attempt, viewer: PublicPlaceViewer, outcome: ListingReportOutcome) -> Bool {
        guard attempt.viewer == viewer, phase(attempt.key, viewer: viewer) == .sending(attempt) else { return false }
        switch outcome {
        case .confirmed: states[attempt.key] = .confirmed
        case .rejected(let message): states[attempt.key] = .rejected(attempt.draft, message)
        case .unconfirmed, .expiredSession: states[attempt.key] = .uncertain(attempt.draft)
        }
        return true
    }
}

@MainActor
func submitListingReport(
    viewer: PublicPlaceViewer,
    currentViewer: () -> PublicPlaceViewer,
    clearSession: () throws -> Void,
    post: (String) async throws -> ListingReportOutcome
) async -> ListingReportOutcome {
    guard currentViewer() == viewer, let token = viewer.token, !Task.isCancelled else { return .unconfirmed }
    do {
        let outcome = try await post(token)
        guard currentViewer() == viewer else { return .unconfirmed }
        if outcome == .expiredSession {
            do { try clearSession() }
            catch { return .rejected(error.localizedDescription) }
        }
        return outcome
    } catch { return .unconfirmed }
}
