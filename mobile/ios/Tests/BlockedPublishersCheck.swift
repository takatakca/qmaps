import Foundation

@main
struct BlockedPublishersCheck {
    static func main() {
        let a = PublicPlaceViewer(token: "fixture-viewer-a", revision: 1)
        let b = PublicPlaceViewer(token: "fixture-viewer-b", revision: 2)
        let guest = PublicPlaceViewer(token: nil, revision: 3)
        let aba = PublicPlaceViewer(token: a.token, revision: 4)
        let publisher = BlockedPublisher(id: "1a5e0000-0000-4000-8000-000000000001", label: "Nom privé A")
        var list = BlockedPublisherList()
        precondition(list.visible(to: a) == .loading && list.visible(to: guest) == .signIn)
        let failed = list.begin(for: a)!
        precondition(list.finish(failed, currentViewer: a, rows: nil))
        precondition(list.visible(to: a) == .unavailable, "Unavailable is not an empty list")
        let confirmedEmpty = list.begin(for: a)!
        precondition(list.finish(confirmedEmpty, currentViewer: a, rows: []))
        precondition(list.visible(to: a) == .ready([]))

        let before = list.begin(for: a)!
        precondition(list.finish(before, currentViewer: a, rows: [publisher]))
        precondition(list.visible(to: a) == .ready([publisher]))
        precondition(list.contains(publisher.id, viewer: a))
        precondition(list.visible(to: b) == .loading && list.visible(to: aba) == .loading)
        precondition(list.visible(to: guest) == .signIn && !list.contains(publisher.id, viewer: guest))
        precondition(!list.contains(publisher.id, viewer: b), "Before reloading, another account must not see old labels")
        precondition(!list.contains(publisher.id, viewer: aba), "The same bearer string is insufficient")

        let deleting = list.begin(for: a)!
        precondition(list.visible(to: a) == .loading && !list.contains(publisher.id, viewer: a))
        precondition(!list.finish(deleting, currentViewer: guest, rows: [publisher]))
        precondition(list.visible(to: guest) == .signIn, "Expiry hides labels synchronously")
        precondition(list.begin(for: guest) == nil)
        let oldRead = list.begin(for: a)!
        let newerRead = list.begin(for: b)!
        precondition(!list.finish(oldRead, currentViewer: b, rows: [publisher]))
        precondition(!list.finish(oldRead, currentViewer: a, rows: [publisher]))
        precondition(list.finish(newerRead, currentViewer: b, rows: nil))
        precondition(list.visible(to: b) == .unavailable && !list.contains(publisher.id, viewer: b))
        let retryRead = list.begin(for: b)!
        precondition(!list.finish(newerRead, currentViewer: b, rows: [publisher]))
        precondition(list.finish(retryRead, currentViewer: b, rows: []))
        precondition(list.visible(to: b) == .ready([]))
        print("iOS blocked publishers hidden on expiry, viewer switch, ABA and stale replies; failure and confirmed empty distinct")
    }
}
