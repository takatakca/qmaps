import SwiftUI

@MainActor
struct PlacesView: View {
    var saved = false
    var body: some View {
        if saved { SavedPlacesView() } else { DirectoryPlacesView() }
    }
}

@MainActor
private func placeLink(_ place: Place) -> some View {
    NavigationLink { PlaceView(place: place) } label: {
        VStack(alignment: .leading, spacing: 6) {
            Text(place.name).font(.headline)
            Text(place.city).foregroundStyle(.secondary)
        }
    }
}

@MainActor
private struct DirectoryPlacesView: View {
    private enum Phase: Equatable { case ready, loading, firstFailure, moreFailure, restart }

    @EnvironmentObject var session: Session
    @State private var pages = DirectoryPages()
    @State private var search = ""
    @State private var city = ""
    @State private var applied: DirectoryFilters?
    @State private var viewer: String?
    @State private var generation = 0
    @State private var work: Task<Void, Never>?
    @State private var phase: Phase = .ready
    @State private var message = ""

    var body: some View {
        List {
            Section {
                TextField("Nom du commerce", text: $search)
                TextField("Ville", text: $city).textContentType(.addressCity)
                Button("Rechercher") { start(typedFilters) }
            }.onSubmit { start(typedFilters) }
            if phase == .loading { ProgressView() }
            if !message.isEmpty { Text(message).foregroundStyle(.secondary) }
            if viewer == session.token {
                ForEach(pages.items) { placeLink($0) }
                switch phase {
                case .ready:
                    if pages.next != nil { Button("Voir plus", action: more) }
                case .firstFailure:
                    Button("Réessayer", action: restart)
                case .moreFailure:
                    Button("Réessayer", action: more)
                case .restart:
                    Button("Relancer la recherche", action: restart)
                case .loading:
                    EmptyView()
                }
            }
        }
        .navigationTitle("QMAPS")
        .onAppear {
            if applied == nil { start(typedFilters) }
            else if viewer != session.token { invalidateViewer() }
        }
        .onChange(of: session.token) { _, _ in
            if viewer != session.token { invalidateViewer() }
        }
        .refreshable { await refresh() }
    }

    private var typedFilters: DirectoryFilters { DirectoryFilters(name: search, city: city) }

    private func restart() { start(applied ?? typedFilters) }

    private func refresh() async {
        restart()
        await work?.value
    }

    private func start(_ filters: DirectoryFilters) {
        work?.cancel()
        work = nil
        generation += 1
        applied = filters
        viewer = session.token
        pages = DirectoryPages()
        guard filters.isValid else {
            message = "Le nom du commerce est limité à 150 caractères et la ville à 120 caractères."
            phase = .ready
            return
        }
        request(filters, after: nil)
    }

    private func more() {
        guard phase == .ready || phase == .moreFailure, let filters = applied,
              let cursor = pages.next, viewer == session.token else { return }
        request(filters, after: cursor)
    }

    private func request(_ filters: DirectoryFilters, after: String?) {
        generation += 1
        let ticket = generation
        let expectedViewer = viewer
        phase = .loading
        message = ""
        work = Task {
            guard ticket == generation, expectedViewer == session.token, !Task.isCancelled else { return }
            do {
                let reply = try await session.directoryPage(filters, after: after)
                guard ticket == generation, expectedViewer == session.token, !Task.isCancelled else { return }
                switch reply {
                case .page(let page): try pages.append(page)
                case .legacy(let rows): pages.replaceWithLegacy(rows)
                }
                phase = .ready
                if pages.legacyCapped {
                    message = "Les 100 premiers résultats sont affichés. Affinez la recherche pour trouver un commerce précis."
                } else if pages.items.isEmpty {
                    message = pages.next == nil ? "Aucun commerce." : "Aucun commerce sur cette page."
                }
            } catch {
                guard ticket == generation, !Task.isCancelled else { return }
                let status = (error as? APIHTTPError)?.status
                if expectedViewer != session.token || (after != nil && (status == 401 || status == 409)) {
                    invalidateViewer()
                } else if error is DirectoryPageError {
                    phase = .restart
                    message = "La suite des résultats est indisponible."
                } else {
                    phase = after == nil ? .firstFailure : .moreFailure
                    message = error is DecodingError ? "Réponse de l’annuaire invalide." : error.localizedDescription
                }
            }
        }
    }

