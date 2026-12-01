import Foundation

protocol MerchantWriteDraft: Equatable {
    var complete: Bool { get }
    var body: [String: String] { get }
}

// The request and receipt use the same immutable String.trim() snapshot.
private let merchantServerWhitespace = CharacterSet(charactersIn:
    "\u{9}\u{A}\u{B}\u{C}\u{D}\u{20}\u{A0}\u{1680}\u{2000}\u{2001}\u{2002}\u{2003}\u{2004}\u{2005}\u{2006}\u{2007}\u{2008}\u{2009}\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}")

struct MerchantPlaceDraft: MerchantWriteDraft {
    let name, city, address: String
    init(name: String, city: String, address: String) {
        self.name = name.trimmingCharacters(in: merchantServerWhitespace)
        self.city = city.trimmingCharacters(in: merchantServerWhitespace)
        self.address = address.trimmingCharacters(in: merchantServerWhitespace)
    }
    var complete: Bool { !name.isEmpty && !city.isEmpty && !address.isEmpty }
    var body: [String: String] { ["name": name, "city": city, "address": address] }
}

struct MerchantNewsDraft: MerchantWriteDraft {
    let title, text: String
    init(title: String, text: String) {
        self.title = title.trimmingCharacters(in: merchantServerWhitespace)
        self.text = text.trimmingCharacters(in: merchantServerWhitespace)
    }
    var complete: Bool { !title.isEmpty && !text.isEmpty }
    var body: [String: String] { ["title": title, "body": text] }
}

protocol MerchantWriteReceipt: Decodable, Equatable { var id: String { get } }
struct MerchantPlaceReceipt: MerchantWriteReceipt { let id, name, city: String }
struct MerchantNewsReceipt: MerchantWriteReceipt { let id, title: String }

func isMerchantReceiptID(_ value: String) -> Bool {
    UUID(uuidString: value)?.uuidString.lowercased() == value
}

private struct MerchantWriteRefusal: Decodable { let error: String }

private func merchantResponseIsJSON(_ contentType: String?) -> Bool {
    contentType?.split(separator: ";", maxSplits: 1, omittingEmptySubsequences: false).first?
        .trimmingCharacters(in: .whitespaces).lowercased() == "application/json"
}

struct Story: Identifiable, Decodable { let id, title, body: String }

// Only a complete feed for the original viewer can unlock manual continuation.
@MainActor
func verifyMerchantNewsFeed(
    viewer: PublicPlaceViewer,
    currentViewer: () -> PublicPlaceViewer,
    clearSession: () throws -> Void,
    get: (String) async throws -> (status: Int, contentType: String?, data: Data)
) async throws -> [Story] {
    try Task.checkCancellation()
    guard currentViewer() == viewer, let token = viewer.token else { throw CancellationError() }
    let reply = try await get(token)
    try Task.checkCancellation()
    guard currentViewer() == viewer else { throw CancellationError() }
    let isJSON = merchantResponseIsJSON(reply.contentType)
    let decoder = JSONDecoder()
    if reply.status != 200 || !isJSON {
        let message = isJSON ? (try? decoder.decode(MerchantWriteRefusal.self, from: reply.data))?.error : nil
        let error = APIHTTPError(status: reply.status, message: message, isJSON: isJSON)
        if error.rejectedSession { try clearSession() }
        throw error
    }
    let invalid = APIHTTPError(status: reply.status, message: "Réponse invalide", isJSON: true)
    guard let stories = try? decoder.decode([Story].self, from: reply.data) else { throw invalid }
    var seen = Set<String>()
    for story in stories {
        guard isMerchantReceiptID(story.id), seen.insert(story.id).inserted else { throw invalid }
    }
    return stories
}

enum MerchantWriteResponse<Receipt: MerchantWriteReceipt>: Equatable {
    case confirmed(Receipt)
    case rejected(String)
    case expiredSession
    case unconfirmed

    private static func read(status: Int, contentType: String?, data: Data,
                             matches: (Receipt) -> Bool) -> Self {
        guard merchantResponseIsJSON(contentType) else { return .unconfirmed }
        let decoder = JSONDecoder()
        if status == 201, let receipt = try? decoder.decode(Receipt.self, from: data),
           isMerchantReceiptID(receipt.id), matches(receipt) {
            return .confirmed(receipt)
        }
        if [400, 401, 403, 404, 409, 422, 429].contains(status),
           let refusal = try? decoder.decode(MerchantWriteRefusal.self, from: data),
           !refusal.error.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            if APIHTTPError(status: status, message: refusal.error, isJSON: true).rejectedSession {
                return .expiredSession
            }
            return .rejected(refusal.error)
        }
        return .unconfirmed
    }
}

typealias MerchantPlaceCreationResponse = MerchantWriteResponse<MerchantPlaceReceipt>
typealias MerchantNewsCreationResponse = MerchantWriteResponse<MerchantNewsReceipt>

extension MerchantWriteResponse where Receipt == MerchantPlaceReceipt {
    static func read(status: Int, contentType: String?, data: Data, submitted: MerchantPlaceDraft) -> Self {
        read(status: status, contentType: contentType, data: data) {
            $0.name.utf8.elementsEqual(submitted.name.utf8) && $0.city.utf8.elementsEqual(submitted.city.utf8)
        }
    }
}
extension MerchantWriteResponse where Receipt == MerchantNewsReceipt {
    static func read(status: Int, contentType: String?, data: Data, submitted: MerchantNewsDraft) -> Self {
        read(status: status, contentType: contentType, data: data) {
            $0.title.utf8.elementsEqual(submitted.title.utf8)
        }
    }
}

typealias MerchantPlaceCreationGate = MerchantWriteGate<MerchantPlaceDraft, MerchantPlaceReceipt>
typealias MerchantNewsCreationGate = MerchantWriteGate<MerchantNewsDraft, MerchantNewsReceipt>

struct MerchantWriteGate<Draft: MerchantWriteDraft, Receipt: MerchantWriteReceipt> {
    struct Attempt: Equatable {
        let id: UUID
        let viewer: PublicPlaceViewer
        let draft: Draft
    }
    enum Phase: Equatable {
        case idle
        case sending(Attempt)
        case outcome(MerchantWriteResponse<Receipt>)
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
    mutating func begin(_ draft: Draft, viewer: PublicPlaceViewer) -> Attempt? {
        guard self.viewer == viewer, viewer.token != nil, draft.complete,
              !sending, !awaitingVerification else { return nil }
        let attempt = Attempt(id: UUID(), viewer: viewer, draft: draft)
        phase = .sending(attempt)
        return attempt
    }
    mutating func finish(_ attempt: Attempt, viewer: PublicPlaceViewer,
                         response: MerchantWriteResponse<Receipt>) -> Bool {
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

// An authenticated publication is never replayed, even after a rejected session.
// Clear only the account generation to which that single POST was sent.
@MainActor
func submitMerchantWrite<Receipt: MerchantWriteReceipt>(
    viewer: PublicPlaceViewer,
    currentViewer: () -> PublicPlaceViewer,
    clearSession: () throws -> Void,
    post: (String) async throws -> MerchantWriteResponse<Receipt>
) async -> MerchantWriteResponse<Receipt> {
    guard currentViewer() == viewer, let token = viewer.token, !Task.isCancelled else {
        return .unconfirmed
    }
    do {
        let result = try await post(token)
        guard currentViewer() == viewer else { return .unconfirmed }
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
