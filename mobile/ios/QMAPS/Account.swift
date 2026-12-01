import SwiftUI

struct AccountView: View {
    @EnvironmentObject var session: Session
    @State private var handle = ""
    @State private var password = ""
    @State private var code = ""
    @State private var action: AccountAction = .login
    @State private var receipt = AccountReceiptGate()
    @State private var message = ""
    @State private var loading = false
    var body: some View {
        Form {
            if let pending = receipt.pending {
                switch pending {
                case .confirmed(let confirmed):
                    Section("Conservez votre code de récupération") {
                        Text("Ce code vous permet de remplacer votre mot de passe. Gardez-le dans un endroit privé.")
                        Text(confirmed.code).font(.system(.body, design: .monospaced)).textSelection(.enabled)
                        Button("J’ai enregistré mon code") { acknowledge() }
                    }
                case .unconfirmed:
                    Section("Code de récupération non confirmé") {
                        Text("Le code de récupération n’a pas été reçu. La demande a peut-être déjà abouti. Essayez de vous connecter avec le mot de passe que vous venez de saisir avant de refaire la demande.")
                        Button("Retour à la connexion") {
                            receipt.returnToLogin()
                            changeAction(.login)
                        }
                    }
                }
            } else if session.token == nil {
                Section(actionTitle) {
                    TextField("Identifiant", text: $handle).textInputAutocapitalization(.never).autocorrectionDisabled()
                    if action == .recover {
                        SecureField("Code de récupération", text: $code)
                    }
                    SecureField(action == .recover ? "Nouveau mot de passe (12 caractères minimum)" : "Mot de passe (12 caractères minimum)", text: $password)
                    Button(actionButton) {
                        let requested = action
                        Task { await submit(requested) }
                    }
                    if action != .login { Button("Retour à la connexion") { changeAction(.login) } }
                    if action != .register { Button("Créer un compte") { changeAction(.register) } }
                    if action != .recover { Button("Mot de passe oublié") { changeAction(.recover) } }
                }
            } else {
                NavigationLink("Éditeurs bloqués") { BlockedPublisherView() }
                Button("Se déconnecter") {
                    Task { do { let _: Empty = try await session.request("accounts/logout", method:"POST"); try session.apply(nil); message = ""; changeAction(.login) }
                        catch { message = error.localizedDescription } }
                }
            }
            Section("Confidentialité") {
                Link("Supprimer mon compte QMAPS", destination: URL(string: "https://qmaps.ca/compte/fermeture")!)
            }
            if loading { ProgressView() }
            if !message.isEmpty { Text(message) }
        }.navigationTitle("Mon compte").disabled(loading)
    }
    private var actionTitle: String {
        switch action {
        case .login: return "Compte QMAPS"
        case .register: return "Créer un compte"
        case .recover: return "Récupération du compte"
        }
    }
    private var actionButton: String {
        switch action {
        case .login: return "Se connecter"
        case .register: return "Confirmer la création du compte"
        case .recover: return "Remplacer le mot de passe"
        }
    }
    private func changeAction(_ next: AccountAction) {
        action = next; password = ""; code = ""; message = ""
    }
    @MainActor private func acknowledge() {
        guard session.token == nil else {
            message = "Une session est déjà ouverte. Votre code reste affiché."
            return
        }
        do {
            let active = session
            if let connected = try receipt.acknowledge(store: { try active.apply($0) }) {
                changeAction(.login)
                message = "Connecté · " + connected
            }
        } catch {
            message = "Impossible d’enregistrer la session. Votre code reste affiché."
        }
    }
    @MainActor private func submit(_ action: AccountAction) async {
        guard self.action == action, !loading, session.token == nil, receipt.pending == nil else { return }
        loading = true; message = ""; defer { loading = false }
        let submittedViewer = session.publicPlaceViewer
        let submittedHandle = handle
        var data: [String: Any] = ["handle": submittedHandle, "password": password]
        if action == .recover { data["recovery_code"] = code }
        do {
            let result: AccountResult = try await session.request("accounts/" + action.rawValue, method: "POST", body: data)
            let active = session
            if let connected = try receipt.receive(result, action: action, handle: submittedHandle, store: { token in
                guard active.publicPlaceViewer == submittedViewer else { throw AccountReceiptError.unconfirmedLogin }
                try active.apply(token)
            }) {
                message = "Connecté · " + connected
            }
            password = ""; code = ""
        } catch {
            if receipt.recordFailure(action: action, error: error) {
                password = ""; code = ""
            } else { message = error.localizedDescription }
        }
    }
}

struct BlockedPublisherView: View {
    @EnvironmentObject var session: Session
    @State private var entries: [BlockedPublisher] = []
    @State private var message = ""
    var body: some View {
        List {
            if entries.isEmpty { Text("Aucun éditeur bloqué.") }
            ForEach(entries) { row in
                Button("Débloquer · " + row.label) { Task {
                    do { let _:Empty = try await session.request("me/blocked-publishers/"+row.id,method:"DELETE"); await load() }
                    catch {message=error.localizedDescription}
                } }
            }
            if !message.isEmpty {Text(message)}
        }.navigationTitle("Éditeurs bloqués").task {await load()}
    }
    @MainActor private func load() async {
        do {entries = try await session.request("me/blocked-publishers")} catch {message=error.localizedDescription}
    }
}