    private func invalidateViewer() {
        work?.cancel()
        work = nil
        generation += 1
        viewer = session.token
        pages = DirectoryPages()
        phase = .restart
        message = "La recherche a expiré."
    }
}

@MainActor
private struct SavedPlacesView: View {
    @EnvironmentObject var session: Session
    @State private var list: [Place] = []
    @State private var latestRequest = 0
    @State private var message = ""
    @State private var busy = false
    var body: some View {
        List {
            if busy { ProgressView() }
            if !message.isEmpty { Text(message).foregroundStyle(.secondary) }
            ForEach(list) { placeLink($0) }
        }
        .navigationTitle("Mes favoris")
        .onAppear { Task { await load() } }
        .onChange(of: session.token) { _,_ in Task { await load() } }
        .refreshable { await load() }
    }
    @MainActor private func load() async {
        latestRequest += 1
        let requestID = latestRequest
        let token = session.token
        if token == nil {
            list = []
            busy = false
            message = "Connectez-vous dans Compte pour voir vos favoris."
            return
        }
        busy = true
        defer { if requestID == latestRequest { busy = false } }
        do {
            let results: [Place] = try await session.request("me/bookmarks")
            guard requestID == latestRequest, token == session.token else { return }
            list = results
            message = results.isEmpty ? "Aucun commerce." : ""
        } catch {
            guard requestID == latestRequest, token == session.token else { return }
            list = []
            message = error.localizedDescription
        }
    }
}

