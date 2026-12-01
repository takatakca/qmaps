import Foundation

struct GuestWaitlistDraft: Encodable, Equatable {
    let name: String
    let partySize: Int

    enum CodingKeys: String, CodingKey { case name; case partySize = "party_size" }

    var complete: Bool {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return !trimmed.isEmpty && trimmed.utf16.count <= 80 && (1...30).contains(partySize)
    }
}

struct GuestWaitlistReceipt: Decodable, Equatable {
    let id: String
    let status: String
}

enum GuestWaitlistOutcome: Equatable {
    case confirmed(GuestWaitlistReceipt)
    case rejected(String)
    case expiredSession
    case unconfirmed

    static func read(status: Int, contentType: String?, data: Data) -> Self {
        let mime = contentType?.split(separator: ";", maxSplits: 1, omittingEmptySubsequences: false).first?
            .trimmingCharacters(in: .whitespaces).lowercased()
        guard mime == "application/json" else { return .unconfirmed }
        let decoder = JSONDecoder()
        if status == 201, let receipt = try? decoder.decode(GuestWaitlistReceipt.self, from: data),
           receipt.status == "pending", isGuestWaitlistUUID(receipt.id) {
            return .confirmed(receipt)
        }
        struct Refusal: Decodable { let error: String }
        guard [400, 401, 403, 404, 409, 422, 429].contains(status),
              let refusal = try? decoder.decode(Refusal.self, from: data),
              !refusal.error.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              refusal.error.utf16.count <= 400 else { return .unconfirmed }
        if status == 401 {
            return APIHTTPError(status: status, message: refusal.error, isJSON: true).rejectedSession
                ? .expiredSession : .unconfirmed
        }
        if status == 409 && refusal.error == "Conflit" {
            return .rejected("Une demande est peut-être déjà ouverte. Vérifiez auprès du commerce avant de réessayer.")
        }
        return .rejected(refusal.error)
    }
}

func isGuestWaitlistUUID(_ id: String) -> Bool {
    UUID(uuidString: id)?.uuidString.lowercased() == id
}

// There is no guest readback route. Hold a confirmed or uncertain attempt for
// this account and fiche, including when the view is opened again.
struct GuestWaitlistTracker {
    struct Attempt: Equatable {
        let id: UUID
        let placeID: String
        let viewer: PublicPlaceViewer
        let draft: GuestWaitlistDraft
    }
    enum Phase: Equatable {
        case sending(Attempt)
        case outcome(GuestWaitlistDraft, GuestWaitlistOutcome)

        var draft: GuestWaitlistDraft {
            switch self {
            case .sending(let attempt): return attempt.draft
            case .outcome(let draft, _): return draft
            }
        }
        var blocksSubmission: Bool {
            if case .outcome(_, .rejected) = self { return false }
            return true
        }
    }

    private var owner: PublicPlaceViewer?
    private var phases: [String: Phase] = [:]

    func phase(_ placeID: String, viewer: PublicPlaceViewer) -> Phase? {
        owner == viewer ? phases[placeID] : nil
    }

    mutating func begin(_ placeID: String, viewer: PublicPlaceViewer, draft: GuestWaitlistDraft) -> Attempt? {
        guard viewer.token != nil, isGuestWaitlistUUID(placeID), draft.complete else { return nil }
        if owner != viewer { owner = viewer; phases.removeAll() }
        guard phase(placeID, viewer: viewer)?.blocksSubmission != true else { return nil }
        let attempt = Attempt(id: UUID(), placeID: placeID, viewer: viewer, draft: draft)
        phases[placeID] = .sending(attempt)
        return attempt
    }

    @discardableResult mutating func finish(_ attempt: Attempt, viewer: PublicPlaceViewer, outcome: GuestWaitlistOutcome) -> Bool {
        guard attempt.viewer == viewer, phase(attempt.placeID, viewer: viewer) == .sending(attempt) else { return false }
        phases[attempt.placeID] = .outcome(attempt.draft, outcome)
        return true
    }
}

@MainActor
func submitGuestWaitlist(
    viewer: PublicPlaceViewer,
    currentViewer: () -> PublicPlaceViewer,
    clearSession: () throws -> Void,
    post: (String) async throws -> GuestWaitlistOutcome
) async -> GuestWaitlistOutcome {
    guard currentViewer() == viewer, let token = viewer.token, !Task.isCancelled else { return .unconfirmed }
    do {
        let outcome = try await post(token)
        guard currentViewer() == viewer else { return .unconfirmed }
        if outcome == .expiredSession {
            do { try clearSession() }
            catch { return .rejected(error.localizedDescription) }
        }
        return outcome
    } catch {
        // Failure to receive a reply does not prove nothing was written.
        return .unconfirmed
    }
}
