import Foundation

struct MerchantPlaceDraft: Equatable {
    let name, city, address: String

    // Match String.trim() in the QMAPS publisher. The request and comparison
    // use the same normalized snapshot, never the editable fields after await.
    private static let serverWhitespace = CharacterSet(charactersIn:
        "\u{9}\u{A}\u{B}\u{C}\u{D}\u{20}\u{A0}\u{1680}\u{2000}\u{2001}\u{2002}\u{2003}\u{2004}\u{2005}\u{2006}\u{2007}\u{2008}\u{2009}\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}")
    init(name: String, city: String, address: String) {
        self.name = name.trimmingCharacters(in: Self.serverWhitespace)
        self.city = city.trimmingCharacters(in: Self.serverWhitespace)
        self.address = address.trimmingCharacters(in: Self.serverWhitespace)
    }
    var complete: Bool { !name.isEmpty && !city.isEmpty && !address.isEmpty }
    var body: [String: String] { ["name": name, "city": city, "address": address] }
}

struct MerchantPlaceReceipt: Decodable, Equatable {
    let id, name, city: String
}

enum MerchantPlaceCreationResponse: Equatable {
    case confirmed(MerchantPlaceReceipt)
    case rejected(String)
    case expiredSession
    case unconfirmed

    static func read(status: Int, contentType: String?, data: Data,
                     submitted: MerchantPlaceDraft) -> Self {
        let mediaType = contentType?.split(separator: ";", maxSplits: 1).first?
            .trimmingCharacters(in: .whitespaces).lowercased()
        guard mediaType == "application/json" else { return .unconfirmed }
        let decoder = JSONDecoder()
        if status == 201, let receipt = try? decoder.decode(MerchantPlaceReceipt.self, from: data),
           let id = UUID(uuidString: receipt.id), id.uuidString.lowercased() == receipt.id,
           receipt.name.utf8.elementsEqual(submitted.name.utf8),
           receipt.city.utf8.elementsEqual(submitted.city.utf8) {
            return .confirmed(receipt)
        }
        struct Refusal: Decodable { let error: String }
        if [400, 401, 403, 404, 409, 422, 429].contains(status),
           let refusal = try? decoder.decode(Refusal.self, from: data),
           !refusal.error.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            if APIHTTPError(status: status, message: refusal.error, isJSON: true).rejectedSession {
                return .expiredSession
            }
            return .rejected(refusal.error)
        }
        return .unconfirmed
    }
}

struct MerchantPlaceCreationGate {
    struct Attempt: Equatable {
        let id: UUID
        let viewer: PublicPlaceViewer
        let draft: MerchantPlaceDraft
    }
    enum Phase: Equatable {
        case idle
        case sending(Attempt)
        case outcome(MerchantPlaceCreationResponse)
    }
    private(set) var phase = Phase.idle
    private(set) var reviewedOwnedList = false
    private(set) var viewer: PublicPlaceViewer?

    mutating func useViewer(_ next: PublicPlaceViewer) -> Bool {
        guard viewer != next else { return false }
        viewer = next
        phase = .idle
        reviewedOwnedList = false
        return true
    }
    var sending: Bool { if case .sending = phase { return true }; return false }
    var awaitingVerification: Bool { phase == .outcome(.unconfirmed) }
    mutating func begin(_ draft: MerchantPlaceDraft, viewer: PublicPlaceViewer) -> Attempt? {
        guard self.viewer == viewer, viewer.token != nil, draft.complete,
              !sending, !awaitingVerification else { return nil }
        let attempt = Attempt(id: UUID(), viewer: viewer, draft: draft)
        phase = .sending(attempt)
        return attempt
    }
    mutating func finish(_ attempt: Attempt, viewer: PublicPlaceViewer,
                         response: MerchantPlaceCreationResponse) -> Bool {
        guard self.viewer == viewer, attempt.viewer == viewer, phase == .sending(attempt) else { return false }
        phase = .outcome(response)
        reviewedOwnedList = false
        return true
    }
    mutating func recordOwnedRead(_ success: Bool, viewer: PublicPlaceViewer) {
        if self.viewer == viewer, awaitingVerification, success { reviewedOwnedList = true }
    }
    mutating func continueAfterReview() {
        guard awaitingVerification, reviewedOwnedList else { return }
        phase = .idle
        reviewedOwnedList = false
    }
}

// An authenticated creation is never replayed, even after a rejected session.
// Clear only the account generation to which that single POST was sent.
@MainActor
func submitMerchantPlace(
    _ attempt: MerchantPlaceCreationGate.Attempt,
    currentViewer: () -> PublicPlaceViewer,
    clearSession: () throws -> Void,
    post: (String) async throws -> MerchantPlaceCreationResponse
) async -> MerchantPlaceCreationResponse {
    guard currentViewer() == attempt.viewer, let token = attempt.viewer.token, !Task.isCancelled else {
        return .unconfirmed
    }
    do {
        let result = try await post(token)
        guard currentViewer() == attempt.viewer else { return .unconfirmed }
        if result == .expiredSession {
            do { try clearSession() }
            catch { return .rejected(error.localizedDescription) }
        }
        return result
    } catch {
        // A transport failure does not prove the server never inserted it.
        return .unconfirmed
    }
}
