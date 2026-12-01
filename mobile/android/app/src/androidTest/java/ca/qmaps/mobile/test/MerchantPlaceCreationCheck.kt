package ca.qmaps.mobile.test

import ca.qmaps.mobile.MerchantPlaceCreation
import ca.qmaps.mobile.MerchantPlaceDraft
import ca.qmaps.mobile.MerchantPlaceOutcome
import ca.qmaps.mobile.MerchantPlaceReply
import ca.qmaps.mobile.PublicPlaceViewer
import ca.qmaps.mobile.classifyMerchantPlaceReply
import ca.qmaps.mobile.clearExpiredMerchantPlaceSession
import ca.qmaps.mobile.submitMerchantPlace

private const val PLACE_ID = "50e23367-37f1-4898-9fa7-08bf1ca85466"
private val draft = MerchantPlaceDraft("\uFEFF Boutique Érable\t", "\u00A0Montréal\u3000", "88 rue de recette")
private val receipt = MerchantPlaceOutcome.Confirmed(PLACE_ID, "Boutique Érable", "Montréal")

fun verifyMerchantPlaceCreationModel() {
    val fields = mapOf("id" to PLACE_ID, "name" to receipt.name, "city" to receipt.city)
    fun classify(status: Int, mime: String? = "application/json; charset=utf-8",
                 data: Map<String, String>? = fields) = classifyMerchantPlaceReply(
        draft, MerchantPlaceReply(status, mime, "fixture")
    ) { _, _ -> data }

    check(classify(201) == receipt)
    for (status in listOf(200, 202, 204, 301, 307, 500, 504)) {
        check(classify(status) == MerchantPlaceOutcome.Unconfirmed) { "Status $status is not a creation receipt" }
    }
    check(classify(201, "text/html") == MerchantPlaceOutcome.Unconfirmed)
    check(classify(201, "application/jsonx") == MerchantPlaceOutcome.Unconfirmed)
    check(classify(201, null) == MerchantPlaceOutcome.Unconfirmed)
    for (bad in listOf(null, emptyMap(), fields - "id", fields + ("id" to "bad"),
        fields + ("id" to PLACE_ID.uppercase()), fields + ("name" to "Autre commerce"),
        fields + ("city" to "Montreal"), fields + ("name" to "Boutique Érable "))) {
        check(classify(201, data = bad) == MerchantPlaceOutcome.Unconfirmed)
    }
    val rejection = MerchantPlaceOutcome.Rejected("Nom de commerce requis")
    check(classify(400, data = mapOf("error" to rejection.message)) == rejection)
    check(classify(400, data = emptyMap()) == MerchantPlaceOutcome.Unconfirmed)
    check(classify(409, "text/html", mapOf("error" to rejection.message)) == MerchantPlaceOutcome.Unconfirmed)

    val viewer = PublicPlaceViewer("fixture-a", 1)
    val changed = PublicPlaceViewer("fixture-a", 2)
    val switched = PublicPlaceViewer("fixture-b", 2)

    fun expiryCase(
        result: MerchantPlaceOutcome,
        expectedClearCalls: Int,
        expectedGuest: PublicPlaceViewer? = null,
        changeDuringPost: PublicPlaceViewer? = null,
        changeBeforeClear: PublicPlaceViewer? = null,
        changeAfterClear: PublicPlaceViewer? = null
    ) {
        var current = viewer
        var postCount = 0
        var clearCount = 0
        val outcome = submitMerchantPlace(viewer, { current }) { token ->
            check(token == viewer.token) { "Creation cannot retry as guest or a different account" }
            postCount++
            changeDuringPost?.let { current = it }
            result
        }
        changeBeforeClear?.let { current = it }
        val guest = clearExpiredMerchantPlaceSession(viewer, outcome, { current }) { expected ->
            clearCount++
            check(expected == viewer)
            if (current != expected) null else {
                val cleared = PublicPlaceViewer(null, viewer.generation + 1)
                current = changeAfterClear ?: cleared
                cleared
            }
        }
        check(postCount == 1 && clearCount == expectedClearCalls && guest == expectedGuest)
        check(current == (changeAfterClear ?: expectedGuest ?: changeBeforeClear ?: changeDuringPost ?: viewer))
    }

    val expired = classify(401, data = mapOf("error" to "Session expirée"))
    val invalid = classify(401, data = mapOf("error" to "Session invalide"))
    check(expired == MerchantPlaceOutcome.SessionRejected("Session expirée"))
    check(invalid == MerchantPlaceOutcome.SessionRejected("Session invalide"))
    expiryCase(expired, expectedClearCalls = 1, expectedGuest = PublicPlaceViewer(null, 2))
    expiryCase(invalid, expectedClearCalls = 1, expectedGuest = PublicPlaceViewer(null, 2))
    expiryCase(classify(401, "text/html", mapOf("error" to "Session expirée")), expectedClearCalls = 0)
    expiryCase(classify(401, data = null), expectedClearCalls = 0)
    expiryCase(classify(401, data = mapOf("error" to "Session expirée ")), expectedClearCalls = 0)
    expiryCase(classify(403, data = mapOf("error" to "Session invalide")), expectedClearCalls = 0)
    expiryCase(expired, expectedClearCalls = 0, changeDuringPost = switched)
    expiryCase(expired, expectedClearCalls = 0, changeDuringPost = changed)
    expiryCase(invalid, expectedClearCalls = 1, changeBeforeClear = switched)
    expiryCase(invalid, expectedClearCalls = 1, changeBeforeClear = changed)
    expiryCase(invalid, expectedClearCalls = 1, changeAfterClear = PublicPlaceViewer("fixture-b", 3))

    var current = viewer
    var sends = 0
    val transport = submitMerchantPlace(viewer, { current }) {
        check(it == viewer.token)
        sends++
        error("Réponse réseau perdue")
    }
    check(transport == MerchantPlaceOutcome.Unconfirmed && sends == 1)
    val stale = submitMerchantPlace(viewer, { current }) {
        sends++
        current = changed
        receipt
    }
    check(stale == MerchantPlaceOutcome.ViewerChanged && sends == 2)
    check(submitMerchantPlace(viewer, { current }) { sends++; receipt } == MerchantPlaceOutcome.ViewerChanged)
    check(submitMerchantPlace(PublicPlaceViewer(null, 3), { current }) { sends++; receipt } ==
        MerchantPlaceOutcome.ViewerChanged)
    check(sends == 2)

    val flow = MerchantPlaceCreation()
    flow.attach(viewer)
    check(flow.begin(viewer) == null)
    flow.edit(viewer, draft)
    val first = checkNotNull(flow.begin(viewer))
    flow.edit(viewer, draft.copy(name = "Édition pendant l’envoi"))
    check(flow.begin(viewer) == null && first.draft == draft && flow.draft == draft)
    check(flow.finish(viewer, first, MerchantPlaceOutcome.Unconfirmed))
    flow.attach(viewer)
    check(flow.draft == draft && flow.outcome == MerchantPlaceOutcome.Unconfirmed)
    flow.acknowledgeReview(viewer)
    check(flow.begin(viewer) == null)
    check(!flow.acceptOwnedList(viewer, null, listOf(PLACE_ID))) // initial read, not a verification
    check(flow.acceptOwnedList(viewer, MerchantPlaceOutcome.Unconfirmed, listOf(PLACE_ID)))
    check(flow.outcome == MerchantPlaceOutcome.Unconfirmed && flow.begin(viewer) == null)
    flow.acknowledgeReview(viewer)
    val rejected = checkNotNull(flow.begin(viewer))
    check(flow.finish(viewer, rejected, rejection) && flow.draft == draft)
    val fresh = checkNotNull(flow.begin(viewer))
    check(flow.finish(viewer, fresh, receipt))
    check(flow.draft == MerchantPlaceDraft() && flow.requiresRefresh)
    check(!flow.acceptOwnedList(viewer, receipt, listOf("other-place")))
    check(flow.outcome == receipt && flow.begin(viewer) == null) // reload, not another write
    flow.edit(viewer, draft.copy(name = "Autre nouvelle fiche"))
    check(flow.canSubmit) // a new draft does not depend on the previous receipt's reload
    check(flow.acceptOwnedList(viewer, receipt, listOf(PLACE_ID)))
    check(flow.outcome == receipt && !flow.requiresRefresh)

    val superseded = checkNotNull(flow.begin(viewer))
    flow.attach(changed)
    check(!flow.finish(changed, superseded, receipt))
    check(flow.draft == MerchantPlaceDraft() && flow.outcome == null && !flow.sending)
}

