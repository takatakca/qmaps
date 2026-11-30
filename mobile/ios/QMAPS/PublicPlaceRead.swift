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

struct PublicPlaceViewer: Equatable {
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
