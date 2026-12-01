import Foundation

struct APIHTTPError: LocalizedError {
    let status: Int
    let message: String?
    let isJSON: Bool
    var errorDescription: String? { message ?? "Service indisponible" }
    var rejectedSession: Bool {
        status == 401 && isJSON && (message == "Session expirée" || message == "Session invalide")
    }
}

struct PublicPlaceViewer: Equatable, Sendable {
    let token: String?
    let revision: UInt64
}

struct PublicPlaceReadResult<Value> {
    let value: Value
    let viewer: PublicPlaceViewer
}

// Never use this helper for authenticated data or writes.
@MainActor
func readPublicPlace<Value>(
    currentViewer: () -> PublicPlaceViewer,
    clearSession: () throws -> Void,
    get: (String?) async throws -> Value
) async throws -> PublicPlaceReadResult<Value> {
    func check(_ viewer: PublicPlaceViewer) throws {
        try Task.checkCancellation()
        guard currentViewer() == viewer else { throw CancellationError() }
    }

    func read(as viewer: PublicPlaceViewer) async throws -> PublicPlaceReadResult<Value> {
        try check(viewer)
        do {
            let value = try await get(viewer.token)
            try check(viewer)
            return PublicPlaceReadResult(value: value, viewer: viewer)
        } catch {
            try check(viewer)
            throw error
        }
    }

    let viewer = currentViewer()
    do {
        return try await read(as: viewer)
    } catch let error as APIHTTPError where viewer.token != nil && error.rejectedSession {
        try check(viewer)
        try clearSession()
        let guest = currentViewer()
        guard guest.token == nil else { throw CancellationError() }
        return try await read(as: guest)
    }
}

enum PublicPlaceSupplement<Value> {
    case idle, loading, available(Value), unavailable

    var value: Value? {
        if case .available(let result) = self { return result }
        return nil
    }
    var isLoading: Bool { if case .loading = self { return true }; return false }
    var isUnavailable: Bool { if case .unavailable = self { return true }; return false }
}

@MainActor
func readPublicPlaceSupplement<Value>(
    viewer: PublicPlaceViewer,
    currentViewer: () -> PublicPlaceViewer,
    read: @MainActor () async throws -> Value,
    record: (PublicPlaceSupplement<Value>) -> Void
) async {
    func stillCurrent() -> Bool { !Task.isCancelled && currentViewer() == viewer }
    guard stillCurrent() else { return }
    record(.loading)
    do {
        let value = try await read()
        if stillCurrent() { record(.available(value)) }
    } catch {
        if stillCurrent() { record(.unavailable) }
    }
}

// A slow or unavailable news feed must not hold up independent availability.
@MainActor
func loadPublicPlaceSupplements(
    news: @escaping @MainActor @Sendable () async -> Void,
    availability: @escaping @MainActor @Sendable () async -> Void
) async {
    async let newsTask: Void = news()
    async let availabilityTask: Void = availability()
    _ = await (newsTask, availabilityTask)
}
