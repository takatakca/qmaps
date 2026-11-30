import Foundation
#if canImport(Security)
import Security
#endif

private enum CheckFailure: Error { case assertion(String), vaultUnavailable }
private let expired = APIHTTPError(status: 401, message: "Session expirée", isJSON: true)
private let invalid = APIHTTPError(status: 401, message: "Session invalide", isJSON: true)

private func check(_ condition: @autoclosure () -> Bool, _ label: String) throws {
    guard condition() else { throw CheckFailure.assertion(label) }
}

@MainActor
private final class Fixture {
    var viewer: PublicPlaceViewer
    var requests: [String?] = []
    var clears = 0
    var clearFailure = false

    init(_ token: String?) { viewer = PublicPlaceViewer(token: token, revision: 0) }

    func change(_ token: String?) {
        viewer = PublicPlaceViewer(token: token, revision: viewer.revision + 1)
    }

    func read(_ reply: (String?) throws -> String) async throws -> PublicPlaceReadResult<String> {
        try await readPublicPlace(currentViewer: { self.viewer }, clearSession: {
            if self.clearFailure { throw CheckFailure.vaultUnavailable }
            self.clears += 1
            self.change(nil)
        }) { token in
            self.requests.append(token)
            return try reply(token)
        }
    }
}

@main
struct PublicPlaceReadCheck {
    @MainActor
    static func main() async throws {
        #if canImport(Security)
        try checkKeychainDeletion()
        #endif
        for failure in [expired, invalid] {
            let stale = Fixture("expired-account")
            let result = try await stale.read { token in
                if token != nil { throw failure }
                return "Fiche publique"
            }
            try check(stale.requests == ["expired-account", nil] && stale.clears == 1, "one guest retry")
            try check(result.value == "Fiche publique" && result.viewer == stale.viewer &&
                      stale.viewer.token == nil, "guest result carries the current viewer")
        }

        let active = Fixture("active-account")
        let same = try await active.read { _ in "Fiche publique" }
        try check(active.requests == ["active-account"] && active.clears == 0 &&
                  same.viewer == active.viewer, "normal detail keeps the bearer")

        let guest = Fixture(nil)
        do {
            _ = try await guest.read { _ in throw expired }
            throw CheckFailure.assertion("guest 401 must stay an error")
        } catch is APIHTTPError {
            try check(guest.requests == [nil] && guest.clears == 0, "guest is never retried")
        }

        let retryFailure = Fixture("expired-account")
        do {
            _ = try await retryFailure.read { _ in throw expired }
            throw CheckFailure.assertion("second 401 must stay an error")
        } catch is APIHTTPError {
            try check(retryFailure.requests == ["expired-account", nil] && retryFailure.clears == 1,
                      "guest retry is not recursive")
        }

        let rejected = [
            APIHTTPError(status: 401, message: "Session expirée", isJSON: false),
            APIHTTPError(status: 401, message: "Connexion requise", isJSON: true),
            APIHTTPError(status: 403, message: "Session expirée", isJSON: true),
            APIHTTPError(status: 404, message: "Introuvable", isJSON: true),
            APIHTTPError(status: 500, message: nil, isJSON: true),
        ]
        for failure in rejected {
            let viewer = Fixture("original")
            do {
                _ = try await viewer.read { _ in throw failure }
                throw CheckFailure.assertion("unrelated HTTP failure must stay an error")
            } catch is APIHTTPError {
                try check(viewer.requests == ["original"] && viewer.clears == 0 &&
                          viewer.viewer.token == "original", "unrelated status must not clear or retry")
            }
        }

        let failedClear = Fixture("expired-account")
        failedClear.clearFailure = true
        do {
            _ = try await failedClear.read { _ in throw expired }
            throw CheckFailure.assertion("secure-storage failure must stay an error")
        } catch CheckFailure.vaultUnavailable {
            try check(failedClear.requests == ["expired-account"] && failedClear.clears == 0 &&
                      failedClear.viewer == PublicPlaceViewer(token: "expired-account", revision: 0),
                      "failed token clear prevents retry")
        }

        for failed in [false, true] {
            let switching = Fixture("old")
            do {
                _ = try await switching.read { _ in
                    switching.change("new")
                    if failed { throw expired }
                    return "Fiche de l’ancien compte"
                }
                throw CheckFailure.assertion("old account result escaped its scope")
            } catch is CancellationError {
                try check(switching.requests == ["old"] && switching.clears == 0 &&
                          switching.viewer.token == "new", "late response must not clear the new account")
            }
        }

        let retrySwitch = Fixture("old")
        do {
            _ = try await retrySwitch.read { token in
                if token != nil { throw expired }
                retrySwitch.change("new")
                retrySwitch.change(nil)
                return "Fiche lors d’un changement de compte"
            }
            throw CheckFailure.assertion("guest result escaped a changed viewer revision")
        } catch is CancellationError {
            try check(retrySwitch.requests == ["old", nil] && retrySwitch.clears == 1 &&
                      retrySwitch.viewer.revision == 3, "session revision detects a switch back to guest")
        }

        let cancelled = Fixture("old")
        let task = Task { @MainActor in try await cancelled.read { _ in throw expired } }
        task.cancel()
        do {
            _ = try await task.value
            throw CheckFailure.assertion("cancelled read must fail")
        } catch is CancellationError {
            try check(cancelled.requests.isEmpty && cancelled.clears == 0, "no work after cancellation")
        }
        print("iOS public detail recovery verified: typed expiry, one guest retry, errors and viewer isolation")
    }

    #if canImport(Security)
    private static func checkKeychainDeletion() throws {
        for status in [errSecSuccess, errSecItemNotFound] {
            var calls = 0
            try Vault.store(nil, delete: { _ in calls += 1; return status })
            try check(calls == 1, "successful or already missing keychain item is cleared once")
        }
        for status in [errSecInteractionNotAllowed, errSecAuthFailed] {
            do {
                try Vault.store(nil, delete: { _ in status })
                throw CheckFailure.assertion("keychain deletion failure must not report success")
            } catch APIError.failed(let message) {
                try check(message == "Trousseau indisponible", "keychain deletion keeps the storage error")
            }
        }
    }
    #endif
}