struct PlaceView: View {
    @EnvironmentObject var session: Session
    let place: Place
    @State private var loadedDetail: PublicPlaceReadResult<Place>?
    @State private var stories = PublicPlaceSupplement<[Story]>.idle
    @State private var guestSettings = PublicPlaceSupplement<Settings>.idle
    @State private var guest = ""
    @State private var party = 2
    @State private var reportSubject: ListingReportSubject?
    @State private var reportViewer: PublicPlaceViewer?
    @State private var reportDetails = ""
    @State private var blockConfirmation = false
    @Environment(\.dismiss) private var dismiss
    @State private var message = ""
    @State private var working = false
    @MainActor private var detail: Place? {
        guard let loadedDetail, loadedDetail.viewer == session.publicPlaceViewer else { return nil }
        return loadedDetail.value
    }
    var body: some View {
        Form {
            Section {
                Text(place.name).font(.title2.bold()); Text(place.city)
                if let address = detail?.address { Text(address) }
                if let desc = detail?.description { Text(desc) }
                if loadedDetail != nil && detail == nil {
                    Text("La session a changé. Revenez à la liste, puis rouvrez cette fiche.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                Button("Enregistrer dans mes favoris") { Task { await change("bookmark", method: "PUT") } }.disabled(working)
                if let claimURL = detail?.claimManagementURL(selectedID: place.id) {
                    Link("Demander la gestion sur qmaps.ca", destination: claimURL)
                }
            }
            if let credit = detail?.attributes?.credit {
                Section(credit.municipal ? "Fiche de source municipale" : "Fiche de base issue d’une source publique") {
                    Link(credit.label, destination: credit.sourceURL)
                    Text("\(credit.municipal ? "Référence municipale" : "Référence de la source") \(credit.reference)")
                    Link(credit.licenceLabel, destination: credit.licenceURL)
                    Text("Adaptation par FLEXS et QMAPS. Les horaires et l’exploitant actuel ne sont pas confirmés.")
                        .font(.footnote).foregroundStyle(.secondary)
                    if let notice = credit.datasetNoticeURL {
                        Link("Archive ODbL et attribution", destination: notice)
                    }
                }
            }
            Section("Signalement et blocage") {
                Button("Signaler la fiche") { openReport(.business) }
                if detail?.can_block == true {
                    Button("Signaler l’éditeur") { openReport(.user) }
                    Button("Bloquer cet éditeur", role: .destructive) { blockConfirmation = true }
                }
                if let reportSubject, reportViewer == session.publicPlaceViewer { reportForm(reportSubject) }
            }
            if detail != nil, let viewer = loadedDetail?.viewer {
                if let rows = stories.value, !rows.isEmpty {
                    Section("Actualités") {
                        ForEach(rows) { story in
                            VStack(alignment: .leading) { Text(story.title).font(.headline); Text(story.body) }
                        }
                    }
                } else if stories.isUnavailable || stories.isLoading {
                    Section("Actualités") {
                        if stories.isLoading { ProgressView() }
                        else {
                            Text("Impossible de lire les actualités.")
                            Button("Actualiser les actualités") { Task { await loadStories(viewer) } }
                        }
                    }
                }
                if guestSettings.value?.waitlist == true || guestSettings.isUnavailable || guestSettings.isLoading
                    || session.waitlistPhase(place.id) != nil {
                    Section("Liste d’attente") {
                        if guestSettings.value?.waitlist == true || session.waitlistPhase(place.id) != nil { waitlistForm }
                        if guestSettings.isLoading { ProgressView() }
                        if guestSettings.isUnavailable {
                            Text("La disponibilité de la liste d’attente n’a pas pu être vérifiée.")
                            Button("Vérifier la disponibilité") { Task { await loadGuestSettings(viewer) } }
                        }
                    }
                }
            }
            if !message.isEmpty { Text(message).accessibilityLabel(message) }
        }.confirmationDialog("Masquer les fiches de cet éditeur?", isPresented:$blockConfirmation) {
            Button("Bloquer", role:.destructive) { Task {
                if await change("block-publisher", method:"PUT") { dismiss() }
            } }
        }.navigationTitle("Fiche du commerce").task { await loadDetail() }
            .onChange(of: session.publicPlaceViewer) { _, _ in
                reportSubject = nil; reportViewer = nil; reportDetails = ""
            }
    }

    @MainActor private func openReport(_ subject: ListingReportSubject) {
        let viewer = session.publicPlaceViewer
        guard viewer.token != nil else { message = "Connectez-vous dans Compte."; return }
        let key = ListingReportTracker.Key(placeID: place.id, subject: subject)
        let phase = session.listingReportPhase(key)
        if phase == .confirmed { session.reopenConfirmedListingReport(key) }
        if reportViewer != viewer || reportSubject != subject || reportDetails.isEmpty || phase == .confirmed {
            reportDetails = phase?.draft?.details ?? ""
        }
        reportSubject = subject
        reportViewer = viewer
    }

    @ViewBuilder private func reportForm(_ subject: ListingReportSubject) -> some View {
        let key = ListingReportTracker.Key(placeID: place.id, subject: subject)
        let phase = session.listingReportPhase(key)
        if phase != .confirmed {
            TextField("Décrivez le problème", text: $reportDetails, axis: .vertical)
                .disabled(phase?.blocksSubmission == true)
            if phase?.blocksSubmission != true {
                Button("Envoyer le signalement") {
                    guard let viewer = reportViewer, viewer == session.publicPlaceViewer else { return }
                    let draft = ListingReportDraft(subject: subject, details: reportDetails)
                    Task {
                        await session.submitReport(key, viewer: viewer, draft: draft)
                        if viewer == session.publicPlaceViewer && reportSubject == subject
                            && session.listingReportPhase(key) == .confirmed { reportDetails = "" }
                    }
                }.disabled(!ListingReportDraft(subject: subject, details: reportDetails).valid)
            }
        }
        if case .sending = phase { ProgressView() }
        if phase == .confirmed { Text("Signalement transmis à la modération") }
        if case .uncertain = phase { Text("Envoi non confirmé. Votre motif est conservé et le signalement a peut-être déjà été reçu.") }
        if case .rejected(_, let reason) = phase { Text(reason) }
    }
    @ViewBuilder private var waitlistForm: some View {
        let phase = session.waitlistPhase(place.id)
        let blocked = phase?.blocksSubmission == true
        let draft = GuestWaitlistDraft(name: guest, partySize: party)
        Group {
            TextField("Nom pour l’accueil", text: $guest)
            Stepper("Personnes · " + String(party), value: $party, in: 1...30)
        }.disabled(blocked)
        if !blocked && guestSettings.value?.waitlist == true {
            Button("Joindre la liste d’attente") {
                let viewer = session.publicPlaceViewer
                guard viewer.token != nil else { message = "Connectez-vous dans Compte."; return }
                guard loadedDetail?.viewer == viewer, guestSettings.value?.waitlist == true else { return }
                let submitted = GuestWaitlistDraft(name: guest, partySize: party)
                Task { await session.joinWaitlist(place.id, viewer: viewer, draft: submitted) }
            }.disabled(!draft.complete)
        }
        if case .sending = phase { ProgressView() }
        if case .outcome(_, .confirmed) = phase { Text("Demande envoyée. En attente du commerce.") }
        if case .outcome(_, .unconfirmed) = phase {
            Text("Votre demande est peut-être déjà enregistrée. Vérifiez auprès du commerce pour éviter un doublon.")
        }
        if case .outcome(_, .rejected(let reason)) = phase { Text(reason) }
    }

    @MainActor private func loadDetail() async {
        do {
            let result = try await session.publicPlace(place.id)
            guard result.viewer == session.publicPlaceViewer, !Task.isCancelled else { return }
            stories = .idle
            guestSettings = .idle
            loadedDetail = result
            if let draft = session.waitlistPhase(place.id)?.draft {
                guest = draft.name
                party = draft.partySize
            }
            let viewer = result.viewer
            await loadPublicPlaceSupplements(
                news: { await self.loadStories(viewer) },
                availability: { await self.loadGuestSettings(viewer) }
            )
        } catch is CancellationError {
            // Navigation or an account change made this read obsolete.
        } catch {
            guard !Task.isCancelled else { return }
            message = error.localizedDescription
        }
    }

    @MainActor private func loadStories(_ viewer: PublicPlaceViewer) async {
        guard loadedDetail?.viewer == viewer, !stories.isLoading else { return }
        await readPublicPlaceSupplement(viewer: viewer, currentViewer: { session.publicPlaceViewer },
                                        read: { try await session.publicPlaceSupplement(place.id, route: .posts, viewer: viewer) },
                                        record: { stories = $0 })
    }

    @MainActor private func loadGuestSettings(_ viewer: PublicPlaceViewer) async {
        guard loadedDetail?.viewer == viewer, !guestSettings.isLoading else { return }
        await readPublicPlaceSupplement(viewer: viewer, currentViewer: { session.publicPlaceViewer },
                                        read: { try await session.publicPlaceSupplement(place.id, route: .guestSettings, viewer: viewer) },
                                        record: { guestSettings = $0 })
    }
    @discardableResult @MainActor private func change(_ action: String, method: String, payload: [String:Any]? = nil) async -> Bool {
        guard session.token != nil else { message = "Connectez-vous dans Compte."; return false }
        working = true; defer { working = false }
        do {
            let _: Empty = try await session.request("places/" + place.id + "/" + action, method: method, body: payload)
            message = action == "bookmark" ? "Fiche enregistrée" : "Demande envoyée"
            return true
        } catch { message = error.localizedDescription; return false }
    }
}
