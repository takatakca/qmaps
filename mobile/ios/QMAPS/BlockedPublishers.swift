import Foundation

struct BlockedPublisher: Identifiable, Decodable, Equatable { let id, label: String }

struct BlockedPublisherList {
    enum Phase: Equatable {
        case signIn, loading, ready([BlockedPublisher]), unavailable
    }

    struct Request: Equatable {
        let viewer: PublicPlaceViewer
        let ticket: UUID
    }

    private var active: Request?
    private var phase = Phase.signIn

    // Never display a previous viewer's private rows, even before a new read starts.
    func visible(to viewer: PublicPlaceViewer) -> Phase {
        guard viewer.token != nil else { return .signIn }
        return active?.viewer == viewer ? phase : .loading
    }

    mutating func begin(for viewer: PublicPlaceViewer) -> Request? {
        guard viewer.token != nil else {
            active = nil
            phase = .signIn
            return nil
        }
        let request = Request(viewer: viewer, ticket: UUID())
        active = request
        phase = .loading
        return request
    }

    func matches(_ request: Request, currentViewer: PublicPlaceViewer) -> Bool {
        request == active && request.viewer == currentViewer
    }

    func contains(_ id: String, viewer: PublicPlaceViewer) -> Bool {
        guard case .ready(let rows) = visible(to: viewer) else { return false }
        return rows.contains(where: { $0.id == id })
    }

    @discardableResult mutating func finish(_ request: Request, currentViewer: PublicPlaceViewer,
                                            rows: [BlockedPublisher]?) -> Bool {
        guard matches(request, currentViewer: currentViewer), phase == .loading else { return false }
        phase = rows.map(Phase.ready) ?? .unavailable
        return true
    }
}