fun verifyMerchantPlaceCreation() {
    verifyMerchantPlaceCreationModel()
    val exact = """ {"id":"$PLACE_ID","name":"Boutique \u00c9rable","city":"Montréal"} """
    fun parse(raw: String, status: Int = 201, mime: String = "application/json") =
        classifyMerchantPlaceReply(draft, MerchantPlaceReply(status, mime, raw))

    check(parse(exact, mime = "application/json; charset=UTF-8") == receipt)
    check(parse("""{"city":"Montréal","name":"Boutique Érable","id":"$PLACE_ID"}""") == receipt)
    for (bad in listOf("", "{}", "[]", """[ $exact ]""", "$exact {}", "<html></html>",
        exact.replace("\"id\"", "id"), exact.replace('"', '\''), exact.replace("\"$PLACE_ID\"", "123"),
        exact.replace("\"Montréal\"", "null"), exact.replace("\"Montréal\"", "true"),
        exact.replace("\"Montréal\"", "\"Montréal\",\"city\":\"Montréal\""))) {
        check(parse(bad) == MerchantPlaceOutcome.Unconfirmed)
    }
    check(parse("""{"error":"Ville requise"}""", 400) == MerchantPlaceOutcome.Rejected("Ville requise"))
    check(parse("""{'error':'Ville requise'}""", 400) == MerchantPlaceOutcome.Unconfirmed)
    check(parse("""{"error":"Session expirée"}""", 401) == MerchantPlaceOutcome.SessionRejected("Session expirée"))
    check(parse("""{"error":"Session expirée"}""", 401, "text/html") == MerchantPlaceOutcome.Unconfirmed)
    check(parse("""{'error':'Session expirée'}""", 401) == MerchantPlaceOutcome.Unconfirmed)
}