struct MerchantView: View {
    @EnvironmentObject var session: Session
    @State private var owned: [Place] = []
    @State private var rules: PublisherTerms?
    @State private var name = ""
    @State private var city = ""
    @State private var address = ""
    @State private var readMessage = ""
    @State private var readTicket = 0
    @State private var creation = MerchantPlaceCreationGate()

    private var draft: MerchantPlaceDraft { MerchantPlaceDraft(name: name, city: city, address: address) }
    var body: some View {
        Form {
            if session.token == nil { Text("Connectez-vous dans Compte pour accéder à votre espace commerçant.") }
            else if creation.viewer == session.publicPlaceViewer {
                if let rules, !rules.accepted {
                    Link("Lire les conditions de publication", destination:URL(string:"https://qmaps.ca/terms")!)
                    Button("J’accepte les conditions de publication") { Task {
                        let viewer = session.publicPlaceViewer
                        do {
                            let _: PublisherTerms = try await session.request("me/publication-terms", method:"PUT", body:["version":rules.version])
                            await reload(viewer)
                        } catch {
                            if viewer == session.publicPlaceViewer { readMessage = error.localizedDescription }
                        }
                    } }
                } else if rules?.accepted == true {
                    Section("Créer ma fiche") {
                        Group {
                            TextField("Nom du commerce", text: $name); TextField("Ville", text: $city); TextField("Adresse", text: $address)
                        }.disabled(creation.sending)
                        Button("Créer ma fiche") {
                            let submitted = draft, viewer = session.publicPlaceViewer
                            Task { await create(submitted, viewer: viewer) }
                        }
                            .disabled(creation.sending || creation.awaitingVerification || !draft.complete)
                    }
                    Section("Mes commerces") {
                        ForEach(owned) { place in NavigationLink(place.name) { PublishView(place: place) } }
                    }
                } else if readMessage.isEmpty {
                    ProgressView()
                }
                if creation.awaitingVerification {
                    Text("La création n’a pas été confirmée. Votre saisie est conservée.")
                    Button("Vérifier mes commerces") { Task {
                        let viewer = session.publicPlaceViewer
                        let read = await reload(viewer)
                        creation.recordOwnedRead(read, viewer: viewer)
                    } }
                    if creation.reviewedOwnedList {
                        Button("Continuer après vérification") { creation.continueAfterReview() }
                    }
                }
                if case .outcome(.confirmed) = creation.phase { Text("Fiche créée") }
                if case .outcome(.rejected(let message)) = creation.phase { Text(message) }
                if !readMessage.isEmpty {
                    Text(readMessage)
                    Button("Actualiser mes commerces") { Task { await reload(session.publicPlaceViewer) } }
                }
            }
        }.navigationTitle("Commerce").task(id: session.publicPlaceViewer) {
            let viewer = session.publicPlaceViewer
            if creation.useViewer(viewer) {
                owned = []; rules = nil; readMessage = ""; name = ""; city = ""; address = ""
            }
            await reload(viewer)
        }
    }

    @discardableResult @MainActor private func reload(_ viewer: PublicPlaceViewer) async -> Bool {
        guard viewer == session.publicPlaceViewer, viewer.token != nil else { return false }
        readTicket += 1
        let ticket = readTicket
        do {
            let terms: PublisherTerms = try await session.request("me/publication-terms")
            guard viewer == session.publicPlaceViewer, ticket == readTicket else { return false }
            rules = terms
            let places: [Place] = try await session.request("me/places")
            guard viewer == session.publicPlaceViewer, ticket == readTicket else { return false }
            owned = places
            if case .outcome(.confirmed(let receipt)) = creation.phase,
               !places.contains(where: { $0.id == receipt.id }) {
                readMessage = "La fiche créée n’apparaît pas encore dans la liste. Actualisez-la sans renvoyer la création."
            } else {
                readMessage = ""
            }
            return true
        } catch {
            if viewer == session.publicPlaceViewer, ticket == readTicket { readMessage = error.localizedDescription }
            return false
        }
    }

    @MainActor private func create(_ submitted: MerchantPlaceDraft, viewer: PublicPlaceViewer) async {
        guard rules?.accepted == true, viewer == session.publicPlaceViewer,
              let attempt = creation.begin(submitted, viewer: viewer) else { return }
        let response = await session.createMerchantPlace(attempt)
        guard creation.finish(attempt, viewer: session.publicPlaceViewer, response: response) else { return }
        if case .confirmed = response {
            if draft == attempt.draft { name = ""; city = ""; address = "" }
            // Refresh is read-only. Its failure must not cancel the receipt.
            await reload(attempt.viewer)
        }
    }
}
struct PublishView: View {
    @EnvironmentObject var session: Session
    let place: Place
    @State private var title = ""
    @State private var text = ""
    @State private var message = ""
    @State private var working=false
    var body: some View {
        Form {
            Section(place.name) { TextField("Titre de l’actualité",text:$title); TextField("Texte de l’actualité",text:$text,axis:.vertical) }
            Button("Publier l’actualité") { Task {
                working=true;defer {working=false}
                do { let _:Empty = try await session.request("places/"+place.id+"/posts",method:"POST",body:["title":title,"body":text]);message="Actualité publiée";title="";text="" }
                catch { message=error.localizedDescription }
            } }.disabled(working)
            if !message.isEmpty {Text(message)}
        }.navigationTitle("Actualité")
    }
}
