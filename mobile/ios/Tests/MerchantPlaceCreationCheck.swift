import Foundation

@main
struct MerchantPlaceCreationCheck {
    @MainActor static func main() async {
        let draft = MerchantPlaceDraft(name: "  Café de recette\u{FEFF}", city: "\u{A0}Montréal\n", address: "  Adresse de recette ")
        precondition(draft.body == ["name": "Café de recette", "city": "Montréal", "address": "Adresse de recette"])
        let confirmedBody = #"{"id":"f1990000-1234-4012-8012-000000000001","name":"Café de recette","city":"Montréal"}"#
        func read(_ status: Int, _ json: String, _ mime: String? = "application/json; charset=utf-8") -> MerchantPlaceCreationResponse {
            MerchantPlaceCreationResponse.read(status: status, contentType: mime, data: Data(json.utf8), submitted: draft)
        }
        let confirmation = read(201, confirmedBody)
        guard case .confirmed(let receipt) = confirmation else { preconditionFailure("Exact 201 receipt rejected") }
        precondition(receipt.id == "f1990000-1234-4012-8012-000000000001")
        precondition(read(200, confirmedBody) == .unconfirmed)
        precondition(read(204, "") == .unconfirmed, "An empty 204 cannot confirm a new listing")
        precondition(read(201, "{}") == .unconfirmed)
        precondition(read(201, "<html>", "text/html") == .unconfirmed)
        precondition(read(201, confirmedBody, nil) == .unconfirmed)
        precondition(read(201, "[" + confirmedBody + "]") == .unconfirmed)
        precondition(read(201, confirmedBody + "false") == .unconfirmed)
        precondition(read(201, confirmedBody.replacingOccurrences(of: "f1990000", with: "F1990000")) == .unconfirmed)
        precondition(read(201, confirmedBody.replacingOccurrences(of: "f1990000", with: "not-uuid")) == .unconfirmed)
        precondition(read(201, confirmedBody.replacingOccurrences(of: "Montréal", with: "Laval")) == .unconfirmed)
        precondition(read(201, confirmedBody.replacingOccurrences(of: "Café", with: "Cafe\u{301}")) == .unconfirmed)
        precondition(read(302, confirmedBody) == .unconfirmed)
        precondition(read(503, #"{"error":"Service indisponible"}"#) == .unconfirmed)
        precondition(read(403, #"{"error":"Conditions requises"}"#) == .rejected("Conditions requises"))
        precondition(read(403, "<html>", "text/html") == .unconfirmed)
        precondition(read(400, #"{"error":" "}"#) == .unconfirmed)

        let a = PublicPlaceViewer(token: "fixture-a", revision: 1)
        let expiredA = PublicPlaceViewer(token: "fixture-a", revision: 3)
        let b = PublicPlaceViewer(token: "fixture-b", revision: 2)
        var gate = MerchantPlaceCreationGate()
        precondition(gate.useViewer(a))
        precondition(gate.begin(MerchantPlaceDraft(name: "", city: "Montréal", address: "Adresse"), viewer: a) == nil)
        let first = gate.begin(draft, viewer: a)!
        precondition(gate.begin(draft, viewer: a) == nil)
        precondition(gate.finish(first, viewer: a, response: .unconfirmed))
        precondition(gate.awaitingVerification && !gate.reviewedOwnedList)
        gate.recordOwnedRead(false, viewer: a)
        gate.continueAfterReview()
        precondition(gate.begin(draft, viewer: a) == nil)
        gate.recordOwnedRead(true, viewer: b)
        precondition(!gate.reviewedOwnedList)
        gate.recordOwnedRead(true, viewer: a)
        gate.recordOwnedRead(false, viewer: a)
        precondition(gate.reviewedOwnedList)
        gate.continueAfterReview()
        let second = gate.begin(draft, viewer: a)!
        precondition(!gate.finish(second, viewer: expiredA, response: confirmation))
        precondition(gate.useViewer(b))
        precondition(!gate.finish(second, viewer: b, response: confirmation))
        let third = gate.begin(draft, viewer: b)!
        precondition(gate.finish(third, viewer: b, response: confirmation))
        gate.recordOwnedRead(false, viewer: b)
        precondition(gate.phase == .outcome(confirmation), "Refresh failure must not erase the creation receipt")
        precondition(!gate.useViewer(b))
        precondition(gate.phase == .outcome(confirmation))
        precondition(gate.useViewer(PublicPlaceViewer(token: nil, revision: 4)))
        precondition(gate.phase == .idle)
        let expired = read(401, #"{"error":"Session expirée"}"#)
        precondition(expired == .expiredSession)
        precondition(read(401, #"{"error":"Session invalide"}"#) == .expiredSession)
        let proxy401 = read(401, #"{"error":"Session expirée"}"#, "text/html")
        let other401 = read(401, #"{"error":"Connexion requise"}"#)
        precondition(proxy401 == .unconfirmed)
        precondition(other401 == .rejected("Connexion requise"))

        // A fake or delayed 401 cannot clear another session or trigger a POST retry.
        var active = a
        var sends = 0
        var clears = 0
        func clear() {
            clears += 1
            active = PublicPlaceViewer(token: nil, revision: 4)
        }
        for fake in [proxy401, other401] {
            let result = await submitMerchantPlace(first, currentViewer: { active }, clearSession: clear) { token in
                precondition(token == a.token)
                sends += 1
                return fake
            }
            precondition(result == fake && active == a && clears == 0)
        }
        for newer in [b, expiredA] {
            active = a
            let result = await submitMerchantPlace(first, currentViewer: { active }, clearSession: clear) { token in
                precondition(token == a.token)
                sends += 1
                active = newer
                return expired
            }
            precondition(result == .unconfirmed && active == newer && clears == 0)
        }
        let skipped = await submitMerchantPlace(first, currentViewer: { active }, clearSession: clear) { _ in
            preconditionFailure("Changed viewer must not dispatch a POST")
        }
        precondition(skipped == .unconfirmed && sends == 4 && clears == 0)
        active = a
        let refused = await submitMerchantPlace(first, currentViewer: { active }, clearSession: clear) { token in
            precondition(token == a.token)
            sends += 1
            return expired
        }
        precondition(refused == .expiredSession && sends == 5 && clears == 1 && active.token == nil)

        struct VaultUnavailable: LocalizedError {
            var errorDescription: String? { "Trousseau indisponible" }
        }
        active = a
        let vaultFailed = await submitMerchantPlace(first, currentViewer: { active },
                                                   clearSession: { throw VaultUnavailable() }) { _ in
            sends += 1
            return expired
        }
        precondition(vaultFailed == .rejected("Trousseau indisponible") && active == a && sends == 6)


        print("iOS merchant place receipt, draft preservation, viewer isolation and one-shot session expiry verified")
    }
}
