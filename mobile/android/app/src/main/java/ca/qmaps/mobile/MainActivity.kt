package ca.qmaps.mobile

import android.app.Activity
import android.content.Intent
import android.content.ActivityNotFoundException
import android.app.AlertDialog
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.View
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private val worker = Executors.newSingleThreadExecutor()
    private lateinit var vault: SessionVault
    private lateinit var api: QmapsApi
    private lateinit var content: LinearLayout
    private lateinit var status: TextView
    private var screen = "Découvrir"
    private var epoch = 0
    private var pending = false
    private var search = ""
    private var searchCity = ""
    private val merchantCreation = MerchantPlaceCreation()
    private var merchantFormChanged: ((MerchantPlaceOutcome) -> Unit)? = null
    private val merchantNews = MerchantNewsPublication()
    private val merchantNewsChanged = mutableMapOf<String, () -> Unit>()
    private val guestWaitlist = GuestWaitlist()
    private var guestWaitlistChanged: ((GuestWaitlist.Attempt, GuestWaitlistOutcome) -> Unit)? = null
    private val listingReports = ListingReports()
    private var listingReportDialog: AlertDialog? = null
    private var listingReportChanged: ((ListingReports.Attempt, ListingReportOutcome, PublicPlaceViewer?) -> Unit)? = null
    private var stopBlockedPublisherObservation: (() -> Unit)? = null
    private sealed interface AccountEntry {
        data object Ordinary : AccountEntry
        data class AwaitingReceipt(val handle: String) : AccountEntry
        data class Rejected(val handle: String, val reason: String) : AccountEntry
        data class Unconfirmed(val handle: String) : AccountEntry
        data class VerifyLogin(val handle: String) : AccountEntry
        data class CodeReady(val handle: String, val token: String, val code: String) : AccountEntry
    }
    private var accountEntry: AccountEntry = AccountEntry.Ordinary
    private val navy = Color.rgb(19,40,69)
    private val blue = Color.rgb(26,89,172)
    private fun dp(v:Int) = (resources.displayMetrics.density*v).toInt()
    override fun onCreate(state:Bundle?) {
        super.onCreate(state)
        vault = SessionVault(this)
        api = QmapsApi(vault)
        show("Découvrir")
    }
    override fun onDestroy() {
        epoch++
        stopBlockedPublisherObservation?.invoke()
        stopBlockedPublisherObservation = null
        listingReportDialog?.dismiss()
        worker.shutdownNow()
        super.onDestroy()
    }
    @Deprecated("System compatibility")
    override fun onBackPressed() { if(screen!="Découvrir") show("Découvrir") else super.onBackPressed() }
    private fun label(value:String, size:Float=16f, bold:Boolean=false) = TextView(this).apply {
        text=value; textSize=size; setTextColor(navy); setPadding(0,dp(6),0,dp(6))
        if(bold) setTypeface(typeface,Typeface.BOLD)
    }
    private fun action(title:String, availableWhileLoading:Boolean=false, fn:()->Unit) = Button(this).apply {
        text=title; isAllCaps=false; setTextColor(blue)
        setOnClickListener { if(availableWhileLoading || !pending) fn() }
    }
    private fun input(hintText:String, secret:Boolean=false, target: LinearLayout = content) = EditText(this).apply {
        hint=hintText; isSingleLine=true; contentDescription=hintText
        if(secret) inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        target.addView(this)
    }
    private fun shell(title:String) {
        epoch++; pending=false; merchantFormChanged=null
        stopBlockedPublisherObservation?.invoke()
        stopBlockedPublisherObservation = null
        merchantNewsChanged.clear()
        guestWaitlistChanged = null
        listingReportDialog?.dismiss()
        val root=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL; setBackgroundColor(Color.rgb(249,250,252)) }
        root.setOnApplyWindowInsetsListener { v,i -> v.setPadding(i.systemWindowInsetLeft,i.systemWindowInsetTop,i.systemWindowInsetRight,i.systemWindowInsetBottom);i }
        val header=label("QMAPS",26f,true).apply { setTextColor(Color.WHITE);setBackgroundColor(navy);setPadding(dp(20),dp(12),dp(20),dp(12)) }
        root.addView(header)
        val tabs=HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled=false }
        val items=LinearLayout(this)
        for(t in listOf("Découvrir","Favoris","Commerce","Compte")) items.addView(action(t, availableWhileLoading=true){show(t)})
        tabs.addView(items);root.addView(tabs)
        val scroll=ScrollView(this)
        content=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL;setPadding(dp(18),dp(10),dp(18),dp(24)) }
        scroll.addView(content);root.addView(scroll)
        content.addView(label(title,24f,true));status=label("",14f).also(content::addView)
        setContentView(root)
    }
    private fun run(call:()->Any, done:(Any)->Unit) {
        val ticket=epoch;val viewer=vault.read();pending=true;status.text="Chargement…"
        worker.submit {
            val result=runCatching(call)
            runOnUiThread {
                if(isDestroyed||ticket!=epoch)return@runOnUiThread
                pending=false;status.text=""
                result.onSuccess(done).onFailure { error ->
                    if(error is ApiFailure&&error.status==401&&viewer!=null) vault.clearIfCurrent(viewer)
                    status.text=error.message ?: "Connexion impossible"
                }
            }
        }
    }
    private fun readPublicPlace(id: String, done: (JSONObject, PublicPlaceViewer) -> Unit) {
        val ticket = epoch
        val viewer = vault.viewer()
        pending = true
        status.text = "Chargement…"
        worker.submit {
            val read = api.publicPlace(id, viewer)
            runOnUiThread {
                if (isDestroyed || ticket != epoch) return@runOnUiThread
                pending = false
                status.text = ""
                val current = vault.viewer()
                read.resultFor(current)?.onSuccess { done(it, current) }?.onFailure { error ->
                    status.text = error.message ?: "Connexion impossible"
                }
            }
        }
    }
    private fun show(tab:String) {
        screen=tab;shell(tab)
        when(tab) {
            "Découvrir"->catalogue()
            "Compte"->account()
            "Favoris"->if(signed()) run({api.request("me/bookmarks")}){cards(it as JSONArray)}
            "Commerce"->if(signed()) merchant()
        }
    }
    private fun signed():Boolean {
        if(vault.read()!=null)return true
        content.addView(label("Connectez-vous pour accéder à cet espace."))
        content.addView(action("Ouvrir mon compte"){show("Compte")});return false
    }
    private fun catalogue() {
        val nameField = input("Nom du commerce").apply { setText(search) }
        val cityField = input("Ville").apply {
            tag = "qmaps-city-search"
            setText(searchCity)
        }
        content.addView(action("Rechercher", availableWhileLoading = true) {
            val filters = DirectoryFilters(nameField.text.toString(), cityField.text.toString())
            search = filters.name
            searchCity = filters.city
            show("Découvrir")
        })
        val listings = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val footer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        content.addView(listings)
        content.addView(footer)
        val pages = DirectoryPages(DirectoryFilters(search, searchCity), vault.read())
        val ticket = epoch

        fun render(load: () -> Unit) {
            if (listings.childCount > pages.listings.size) listings.removeAllViews()
            for (index in listings.childCount until pages.listings.size) {
                addCard(listings, pages.listings[index])
            }
            footer.removeAllViews()
            when {
                pages.loading -> footer.addView(label("Chargement…"))
                pages.restart -> {
                    pages.message?.let { footer.addView(label(it)) }
                    footer.addView(action("Relancer la recherche") { show("Découvrir") })
                }
                pages.message != null -> {
                    footer.addView(label(checkNotNull(pages.message)))
                    footer.addView(action("Réessayer", fn = load))
                }
                pages.next != null -> footer.addView(action("Voir plus", fn = load))
                pages.legacyLimited -> footer.addView(label(
                    "Les 100 premiers résultats sont affichés. Affinez la recherche pour trouver un commerce précis."
                ))
                pages.loaded && pages.listings.isEmpty() -> footer.addView(label("Aucun commerce."))
            }
        }

        fun load() {
            val viewer = vault.read()
            if (!pages.belongsTo(viewer)) { show("Découvrir"); return }
            val request = pages.begin(viewer) ?: return
            pending = true
            render(::load)
            worker.submit {
                val result = runCatching { pages.requestPage(request) { path, token -> api.requestForViewer(path, token) } }
                runOnUiThread {
                    if (isDestroyed || ticket != epoch) return@runOnUiThread
                    pending = false
                    val currentViewer = vault.read()
                    if (!pages.belongsTo(currentViewer)) { show("Découvrir"); return@runOnUiThread }
                    result.fold(
                        onSuccess = { pages.complete(request, currentViewer, it) },
                        onFailure = { error ->
                            pages.fail(request, currentViewer, error)
                            if (error is ApiFailure && error.status == 401 && viewer != null) {
                                vault.clearIfCurrent(viewer)
                            }
                        }
                    )
                    render(::load)
                }
            }
        }
        load()
    }
    private fun cards(rows:JSONArray) {
        if(rows.length()==0)content.addView(label("Aucun commerce."))
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i)
            addCard(content, DirectoryListing(row.getString("id"), row.getString("name"), row.optString("city")))
        }
    }
    private fun addCard(target: LinearLayout, listing: DirectoryListing) {
        val card=LinearLayout(this).apply {
            id=R.id.catalogue_place
            orientation=LinearLayout.VERTICAL;setPadding(dp(12),dp(8),dp(12),dp(8))
            background=GradientDrawable().apply{setColor(Color.WHITE);cornerRadius=dp(10).toFloat();setStroke(dp(1),Color.LTGRAY)}
            addView(label(listing.name,18f,true));addView(label(listing.city,14f))
            setOnClickListener { detail(listing.id) }
            isFocusable=true
        }
        val params=LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(8)}
        target.addView(card,params)
    }
    private fun detail(id:String) {
        screen="Fiche";shell("Fiche du commerce")
        val ticket = epoch
        readPublicPlace(id) { row, viewer ->
            content.addView(label(row.getString("name"),22f,true))
            content.addView(label(row.getString("city")+" · "+row.getString("address")))
            if(!row.isNull("description"))content.addView(label(row.getString("description")))
            FlexsSourceCredit.from(row)?.let { credit ->
                val heading = if (credit.municipal) "Fiche de source municipale" else "Fiche de base issue d’une source publique"
                val referenceLabel = if (credit.municipal) "Référence municipale" else "Référence de la source"
                content.addView(label(heading, 16f, true))
                content.addView(creditLink(credit.sourceLabel, credit.sourceUrl))
                content.addView(label("$referenceLabel ${credit.reference}"))
                content.addView(creditLink(credit.licenceLabel, credit.licenceUrl))
                content.addView(label("Adaptation par FLEXS et QMAPS. Les horaires et l’exploitant actuel ne sont pas confirmés.", 14f))
                credit.datasetNoticeUrl?.let { url ->
                    content.addView(creditLink("Archive ODbL et attribution", url))
                }
            }
            PlaceClaimHandoff.fromDetail(id, row, ticket, viewer)?.let { handoff ->
                content.addView(action("Demander la gestion sur qmaps.ca", availableWhileLoading = true) {
                    if (isDestroyed || screen != "Fiche" || epoch != ticket) return@action
                    val url = handoff.urlIfCurrent(epoch, vault.viewer())
                    if (url == null) status.text = "La session a changé. Rouvrez cette fiche."
                    else openExternalLink(url)
                })
            }
            content.addView(action("Signaler la fiche") { report(id, ListingReportSubject.BUSINESS) })
            if (row.optBoolean("can_block")) {
                content.addView(action("Signaler l’éditeur") { report(id, ListingReportSubject.USER) })
                content.addView(action("Bloquer cet éditeur") {
                    if(vault.read()==null) show("Compte") else
                        AlertDialog.Builder(this).setMessage("Masquer les fiches de cet éditeur?")
                            .setNegativeButton("Annuler", null).setPositiveButton("Bloquer") { _,_ ->
                                run({api.request("places/$id/block-publisher","PUT")}) { show("Découvrir") }
                            }.show()
                })
            }
            content.addView(action("Enregistrer dans mes favoris"){
                if(vault.read()==null)show("Compte") else run({api.request("places/$id/bookmark","PUT")}){status.text="Fiche enregistrée"}
            })
            run({api.request("places/$id/guest-settings")}) { settings ->
                if ((settings as JSONObject).optBoolean("waitlist")) guestWaitlistForm(id)
            }
        }
    }

    private fun guestWaitlistForm(placeId: String) {
        if (!isCanonicalMerchantId(placeId)) return
        val viewer = vault.viewer()
        val ticket = epoch
        guestWaitlist.attach(viewer)
        val name = input("Nom pour l’accueil")
        val party = input("Nombre de personnes").apply { inputType = InputType.TYPE_CLASS_NUMBER }
        val note = label("", 14f).also(content::addView)
        var rendering = false
        var validation: String? = null
        lateinit var render: () -> Unit

        fun current() = !isDestroyed && ticket == epoch && vault.viewer() == viewer

        val join = action("Joindre la liste d’attente") {
            if (!current()) return@action
            if (viewer.token == null) { show("Compte"); return@action }
            validation = guestWaitlist.state(placeId).draft.validationError()
            val attempt = guestWaitlist.begin(viewer, placeId)
            render()
            if (attempt == null) return@action
            worker.submit {
                val outcome = api.joinGuestWaitlist(attempt.placeId, attempt.draft, attempt.viewer)
                runOnUiThread {
                    if (isDestroyed) return@runOnUiThread
                    if (outcome is GuestWaitlistOutcome.SessionRejected) {
                        val guest = clearExpiredGuestWaitlistSession(attempt.viewer, outcome, vault::viewer, vault::clearIfCurrent)
                        if (guest != null) {
                            guestWaitlist.attach(guest)
                            if (vault.viewer() == guest) guestWaitlistChanged?.invoke(attempt, outcome)
                        } else {
                            guestWaitlist.finish(vault.viewer(), attempt, GuestWaitlistOutcome.ViewerChanged)
                        }
                        return@runOnUiThread
                    }
                    if (guestWaitlist.finish(vault.viewer(), attempt, outcome))
                        guestWaitlistChanged?.invoke(attempt, outcome)
                }
            }
        }.also(content::addView)

        render = render@{
            if (!current()) return@render
            val state = guestWaitlist.state(placeId)
            val locked = guestWaitlist.locked(placeId)
            rendering = true
            listOf(name to state.draft.name, party to state.draft.partySize).forEach { (field, value) ->
                if (field.text.toString() != value) field.setText(value)
                field.isEnabled = !locked
            }
            rendering = false
            join.isEnabled = !locked
            join.text = when (state.outcome) {
                is GuestWaitlistOutcome.Pending -> "Demande en attente"
                GuestWaitlistOutcome.Unconfirmed -> "Envoi non confirmé"
                else -> "Joindre la liste d’attente"
            }
            note.text = when (val result = state.outcome) {
                is GuestWaitlistOutcome.Pending -> "Votre demande est en attente auprès du commerce."
                GuestWaitlistOutcome.Unconfirmed ->
                    "La demande a peut-être été reçue. Demandez au commerce de vérifier avant de faire une autre demande."
                is GuestWaitlistOutcome.Rejected -> result.message
                else -> if (guestWaitlist.sending(placeId)) "Envoi de la demande…" else validation.orEmpty()
            }
        }

        val updates = object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                if (!rendering && current()) {
                    validation = null
                    guestWaitlist.edit(viewer, placeId, GuestWaitlistDraft(name.text.toString(), party.text.toString()))
                    render()
                }
            }
        }
        listOf(name, party).forEach { it.addTextChangedListener(updates) }
        guestWaitlistChanged = { attempt, outcome ->
            if (ticket == epoch && attempt.placeId == placeId && attempt.viewer == viewer) {
                if (outcome is GuestWaitlistOutcome.SessionRejected) {
                    show("Compte")
                    status.text = outcome.message
                } else render()
            }
        }
        render()
    }
    private fun creditLink(title: String, url: String) = action(title, availableWhileLoading = true) { openExternalLink(url) }
    private fun openExternalLink(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (_: ActivityNotFoundException) {
            status.text = "Ouvrez $url dans un navigateur."
        }
    }
    private fun report(id: String, subject: ListingReportSubject) {
        if (listingReportDialog?.isShowing == true || !isCanonicalMerchantId(id)) return
        val viewer = vault.viewer()
        if (viewer.token == null) { show("Compte"); return }
        val ticket = epoch
        val key = ListingReportKey(id, subject)
        listingReports.attach(viewer)
        val confirmed = "Signalement transmis à la modération."
        // Only deliberately opening a new report can clear a previous confirmation, never a failed write.
        if (listingReports.reopenConfirmed(viewer, key) && status.text == confirmed) status.text = ""
        val form = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(8), dp(24), 0)
        }
        val reason = EditText(this).apply {
            hint = "Décrivez le problème (3 à 1 000 caractères)"
            contentDescription = hint
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
            setText(listingReports.state(key).details)
        }.also(form::addView)
        val note = label("", 14f).also(form::addView)
        val dialog = AlertDialog.Builder(this).setTitle("Envoyer un signalement").setView(form)
            .setNegativeButton("Annuler", null).setPositiveButton("Envoyer", null).create()
        listingReportDialog = dialog
        dialog.setOnDismissListener {
            if (listingReportDialog === dialog) {
                listingReportDialog = null
                listingReportChanged = null
            }
        }
        dialog.show()
        val send = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
        var expiredGuest: PublicPlaceViewer? = null

        fun render() {
            val state = listingReports.state(key)
            val locked = state.locked
            reason.isEnabled = !locked
            send.isEnabled = !locked
            note.text = when {
                state.attempt != null -> "Envoi du signalement…"
                state.outcome == ListingReportOutcome.Unconfirmed ->
                    "L’envoi n’a pas pu être confirmé. Le signalement a peut-être été reçu. Ne le renvoyez pas."
                state.outcome is ListingReportOutcome.Rejected -> state.outcome.message
                state.outcome is ListingReportOutcome.SessionRejected -> state.outcome.message
                else -> ""
            }
        }

        listingReportChanged = changed@{ attempt, outcome, guest ->
            if (!dialog.isShowing || ticket != epoch || attempt.key != key || attempt.viewer != viewer) return@changed
            if (outcome is ListingReportOutcome.SessionRejected && guest != null && vault.viewer() == guest) {
                expiredGuest = guest
                reason.isEnabled = false
                send.isEnabled = true
                send.text = "Se reconnecter"
                note.text = outcome.message
            } else if (vault.viewer() != viewer) {
                dialog.dismiss()
            } else if (outcome == ListingReportOutcome.Confirmed) {
                dialog.dismiss()
                status.text = confirmed
            } else render()
        }
        send.setOnClickListener {
            if (!dialog.isShowing || ticket != epoch) return@setOnClickListener
            val current = vault.viewer()
            if (current == expiredGuest) {
                dialog.dismiss()
                show("Compte")
                return@setOnClickListener
            }
            if (current != viewer) { dialog.dismiss(); return@setOnClickListener }
            val details = reason.text.toString()
            if (details.serverTrim().length !in 3..1000) {
                note.text = "Décrivez le problème (3 à 1 000 caractères)."
                return@setOnClickListener
            }
            val attempt = listingReports.begin(viewer, key, details) ?: return@setOnClickListener
            render()
            worker.submit {
                val outcome = api.submitReport(attempt.key, attempt.details, attempt.viewer)
                runOnUiThread {
                    if (isDestroyed) return@runOnUiThread
                    val guest = clearExpiredListingReportSession(attempt.viewer, outcome, vault::viewer, vault::clearIfCurrent)
                    if (guest != null) {
                        listingReports.attach(guest)
                        listingReportChanged?.invoke(attempt, outcome, guest)
                        return@runOnUiThread
                    }
                    val activeViewer = vault.viewer()
                    if (listingReports.finish(activeViewer, attempt, outcome) || activeViewer != attempt.viewer) {
                        listingReportChanged?.invoke(attempt, outcome, null)
                    }
                }
            }
        }
        render()
    }
    private fun blockedPublishers() {
        shell("Éditeurs bloqués")
        val view = BlockedPublisherScreen(vault.viewer())
        val ticket = epoch
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }.also(content::addView)
        var invalid = false
        lateinit var refresh: () -> Unit
        lateinit var perform: (BlockedPublisherScreen.Request) -> Unit

        fun mounted() = !isDestroyed && ticket == epoch

        fun hideForNewSession(current: PublicPlaceViewer) {
            if (!mounted() || invalid) return
            invalid = true
            view.forget()
            list.removeAllViews()
            status.text = if (current.token == null) "Reconnectez-vous pour consulter les éditeurs bloqués."
                else "La session a changé. Ouvrez votre compte pour consulter la liste."
            list.addView(action("Ouvrir mon compte") { show("Compte") })
        }

        fun renderRows() {
            if (!mounted() || invalid) return
            val current = vault.viewer()
            if (!view.belongsTo(current)) { hideForNewSession(current); return }
            val rows = view.rowsFor(current) ?: return
            status.text = ""
            list.removeAllViews()
            if (rows.isEmpty()) list.addView(label("Aucun éditeur bloqué."))
            for (row in rows) {
                list.addView(action("Débloquer · ${row.label}") {
                    if (!mounted() || invalid) return@action
                    val activeViewer = vault.viewer()
                    if (!view.belongsTo(activeViewer)) { hideForNewSession(activeViewer); return@action }
                    view.beginDelete(activeViewer, row.id)?.let(perform)
                })
            }
        }

        perform = { request ->
            list.removeAllViews()
            status.text = if (request.deleteId == null) "Chargement de la liste…" else "Déblocage en cours…"
            worker.submit {
                val result = api.blockedPublishers(request)
                runOnUiThread {
                    if (!mounted() || invalid) return@runOnUiThread
                    val current = vault.viewer()
                    if (result == BlockedPublisherResult.ViewerChanged || !view.belongsTo(current)) {
                        hideForNewSession(current)
                        return@runOnUiThread
                    }
                    if (!view.finish(current, request, result)) return@runOnUiThread
                    when (result) {
                        is BlockedPublisherResult.Records -> renderRows()
                        BlockedPublisherResult.Deleted -> refresh()
                        BlockedPublisherResult.Unavailable -> {
                            status.text = if (request.deleteId == null) "Impossible de charger les éditeurs bloqués."
                                else "Impossible de confirmer le déblocage. Actualisez la liste pour vérifier."
                            list.addView(action("Actualiser la liste") { refresh() })
                        }
                        BlockedPublisherResult.ViewerChanged -> Unit
                    }
                }
            }
        }
        refresh = refresh@{
            if (!mounted() || invalid) return@refresh
            val current = vault.viewer()
            if (!view.belongsTo(current)) { hideForNewSession(current); return@refresh }
            view.beginRead(current)?.let(perform)
        }
        stopBlockedPublisherObservation = vault.observeSessionChanges {
            // Compare after SharedPreferences.apply() and the vault's generation update have both finished.
            list.post {
                if (mounted() && !invalid) {
                    val current = vault.viewer()
                    if (!view.belongsTo(current)) hideForNewSession(current)
                }
            }
        }
        refresh()
    }
    private fun finishAccountSignIn(token: String, handle: String) {
        val stored = runCatching { vault.save(token) }.isSuccess
        if (!stored && accountEntry is AccountEntry.CodeReady) {
            status.text = "La session n’a pas pu être enregistrée. Gardez ce code et réessayez."
            return
        }
        accountEntry = if (stored) AccountEntry.Ordinary else AccountEntry.VerifyLogin(handle)
        show("Compte")
        if (!stored) status.text = "La session n’a pas pu être enregistrée. Vérifiez en vous connectant."
    }

    private fun requestAccountWrite(operation: AccountOperation, handle: String, data: JSONObject) {
        // A pending write and its receipt belong to the account flow, not to a tab render.
        val entry = AccountEntry.AwaitingReceipt(handle)
        accountEntry = entry
        show("Compte")
        worker.submit {
            val result = runCatching { parseAccountReceipt(operation, handle, api.request("accounts/${operation.endpoint}", "POST", data)) }
            runOnUiThread {
                if (isDestroyed || accountEntry !== entry) return@runOnUiThread
                accountEntry = result.fold(
                    onSuccess = { receipt ->
                        if (receipt is AccountReceipt.Confirmed && receipt.recoveryCode != null) {
                            AccountEntry.CodeReady(entry.handle, receipt.token, receipt.recoveryCode)
                        } else AccountEntry.Unconfirmed(entry.handle)
                    },
                    onFailure = { error ->
                        val failure = error as? ApiFailure
                        if (unconfirmedAccountWrite(operation, failure?.status, failure?.json == true)) {
                            AccountEntry.Unconfirmed(entry.handle)
                        } else AccountEntry.Rejected(entry.handle, error.message ?: "Connexion impossible")
                    },
                )
                if (screen == "Compte") show("Compte")
            }
        }
    }

    private fun account() {
        val entry = accountEntry
        when (entry) {
            is AccountEntry.AwaitingReceipt -> {
                status.text = "Vérification du reçu en cours…"
                return
            }
            is AccountEntry.Unconfirmed -> {
                content.addView(label("Code de récupération non confirmé", 20f, true))
                content.addView(label("L’opération a peut-être déjà été effectuée. Essayez de vous connecter avec le mot de passe que vous venez de choisir avant de recommencer."))
                content.addView(action("Vérifier en me connectant") {
                    accountEntry = AccountEntry.VerifyLogin(entry.handle)
                    show("Compte")
                })
                return
            }
            is AccountEntry.CodeReady -> {
                content.addView(label("Conservez votre code de récupération", 20f, true))
                content.addView(label("Enregistrez ce code en lieu sûr. Il sert à retrouver votre compte si vous oubliez votre mot de passe."))
                content.addView(label(entry.code).apply { setTextIsSelectable(true) })
                content.addView(action("J’ai enregistré le code") {
                    finishAccountSignIn(entry.token, entry.handle)
                })
                return
            }
            AccountEntry.Ordinary, is AccountEntry.VerifyLogin, is AccountEntry.Rejected -> Unit
        }
        content.addView(action("Politique de confidentialité", availableWhileLoading=true) {
            val url = "https://qmaps.ca/privacy"
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
            } catch (_: ActivityNotFoundException) {
                status.text = "Ouvrez $url dans un navigateur pour consulter notre politique de confidentialité."
            }
        })
        content.addView(action("Supprimer mon compte QMAPS", availableWhileLoading=true) {
            val url = "https://qmaps.ca/compte/fermeture"
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
            } catch (_: ActivityNotFoundException) {
                status.text = "Ouvrez $url dans un navigateur pour supprimer votre compte."
            }
        })
        if(vault.read()!=null) {
            content.addView(action("Éditeurs bloqués") {blockedPublishers()})
            content.addView(action("Se déconnecter"){
                run({api.request("accounts/logout","POST")}){vault.save(null);show("Compte")}
            })
            run({api.request("me")}){status.text="Connecté · "+(it as JSONObject).getString("handle")}
            return
        }
        val user=input("Identifiant");val pass=input("Mot de passe (12 caractères minimum)",true)
        if (entry is AccountEntry.VerifyLogin) user.setText(entry.handle)
        if (entry is AccountEntry.Rejected) {
            user.setText(entry.handle)
            status.text = entry.reason
        }
        val render = epoch
        fun submit(operation: AccountOperation, recovery: String? = null) {
            if (epoch != render || accountEntry !== entry) return
            val handle = user.text.toString()
            val data=JSONObject().put("handle",handle).put("password",pass.text.toString())
            if(recovery!=null)data.put("recovery_code",recovery)
            if (operation.needsRecoveryCode) {
                requestAccountWrite(operation, handle, data)
                return
            }
            run({ parseAccountReceipt(operation, handle, api.request("accounts/${operation.endpoint}", "POST", data)) }) { result ->
                when (val receipt = result as AccountReceipt) {
                    AccountReceipt.Unconfirmed -> status.text = "Connexion non confirmée. Réessayez."
                    is AccountReceipt.Confirmed -> finishAccountSignIn(receipt.token, handle)
                }
            }
        }
        content.addView(action("Se connecter") { submit(AccountOperation.LOGIN) })
        if (entry is AccountEntry.VerifyLogin) {
            content.addView(action("Autres options de compte") {
                accountEntry = AccountEntry.Ordinary
                show("Compte")
            })
            return
        }
        content.addView(action("Créer un compte") { submit(AccountOperation.REGISTER) })
        val recovery=input("Code de récupération",true)
        content.addView(action("Remplacer le mot de passe") { submit(AccountOperation.RECOVER, recovery.text.toString()) })
    }
    private fun merchant() {
        val viewer = vault.viewer()
        run({api.requestForViewer("me/publication-terms", viewer.token)}) { result ->
            if (vault.viewer() != viewer) return@run
            val rules=result as JSONObject
            if (rules.getBoolean("accepted")) merchantForm(viewer) else {
                content.addView(label("Pour publier, vous devez accepter les conditions de QMAPS."))
                content.addView(action("Lire les conditions de publication") {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://qmaps.ca/terms")))
                })
                content.addView(action("J’accepte les conditions de publication") {
                    run({api.request("me/publication-terms","PUT",JSONObject().put("version",rules.getString("version")))}) {show("Commerce")}
                })
            }
        }
    }
    private fun merchantForm(viewer: PublicPlaceViewer) {
        val ticket = epoch
        merchantCreation.attach(viewer)
        merchantNews.attach(viewer)
        val name = input("Nom du commerce")
        val city = input("Ville")
        val address = input("Adresse")
        val note = label("", 14f).also(content::addView)
        var reading = false
        var readFailed = false
        var rendering = false
        lateinit var refresh: () -> Unit
        lateinit var render: () -> Unit

        fun current() = !isDestroyed && ticket == epoch && vault.viewer() == viewer

        val create = action("Créer ma fiche") {
            if (!current()) return@action
            val attempt = merchantCreation.begin(viewer) ?: return@action
            render()
            worker.submit {
                val result = api.createMerchantPlace(attempt.draft, attempt.viewer)
                runOnUiThread {
                    if (isDestroyed) return@runOnUiThread
                    if (result is MerchantPlaceOutcome.SessionRejected) {
                        val guest = clearExpiredMerchantPlaceSession(attempt.viewer, result, vault::viewer, vault::clearIfCurrent)
                        if (guest != null) {
                            merchantCreation.attach(guest)
                            show("Compte")
                            status.text = result.message
                        } else {
                            merchantCreation.finish(vault.viewer(), attempt, MerchantPlaceOutcome.ViewerChanged)
                        }
                        return@runOnUiThread
                    }
                    if (merchantCreation.finish(vault.viewer(), attempt, result)) {
                        merchantFormChanged?.invoke(result)
                    }
                }
            }
        }.also(content::addView)
        val reload = action("Actualiser mes commerces") { refresh() }.also(content::addView)
        val reviewed = action("J’ai vérifié mes commerces") {
            if (current() && !reading) {
                merchantCreation.acknowledgeReview(viewer)
                render()
            }
        }.also(content::addView)
        val owned = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }.also(content::addView)

        render = {
            val state = merchantCreation.outcome
            val draft = merchantCreation.draft
            rendering = true
            listOf(name to draft.name, city to draft.city, address to draft.address).forEach { (field, value) ->
                if (field.text.toString() != value) field.setText(value)
                field.isEnabled = !merchantCreation.sending
            }
            rendering = false
            create.isEnabled = merchantCreation.canSubmit
            reload.text = if (state == MerchantPlaceOutcome.Unconfirmed) "Vérifier mes commerces" else "Actualiser mes commerces"
            reload.visibility = if (state == MerchantPlaceOutcome.Unconfirmed || readFailed || merchantCreation.requiresRefresh) View.VISIBLE else View.GONE
            reload.isEnabled = !reading && !merchantCreation.sending
            reviewed.visibility = if (state == MerchantPlaceOutcome.Unconfirmed && merchantCreation.checkedAfterUnconfirmed) View.VISIBLE else View.GONE
            reviewed.isEnabled = !reading
            val confirmation = when {
                merchantCreation.sending -> "Création en cours…"
                state is MerchantPlaceOutcome.Confirmed -> "Fiche créée."
                state is MerchantPlaceOutcome.Rejected -> state.message
                state == MerchantPlaceOutcome.Unconfirmed ->
                    "Création non confirmée. La fiche existe peut-être déjà. Vérifiez vos commerces avant une nouvelle tentative."
                else -> ""
            }
            val listStatus = when {
                reading -> "Lecture de vos commerces…"
                readFailed -> "Impossible d’actualiser vos commerces."
                else -> ""
            }
            note.text = listOf(confirmation, listStatus).filter(String::isNotEmpty).joinToString("\n")
        }

        refresh = refresh@{
            if (!current() || reading || merchantCreation.sending) return@refresh
            val requested = merchantCreation.outcome
            reading = true
            readFailed = false
            render()
            worker.submit {
                val result = runCatching {
                    check(vault.viewer() == viewer)
                    val rows = api.requestForViewer("me/places", viewer.token) as JSONArray
                    (0 until rows.length()).map { i ->
                        val row = rows.getJSONObject(i)
                        row.getString("id") to row.getString("name")
                    }
                }
                runOnUiThread {
                    if (!current()) return@runOnUiThread
                    reading = false
                    result.onSuccess { places ->
                        if (!merchantCreation.acceptOwnedList(viewer, requested, places.map { it.first })) {
                            readFailed = true
                            render()
                            return@runOnUiThread
                        }
                        merchantNewsChanged.clear()
                        owned.removeAllViews()
                        for ((id, placeName) in places) {
                            owned.addView(label(placeName,20f,true))
                            merchantNewsForm(viewer, id, owned)
                        }
                    }.onFailure { readFailed = true }
                    render()
                }
            }
        }

        val updates = object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                if (rendering) return
                merchantCreation.edit(viewer, MerchantPlaceDraft(name.text.toString(), city.text.toString(), address.text.toString()))
                render()
            }
        }
        listOf(name, city, address).forEach { it.addTextChangedListener(updates) }
        merchantFormChanged = { result ->
            render()
            if (result is MerchantPlaceOutcome.Confirmed) refresh()
        }
        render()
        refresh()
    }

    private fun readMerchantNews(viewer: PublicPlaceViewer, placeId: String) {
        val read = merchantNews.beginRead(viewer, placeId) ?: return
        merchantNewsChanged[placeId]?.invoke()
        worker.submit {
            val posts = runCatching { api.merchantNewsFeed(placeId, viewer) }.getOrNull()
            runOnUiThread {
                if (!isDestroyed && merchantNews.finishRead(vault.viewer(), read, posts))
                    merchantNewsChanged[placeId]?.invoke()
            }
        }
    }

    private fun merchantNewsForm(viewer: PublicPlaceViewer, placeId: String, target: LinearLayout) {
        val ticket = epoch
        val title = input("Titre de l’actualité", target = target)
        val message = input("Texte de l’actualité", target = target)
        val note = label("", 14f).also(target::addView)
        var rendering = false
        var displayed: List<MerchantNewsPost>? = null
        lateinit var render: () -> Unit

        fun current() = !isDestroyed && ticket == epoch && vault.viewer() == viewer
        fun repaint() = merchantNewsChanged.values.toList().forEach { it() }

        val publish = action("Publier l’actualité") {
            if (!current()) return@action
            val attempt = merchantNews.begin(viewer, placeId) ?: return@action
            repaint()
            worker.submit {
                val outcome = api.publishMerchantNews(attempt.placeId, attempt.draft, attempt.viewer)
                runOnUiThread {
                    if (isDestroyed) return@runOnUiThread
                    if (outcome is MerchantNewsOutcome.SessionRejected) {
                        val guest = clearExpiredMerchantNewsSession(attempt.viewer, outcome, vault::viewer, vault::clearIfCurrent)
                        if (guest != null) {
                            merchantNews.attach(guest)
                            show("Compte")
                            status.text = outcome.message
                        } else {
                            merchantNews.finish(vault.viewer(), attempt, MerchantNewsOutcome.ViewerChanged)
                        }
                        return@runOnUiThread
                    }
                    if (merchantNews.finish(vault.viewer(), attempt, outcome)) {
                        repaint()
                        if (outcome is MerchantNewsOutcome.Confirmed && merchantNewsChanged.containsKey(placeId))
                            readMerchantNews(viewer, placeId)
                    }
                }
            }
        }.also(target::addView)
        val check = action("Vérifier les actualités") {
            if (current()) readMerchantNews(viewer, placeId)
        }.also(target::addView)
        val reviewed = action("J’ai vérifié les actualités") {
            if (current()) {
                merchantNews.acknowledgeReview(viewer, placeId)
                render()
            }
        }.also(target::addView)
        val feed = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }.also(target::addView)

        render = render@{
            if (!current()) return@render
            val state = merchantNews.state(placeId)
            val sending = merchantNews.sending(placeId)
            val reading = merchantNews.reading(placeId)
            val outcome = state.outcome
            rendering = true
            listOf(title to state.draft.title, message to state.draft.body).forEach { (field, value) ->
                if (field.text.toString() != value) field.setText(value)
                field.isEnabled = !sending
            }
            rendering = false
            publish.isEnabled = merchantNews.canPublish(viewer, placeId)
            check.text = if (outcome == MerchantNewsOutcome.Unconfirmed) "Vérifier les actualités" else "Actualiser les actualités"
            check.visibility = if (outcome == MerchantNewsOutcome.Unconfirmed ||
                (outcome is MerchantNewsOutcome.Confirmed && (state.posts == null || state.readFailed))) View.VISIBLE else View.GONE
            check.isEnabled = !reading && !sending
            reviewed.visibility = if (outcome == MerchantNewsOutcome.Unconfirmed &&
                state.posts != null && !state.readFailed && !reading) View.VISIBLE else View.GONE
            val confirmation = when {
                sending -> "Publication en cours…"
                outcome is MerchantNewsOutcome.Confirmed -> "Actualité publiée."
                outcome is MerchantNewsOutcome.Rejected -> outcome.message
                outcome == MerchantNewsOutcome.Unconfirmed ->
                    "Publication non confirmée. L’actualité existe peut-être déjà. Vérifiez les actualités avant une nouvelle tentative."
                else -> ""
            }
            val listStatus = when {
                reading -> "Lecture des actualités…"
                state.readFailed -> "Impossible d’actualiser les actualités."
                else -> ""
            }
            note.text = listOf(confirmation, listStatus).filter(String::isNotEmpty).joinToString("\n")
            if (displayed != state.posts) {
                displayed = state.posts
                feed.removeAllViews()
                state.posts?.let { posts ->
                    feed.addView(label(if (posts.isEmpty()) "Aucune actualité visible." else "Dernières actualités visibles", 14f, true))
                    posts.take(10).forEach { post ->
                        feed.addView(label(post.title, 14f, true))
                        feed.addView(label(post.body, 14f))
                    }
                }
            }
        }

        val updates = object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                if (!rendering && current()) {
                    merchantNews.edit(viewer, placeId, MerchantNewsDraft(title.text.toString(), message.text.toString()))
                    render()
                }
            }
        }
        listOf(title, message).forEach { it.addTextChangedListener(updates) }
        merchantNewsChanged[placeId] = render
        render()
    }
}
