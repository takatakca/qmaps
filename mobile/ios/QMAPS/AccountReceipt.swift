import Foundation

enum AccountAction: String {
    case login, register, recover
}

struct AccountResult: Decodable {
    let token, handle: String
    let recovery_code: String?
}

enum AccountReceiptError: LocalizedError {
    case unconfirmedLogin

    var errorDescription: String? { "La connexion n’a pas pu être confirmée." }
}

struct AccountReceiptGate {
    struct RecoveryReceipt {
        let code: String
        fileprivate let token, handle: String
    }

    enum Pending {
        case confirmed(RecoveryReceipt)
        case unconfirmed
    }

    private(set) var pending: Pending?

    mutating func receive(_ result: AccountResult, action: AccountAction, handle: String,
                          store: (String) throws -> Void) throws -> String? {
        guard pending == nil else { return nil }
        let expectedHandle = handle.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard Self.validCredential(result.token), Self.validHandle(expectedHandle), result.handle == expectedHandle else {
            if action == .login { throw AccountReceiptError.unconfirmedLogin }
            pending = .unconfirmed
            return nil
        }
        if action == .login {
            try store(result.token)
            return result.handle
        }
        guard let code = result.recovery_code, Self.validCredential(code) else {
            pending = .unconfirmed
            return nil
        }
        pending = .confirmed(RecoveryReceipt(code: code, token: result.token, handle: result.handle))
        return nil
    }

    mutating func recordFailure(action: AccountAction, error: Error) -> Bool {
        guard action != .login, pending == nil else { return false }
        if let refusal = error as? APIHTTPError, (400..<500).contains(refusal.status), refusal.isJSON,
           let message = refusal.message, !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return false
        }
        // A dropped or undecodable reply may follow a committed account change.
        pending = .unconfirmed
        return true
    }

    mutating func acknowledge(store: (String) throws -> Void) throws -> String? {
        guard case .confirmed(let receipt) = pending else { return nil }
        try store(receipt.token)
        pending = nil
        return receipt.handle
    }

    mutating func returnToLogin() {
        if case .unconfirmed = pending { pending = nil }
    }

    private static func validHandle(_ value: String) -> Bool {
        let bytes = value.utf8
        guard (3...40).contains(bytes.count), let first = bytes.first, alphanumeric(first) else { return false }
        return bytes.dropFirst().allSatisfy { alphanumeric($0) || $0 == 45 || $0 == 95 }
    }

    private static func validCredential(_ value: String) -> Bool {
        value.utf8.count == 43 && value.utf8.allSatisfy { byte in
            alphanumeric(byte) || (65...90).contains(byte) || byte == 45 || byte == 95
        }
    }

    private static func alphanumeric(_ byte: UInt8) -> Bool {
        (48...57).contains(byte) || (97...122).contains(byte)
    }
}
