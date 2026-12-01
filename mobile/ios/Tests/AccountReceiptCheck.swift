import Foundation

private enum FixtureFailure: Error {
    case assertion(String)
    case storageUnavailable
}

private func check(_ condition: @autoclosure () -> Bool, _ label: String) throws {
    guard condition() else { throw FixtureFailure.assertion(label) }
}

private func opaqueFixture(_ byte: UInt8) -> String {
    Data(repeating: byte, count: 32).base64EncodedString()
        .replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_")
        .replacingOccurrences(of: "=", with: "")
}

private func checkUnconfirmed(_ gate: AccountReceiptGate, _ label: String) throws {
    guard case .unconfirmed? = gate.pending else { throw FixtureFailure.assertion(label) }
}

private func checkCode(_ gate: AccountReceiptGate, _ expected: String, _ label: String) throws {
    guard case let .confirmed(receipt)? = gate.pending, receipt.code == expected else {
        throw FixtureFailure.assertion(label)
    }
}

@main
struct AccountReceiptCheck {
    static func main() throws {
        let handle = "qmaps-fixture"
        let token = opaqueFixture(7)
        let receiptCode = opaqueFixture(9)
        let replacementToken = opaqueFixture(31)
        let replacementCode = opaqueFixture(44)
        let wrongToken = String(repeating: "a", count: 42) + "+"
        let wrongCode = String(repeating: "a", count: 42) + "="
        let validLogin = AccountResult(token: token, handle: handle, recovery_code: nil)
        let validReceipt = AccountResult(token: token, handle: handle, recovery_code: receiptCode)

        var login = AccountReceiptGate()
        var loginWrites: [String] = []
        let current = try login.receive(validLogin, action: .login, handle: handle) { loginWrites.append($0) }
        try check(current == handle && loginWrites == [token] && login.pending == nil,
                  "validated login persists just its session")
        let notAReceipt = try login.acknowledge { loginWrites.append($0) }
        try check(notAReceipt == nil && loginWrites == [token], "login does not create a receipt to acknowledge")

        for invalid in [
            AccountResult(token: token, handle: "wrong-fixture", recovery_code: nil),
            AccountResult(token: wrongToken, handle: handle, recovery_code: nil),
            AccountResult(token: String(token.dropLast()), handle: handle, recovery_code: nil),
        ] {
            var gate = AccountReceiptGate()
            var writes = 0
            let connected = try? gate.receive(invalid, action: .login, handle: handle) { _ in writes += 1 }
            try check(connected == nil && writes == 0 && gate.pending == nil,
                      "unvalidated login cannot set a session or a one-time receipt")
        }

        for action: AccountAction in [.register, .recover] {
            var gate = AccountReceiptGate()
            var writes: [String] = []
            let connected = try gate.receive(validReceipt, action: action, handle: handle) { writes.append($0) }
            try check(connected == nil && writes.isEmpty, "a one-time result is not an acknowledged session")
            try checkCode(gate, receiptCode, "valid receipt keeps the one-time code for the user")

            // A second callback or closing the wrong screen cannot replace the only displayed receipt.
            let late = AccountResult(token: replacementToken, handle: handle, recovery_code: replacementCode)
            let repeated = try? gate.receive(late, action: action, handle: handle) { writes.append($0) }
            try check(repeated == nil && writes.isEmpty, "unacknowledged receipt blocks late success")
            gate.returnToLogin()
            try checkCode(gate, receiptCode, "return from a confirmed receipt must not erase its code")
            let replacedByError = gate.recordFailure(action: action, error: URLError(.networkConnectionLost))
            try check(!replacedByError, "late transport error cannot replace confirmed receipt")
            try checkCode(gate, receiptCode, "confirmed receipt survives a late error")

            var attempted: [String] = []
            do {
                _ = try gate.acknowledge { selected in
                    attempted.append(selected)
                    throw FixtureFailure.storageUnavailable
                }
                throw FixtureFailure.assertion("a failed secure store must not acknowledge a receipt")
            } catch FixtureFailure.storageUnavailable {
                try check(attempted == [token] && writes.isEmpty, "failed ack tries the matching session only")
                try checkCode(gate, receiptCode, "failed secure store keeps authentic one-time code")
            }

            let confirmed = try gate.acknowledge { writes.append($0) }
            try check(confirmed == handle && writes == [token] && gate.pending == nil,
                      "successful ack writes session and clears code")
            let duplicateAck = try gate.acknowledge { writes.append($0) }
            try check(duplicateAck == nil && writes == [token], "repeated ack cannot persist again")
        }

        for action: AccountAction in [.register, .recover] {
            for invalid in [
                AccountResult(token: token, handle: "wrong-fixture", recovery_code: receiptCode),
                AccountResult(token: wrongToken, handle: handle, recovery_code: receiptCode),
                AccountResult(token: token, handle: handle, recovery_code: nil),
                AccountResult(token: token, handle: handle, recovery_code: String(receiptCode.dropLast())),
                AccountResult(token: token, handle: handle, recovery_code: wrongCode),
            ] {
                var gate = AccountReceiptGate()
                var writes = 0
                let result = try? gate.receive(invalid, action: action, handle: handle) { _ in writes += 1 }
                try check(result == nil && writes == 0, "malformed one-time success cannot persist a session")
                try checkUnconfirmed(gate, "malformed one-time success needs explicit recovery guidance")
                let noCode = try gate.acknowledge { _ in writes += 1 }
                try check(noCode == nil && writes == 0, "unconfirmed result cannot be acknowledged as valid")
                try checkUnconfirmed(gate, "unconfirmed receipt stays visible until deliberate exit")
                gate.returnToLogin()
                try check(gate.pending == nil, "the user can leave an unconfirmed receipt for login")
            }
        }

        let verifiedRefusals = [
            APIHTTPError(status: 400, message: "Formulaire invalide", isJSON: true),
            APIHTTPError(status: 401, message: "Refus de récupération", isJSON: true),
            APIHTTPError(status: 409, message: "Identifiant indisponible", isJSON: true),
            APIHTTPError(status: 429, message: "Réessayez plus tard", isJSON: true),
        ]
        let uncertain: [Error] = [
            URLError(.timedOut), CancellationError(),
            APIHTTPError(status: 409, message: "Conflit", isJSON: false),
            APIHTTPError(status: 400, message: nil, isJSON: true),
            APIHTTPError(status: 503, message: "Indisponible", isJSON: true),
        ]
        for action: AccountAction in [.register, .recover] {
            for refused in verifiedRefusals {
                var gate = AccountReceiptGate()
                let recorded = gate.recordFailure(action: action, error: refused)
                try check(!recorded && gate.pending == nil, "verified JSON 4xx is an ordinary refusal")
            }
            for failure in uncertain {
                var gate = AccountReceiptGate()
                let recorded = gate.recordFailure(action: action, error: failure)
                try check(recorded, "uncertain one-time operation requires explicit recovery guidance")
                try checkUnconfirmed(gate, "uncertain one-time operation cannot offer a code")
                gate.returnToLogin()
                try check(gate.pending == nil, "uncertain operation can return to login")
            }
        }
        var uncertainLogin = AccountReceiptGate()
        let recorded = uncertainLogin.recordFailure(action: .login, error: URLError(.timedOut))
        try check(!recorded && uncertainLogin.pending == nil, "ordinary login transport failure is not a one-time receipt")

        print("iOS account receipt verified: refusal, uncertainty, one-time acknowledgement and secure-store retry")
    }
}
