import Foundation

@main
struct GuestWaitlistSubmissionCheck {
    @MainActor static func main() async {
        let place = "1a5c0000-0000-4000-8000-000000000001"
        let otherPlace = "1a5c0000-0000-4000-8000-000000000002"
        let id = "2a5c0000-0000-4000-8000-000000000001"
        let data = #"{"id":"2a5c0000-0000-4000-8000-000000000001","status":"pending"}"#
        let draft = GuestWaitlistDraft(name: " Nom de recette ", partySize: 3)
        func read(_ status: Int, _ body: String, _ mime: String? = "application/json; charset=utf-8") -> GuestWaitlistOutcome {
            GuestWaitlistOutcome.read(status: status, contentType: mime, data: Data(body.utf8))
        }
        let confirmation = read(201, data)
        precondition(confirmation == .confirmed(GuestWaitlistReceipt(id: id, status: "pending")))
        precondition(read(200, data) == .unconfirmed, "A generic HTTP success is not a waitlist receipt")
        precondition(read(204, "") == .unconfirmed)
        precondition(read(201, data, nil) == .unconfirmed)
        precondition(read(201, data, "text/html") == .unconfirmed)
        precondition(read(201, data.replacingOccurrences(of: "pending", with: "accepted")) == .unconfirmed)
        precondition(read(201, data.replacingOccurrences(of: "2a5c", with: "2A5C")) == .unconfirmed)
        precondition(read(201, data.replacingOccurrences(of: id, with: "incorrect")) == .unconfirmed)
        precondition(read(201, #"{"status":"pending"}"#) == .unconfirmed)
        precondition(read(201, #"{"id":"2a5c0000-0000-4000-8000-000000000001"}"#) == .unconfirmed)
        precondition(read(302, data) == .unconfirmed)
        precondition(read(408, #"{"error":"Temps dépassé"}"#) == .unconfirmed)
        precondition(read(503, #"{"error":"Service indisponible"}"#) == .unconfirmed)
        precondition(read(403, #"{"error":"Service désactivé"}"#) == .rejected("Service désactivé"))

        precondition(!GuestWaitlistDraft(name: " ", partySize: 3).complete)
        precondition(!GuestWaitlistDraft(name: draft.name, partySize: 31).complete)
        let encoded = try! JSONEncoder().encode(draft)
        let payload = try! JSONSerialization.jsonObject(with: encoded) as! [String: Any]
        precondition(payload["name"] as? String == draft.name
                     && payload["party_size"] as? Int == draft.partySize && payload.count == 2)

        let merchant = PublicPlaceViewer(token: "fixture-first", revision: 1)
        let alternate = PublicPlaceViewer(token: "fixture-second", revision: 2)
        let reconnected = PublicPlaceViewer(token: merchant.token, revision: 3)
        let guest = PublicPlaceViewer(token: nil, revision: 4)
        var tracker = GuestWaitlistTracker()
        precondition(tracker.begin(place, viewer: guest, draft: draft) == nil)
        precondition(tracker.begin("not-a-place", viewer: merchant, draft: draft) == nil)
        let attempt = tracker.begin(place, viewer: merchant, draft: draft)!
        precondition(tracker.phase(place, viewer: merchant)?.blocksSubmission == true)
        precondition(tracker.begin(place, viewer: merchant, draft: draft) == nil, "A second tap must not POST")

        var active = merchant
        var sends = 0
        var clears = 0
        func clear() { active = guest; clears += 1 }
        let lost = await submitGuestWaitlist(viewer: attempt.viewer, currentViewer: { active }, clearSession: clear) { token in
            precondition(token == merchant.token)
            sends += 1
            throw URLError(.networkConnectionLost)
        }
        precondition(lost == .unconfirmed && sends == 1)
        precondition(tracker.finish(attempt, viewer: active, outcome: lost))
        precondition(tracker.phase(place, viewer: merchant) == .outcome(draft, .unconfirmed))
        precondition(tracker.begin(place, viewer: merchant, draft: draft) == nil,
                     "A lost receipt must not lead to a second submission")
        precondition(tracker.phase(place, viewer: alternate) == nil)
        let different = tracker.begin(otherPlace, viewer: merchant, draft: draft)!
        precondition(tracker.finish(different, viewer: merchant, outcome: confirmation))
        precondition(tracker.phase(otherPlace, viewer: merchant) == .outcome(draft, confirmation))
        precondition(tracker.begin(otherPlace, viewer: merchant, draft: draft) == nil)
        let newSession = tracker.begin(place, viewer: alternate, draft: draft)!
        precondition(!tracker.finish(attempt, viewer: alternate, outcome: confirmation))
        precondition(tracker.phase(otherPlace, viewer: alternate) == nil)
        precondition(tracker.finish(newSession, viewer: alternate, outcome: .rejected("Service indisponible")))
        precondition(tracker.begin(place, viewer: alternate, draft: draft) != nil)

        let expired = read(401, #"{"error":"Session expirée"}"#)
        let fake = read(401, #"{"error":"Session expirée"}"#, "text/html")
        let generic = read(401, #"{"error":"Connexion requise"}"#)
        precondition(expired == .expiredSession && fake == .unconfirmed && generic == .unconfirmed)
        for rejection in [fake, generic] {
            let result = await submitGuestWaitlist(viewer: merchant, currentViewer: { active }, clearSession: clear) { _ in
                sends += 1
                return rejection
            }
            precondition(result == rejection && active == merchant && clears == 0)
        }
        for next in [alternate, reconnected] {
            active = merchant
            let result = await submitGuestWaitlist(viewer: merchant, currentViewer: { active }, clearSession: clear) { _ in
                sends += 1
                active = next
                return expired
            }
            precondition(result == .unconfirmed && active == next && clears == 0)
        }
        let skipped = await submitGuestWaitlist(viewer: merchant, currentViewer: { active }, clearSession: clear) { _ in
            preconditionFailure("Superseded viewer sent a POST")
        }
        precondition(skipped == .unconfirmed && sends == 5)
        active = merchant
        let refusal = await submitGuestWaitlist(viewer: merchant, currentViewer: { active }, clearSession: clear) { token in
            precondition(token == merchant.token)
            sends += 1
            return expired
        }
        precondition(refusal == .expiredSession && active == guest && clears == 1 && sends == 6)
        print("iOS waitlist exact 201 pending, retained drafts, single submission and viewer isolation verified")
    }
}
