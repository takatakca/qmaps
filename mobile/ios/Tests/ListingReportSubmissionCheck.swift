import Foundation

@main
struct ListingReportSubmissionCheck {
    @MainActor static func main() async {
        func read(_ status: Int, _ payload: String = "", _ mime: String? = "application/json",
                  declaresBody: Bool = false) -> ListingReportOutcome {
            ListingReportOutcome.read(status: status, contentType: mime, data: Data(payload.utf8), declaresBody: declaresBody)
        }
        let success = read(204)
        precondition(success == .confirmed && read(204, "", nil) == .confirmed)
        precondition(read(200) == .unconfirmed, "Any 2xx is not a report receipt")
        precondition(read(201) == .unconfirmed && read(202) == .unconfirmed)
        precondition(read(204, "{}") == .unconfirmed && read(204, declaresBody: true) == .unconfirmed)
        precondition(read(302) == .unconfirmed && read(408) == .unconfirmed && read(503) == .unconfirmed)
        precondition(read(404, #"{"error":"Signalement indisponible"}"#) == .rejected("Signalement indisponible"))
        let expiry = read(401, #"{"error":"Session expirée"}"#, "application/json; charset=utf-8")
        let fakes = [read(401, #"{"error":"Connexion requise"}"#), read(401, #"{"error":"Session expirée"}"#, "text/html")]
        precondition(expiry == .expiredSession && fakes.allSatisfy { $0 == .unconfirmed })

        let place = "1a5d0000-0000-4000-8000-000000000001"
        let business = ListingReportTracker.Key(placeID: place, subject: .business)
        let publisher = ListingReportTracker.Key(placeID: place, subject: .user)
        let draft = ListingReportDraft(subject: .business, details: " Motif synthétique ")
        let otherDraft = ListingReportDraft(subject: .user, details: " Éditeur synthétique ")
        precondition(!ListingReportDraft(subject: .business, details: " a ").valid)
        precondition(!ListingReportDraft(subject: .user, details: String(repeating: "a", count: 1001)).valid)
        for body in [draft, otherDraft] {
            let encoded = try! JSONEncoder().encode(body)
            let payload = try! JSONSerialization.jsonObject(with: encoded) as! [String: String]
            precondition(payload == ["subject": body.subject.rawValue, "details": body.details])
        }

        let viewer = PublicPlaceViewer(token: "fixture-origin", revision: 1)
        let otherViewer = PublicPlaceViewer(token: "fixture-newer", revision: 2)
        let sameTokenNewViewer = PublicPlaceViewer(token: viewer.token, revision: 3)
        let guest = PublicPlaceViewer(token: nil, revision: 4)
        var active = viewer
        var requests = 0
        var clears = 0
        func clear() { clears += 1; active = guest }

        var tracker = ListingReportTracker()
        precondition(tracker.begin(business, viewer: guest, draft: draft) == nil)
        precondition(tracker.begin(publisher, viewer: viewer, draft: draft) == nil)
        let first = tracker.begin(business, viewer: viewer, draft: draft)!
        precondition(tracker.begin(business, viewer: viewer, draft: draft) == nil)
        let lost = await submitListingReport(viewer: viewer, currentViewer: { active }, clearSession: clear) { bearer in
            precondition(bearer == viewer.token)
            requests += 1
            throw URLError(.networkConnectionLost)
        }
        precondition(lost == .unconfirmed && requests == 1)
        precondition(tracker.finish(first, viewer: active, outcome: lost))
        precondition(tracker.phase(business, viewer: viewer) == .uncertain(draft))
        tracker.reopenConfirmed(business, viewer: viewer)
        precondition(tracker.begin(business, viewer: viewer, draft: draft) == nil, "Reopening must not replay an unknown report")

        let second = tracker.begin(publisher, viewer: viewer, draft: otherDraft)!
        precondition(tracker.finish(second, viewer: viewer, outcome: .rejected("Signalement indisponible")))
        precondition(tracker.phase(publisher, viewer: viewer)?.draft == otherDraft)
        let retry = tracker.begin(publisher, viewer: viewer, draft: otherDraft)!
        precondition(tracker.finish(retry, viewer: viewer, outcome: success))
        precondition(tracker.phase(publisher, viewer: viewer) == .confirmed)
        precondition(tracker.phase(publisher, viewer: viewer)?.draft == nil, "Do not keep already accepted private text")
        tracker.reopenConfirmed(publisher, viewer: viewer)
        precondition(tracker.phase(publisher, viewer: viewer) == nil)
        precondition(tracker.phase(business, viewer: otherViewer) == nil)
        precondition(!tracker.finish(first, viewer: otherViewer, outcome: success))

        for fake in fakes {
            let reply = await submitListingReport(viewer: viewer, currentViewer: { active }, clearSession: clear) { _ in
                requests += 1
                return fake
            }
            precondition(reply == .unconfirmed && clears == 0 && active == viewer)
        }
        for next in [otherViewer, sameTokenNewViewer] {
            active = viewer
            let reply = await submitListingReport(viewer: viewer, currentViewer: { active }, clearSession: clear) { _ in
                requests += 1
                active = next
                return expiry
            }
            precondition(reply == .unconfirmed && clears == 0 && active == next)
        }
        let skipped = await submitListingReport(viewer: viewer, currentViewer: { active }, clearSession: clear) { _ in
            preconditionFailure("A superseded viewer attempted a POST")
        }
        precondition(skipped == .unconfirmed && requests == 5)
        active = viewer
        let refused = await submitListingReport(viewer: viewer, currentViewer: { active }, clearSession: clear) { _ in
            requests += 1
            return expiry
        }
        precondition(refused == .expiredSession && active == guest && clears == 1 && requests == 6)
        print("iOS bodyless 204 report receipt, draft retention, no replay, and viewer-generation isolation verified")
    }
}
