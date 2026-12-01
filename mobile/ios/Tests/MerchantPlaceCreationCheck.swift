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
            let result = await submitMerchantWrite(viewer: first.viewer, currentViewer: { active }, clearSession: clear) { token in
                precondition(token == a.token)
                sends += 1
                return fake
            }
            precondition(result == fake && active == a && clears == 0)
        }
        for newer in [b, expiredA] {
            active = a
            let result = await submitMerchantWrite(viewer: first.viewer, currentViewer: { active }, clearSession: clear) { token in
                precondition(token == a.token)
                sends += 1
                active = newer
                return expired
            }
            precondition(result == .unconfirmed && active == newer && clears == 0)
        }
        let skipped: MerchantPlaceCreationResponse = await submitMerchantWrite(viewer: first.viewer, currentViewer: { active }, clearSession: clear) { _ in
            preconditionFailure("Changed viewer must not dispatch a POST")
        }
        precondition(skipped == .unconfirmed && sends == 4 && clears == 0)
        active = a
        let refused = await submitMerchantWrite(viewer: first.viewer, currentViewer: { active }, clearSession: clear) { token in
            precondition(token == a.token)
            sends += 1
            return expired
        }
        precondition(refused == .expiredSession && sends == 5 && clears == 1 && active.token == nil)

        struct VaultUnavailable: LocalizedError {
            var errorDescription: String? { "Trousseau indisponible" }
        }
        active = a
        let vaultFailed = await submitMerchantWrite(viewer: first.viewer, currentViewer: { active },
                                                   clearSession: { throw VaultUnavailable() }) { _ in
            sends += 1
            return expired
        }
        precondition(vaultFailed == .rejected("Trousseau indisponible") && active == a && sends == 6)

        await verifyNews()
        await verifyNewsReadback()
        print("iOS merchant place and news receipts, draft preservation, viewer isolation and one-shot session expiry verified")
    }

    @MainActor static func verifyNews() async {
        let draft = MerchantNewsDraft(title: "  Café de décembre\u{FEFF}", text: "\u{A0}Saisie à conserver ")
        precondition(draft.body == ["title": "Café de décembre", "body": "Saisie à conserver"])
        precondition(!MerchantNewsDraft(title: "", text: draft.text).complete)
        precondition(!MerchantNewsDraft(title: draft.title, text: " \u{FEFF}").complete)
        let json = #"{"id":"f1990000-1234-4012-8012-000000000002","title":"Café de décembre"}"#
        func read(_ status: Int, _ value: String, _ mime: String? = "application/json; charset=utf-8") -> MerchantNewsCreationResponse {
            MerchantNewsCreationResponse.read(status: status, contentType: mime, data: Data(value.utf8), submitted: draft)
        }
        let confirmation = read(201, json)
        guard case .confirmed(let receipt) = confirmation else { preconditionFailure("Exact publication receipt rejected") }
        precondition(receipt.id == "f1990000-1234-4012-8012-000000000002" && receipt.title == draft.title)
        precondition(read(200, json) == .unconfirmed)
        precondition(read(204, "") == .unconfirmed)
        precondition(read(201, json, "text/html") == .unconfirmed)
        precondition(read(201, "{}") == .unconfirmed)
        precondition(read(201, #"{"id":"f1990000-1234-4012-8012-000000000002"}"#) == .unconfirmed)
        precondition(read(201, json.replacingOccurrences(of: "f1990000", with: "broken")) == .unconfirmed)
        precondition(read(201, json.replacingOccurrences(of: "Café", with: "Cafe\u{301}")) == .unconfirmed)
        precondition(read(201, json.replacingOccurrences(of: "décembre", with: "janvier")) == .unconfirmed)
        precondition(read(403, #"{"error":"Conditions requises"}"#) == .rejected("Conditions requises"))
        precondition(read(503, #"{"error":"Service indisponible"}"#) == .unconfirmed)

        let merchant = PublicPlaceViewer(token: "fixture-merchant", revision: 1)
        let other = PublicPlaceViewer(token: "fixture-other", revision: 2)
        let reconnected = PublicPlaceViewer(token: merchant.token, revision: 3)
        let guest = PublicPlaceViewer(token: nil, revision: 4)
        var current = merchant
        var sends = 0
        var clears = 0
        var gate = MerchantNewsCreationGate()
        precondition(gate.useViewer(merchant))
        let attempt = gate.begin(draft, viewer: merchant)!
        precondition(gate.begin(draft, viewer: merchant) == nil)
        func clear() { clears += 1; current = guest }
        let lost: MerchantNewsCreationResponse = await submitMerchantWrite(viewer: attempt.viewer, currentViewer: { current }, clearSession: clear) { _ in
            sends += 1
            throw URLError(.networkConnectionLost)
        }
        precondition(sends == 1 && clears == 0 && lost == .unconfirmed)
        precondition(gate.finish(attempt, viewer: current, response: lost) && gate.awaitingVerification)
        precondition(attempt.draft == draft && gate.begin(draft, viewer: current) == nil)
        gate.recordOwnedRead(false, viewer: merchant)
        gate.continueAfterReview()
        gate.recordOwnedRead(true, viewer: other)
        precondition(!gate.reviewedOwnedList && gate.begin(draft, viewer: merchant) == nil)
        gate.recordOwnedRead(true, viewer: merchant)
        precondition(gate.reviewedOwnedList && gate.begin(draft, viewer: merchant) == nil && sends == 1)
        gate.continueAfterReview()
        let manuallyConfirmed = gate.begin(draft, viewer: current)!
        precondition(gate.finish(manuallyConfirmed, viewer: current, response: confirmation))
        gate.recordOwnedRead(false, viewer: merchant)
        precondition(gate.phase == .outcome(confirmation), "A post list read must not erase the confirmed UUID")

        let expired = read(401, #"{"error":"Session expirée"}"#)
        let invalid = read(401, #"{"error":"Session invalide"}"#)
        let proxy = read(401, #"{"error":"Session expirée"}"#, "text/html")
        let generic = read(401, #"{"error":"Connexion requise"}"#)
        precondition(expired == .expiredSession && invalid == .expiredSession)
        precondition(proxy == .unconfirmed && generic == .rejected("Connexion requise"))
        for fake in [proxy, generic] {
            let result = await submitMerchantWrite(viewer: merchant, currentViewer: { current }, clearSession: clear) { _ in
                sends += 1
                return fake
            }
            precondition(result == fake && current == merchant && clears == 0)
        }
        for newer in [other, reconnected] {
            current = merchant
            let result = await submitMerchantWrite(viewer: merchant, currentViewer: { current }, clearSession: clear) { _ in
                sends += 1
                current = newer
                return expired
            }
            precondition(result == .unconfirmed && current == newer && clears == 0)
        }
        let stale: MerchantNewsCreationResponse = await submitMerchantWrite(viewer: merchant, currentViewer: { current }, clearSession: clear) { _ in
            preconditionFailure("Superseded viewer must not publish")
        }
        precondition(stale == .unconfirmed && sends == 5)
        current = merchant
        let rejected = await submitMerchantWrite(viewer: merchant, currentViewer: { current }, clearSession: clear) { token in
            precondition(token == merchant.token)
            sends += 1
            return expired
        }
        precondition(rejected == .expiredSession && current == guest && sends == 6 && clears == 1)
        precondition(gate.useViewer(other) && !gate.finish(manuallyConfirmed, viewer: other, response: confirmation))
    }
    @MainActor static func verifyNewsReadback() async {
        let merchant = PublicPlaceViewer(token: "news-origin", revision: 1)
        let reconnected = PublicPlaceViewer(token: merchant.token, revision: 2)
        let guest = PublicPlaceViewer(token: nil, revision: 3)
        var current = merchant
        var clears = 0
        var reads = 0
        @MainActor func read(_ status: Int, _ mime: String?, _ json: String,
                  switchTo: PublicPlaceViewer? = nil) async throws -> [Story] {
            try await verifyMerchantNewsFeed(viewer: merchant, currentViewer: { current }, clearSession: {
                clears += 1
                current = guest
            }) { token in
                precondition(token == merchant.token)
                reads += 1
                if let switchTo { current = switchTo }
                return (status, mime, Data(json.utf8))
            }
        }

        let draft = MerchantNewsDraft(title: "Actualité d’essai", text: "Saisie conservée")
        var gate = MerchantNewsCreationGate()
        precondition(gate.useViewer(merchant))
        let attempt = gate.begin(draft, viewer: merchant)!
        precondition(gate.finish(attempt, viewer: merchant, response: .unconfirmed))
        let exact = "application/json; charset=utf-8"
        let post = #"{"id":"f1990000-1234-4012-8012-000000000003","title":"Actualité d’essai","body":"Saisie conservée"}"#
        let failed: [(Int, String?, String)] = [
            (206, exact, "[]"), (201, exact, "[]"), (200, "text/plain", "[]"), (200, nil, "[]"),
            (302, exact, "[]"), (200, exact, "{}"), (200, exact, "[" + post + "," + post + "]"),
            (200, exact, "[" + post.replacingOccurrences(of: "f1990000", with: "invalid") + "]"),
            (401, "text/html", #"{"error":"Session expirée"}"#), (401, exact, #"{"error":"Connexion requise"}"#)
        ]
        for (status, mime, json) in failed {
            let valid = try? await read(status, mime, json)
            gate.recordOwnedRead(valid != nil, viewer: current)
            gate.continueAfterReview()
            precondition(valid == nil && gate.awaitingVerification && gate.begin(draft, viewer: merchant) == nil,
                         "An incomplete, redirected or malformed GET must not unlock the draft")
        }
        precondition(reads == failed.count && clears == 0 && current == merchant)
        let outdated = try? await read(200, exact, "[]", switchTo: reconnected)
        let skipped = try? await read(200, exact, "[]")
        precondition(outdated == nil && skipped == nil && reads == failed.count + 1)
        current = merchant
        let expiredElsewhere = try? await read(401, exact, #"{"error":"Session expirée"}"#, switchTo: reconnected)
        precondition(expiredElsewhere == nil && current == reconnected && clears == 0)

        current = merchant
        let visible = try! await read(200, exact, "[" + post + "]")
        precondition(visible.count == 1 && visible.first?.title == draft.title)
        let empty = try? await read(200, exact, "[]")
        precondition(empty?.isEmpty == true)
        gate.recordOwnedRead(empty != nil, viewer: merchant)
        precondition(gate.awaitingVerification && gate.begin(draft, viewer: merchant) == nil,
                     "A verified feed still requires a separate user acknowledgement")
        gate.continueAfterReview()
        precondition(gate.begin(draft, viewer: merchant) != nil)

        do {
            _ = try await read(401, exact, #"{"error":"Session expirée"}"#)
            preconditionFailure("An expired merchant session never verifies the feed")
        } catch let error as APIHTTPError {
            precondition(error.rejectedSession && current == guest && clears == 1)
        } catch {
            preconditionFailure("The real typed 401 must be preserved")
        }
    }

}
