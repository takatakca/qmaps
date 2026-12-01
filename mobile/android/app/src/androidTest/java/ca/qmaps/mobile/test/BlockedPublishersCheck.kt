package ca.qmaps.mobile.test

import ca.qmaps.mobile.ApiFailure
import ca.qmaps.mobile.BlockedPublisher
import ca.qmaps.mobile.BlockedPublisherResult
import ca.qmaps.mobile.BlockedPublisherScreen
import ca.qmaps.mobile.PublicPlaceViewer
import ca.qmaps.mobile.readBlockedPublishers
import ca.qmaps.mobile.runBlockedPublisherRequest
import java.io.StringReader

private const val BLOCK = "50e23367-37f1-4898-9fa7-08bf1ca85466"
private val privateRows = listOf(BlockedPublisher(BLOCK, "Éditeur privé du compte A"))

fun verifyBlockedPublisherFlow() {
    val a = PublicPlaceViewer("fixture-a", 1)
    val b = PublicPlaceViewer("fixture-b", 2)
    val aba = PublicPlaceViewer("fixture-a", 3)
    val guest = PublicPlaceViewer(null, 2)
    val loaded = BlockedPublisherResult.Records(privateRows)
    val screen = BlockedPublisherScreen(a)
    var current = a
    var clears = 0
    val observed = mutableListOf<Pair<String, String>>()
    fun execute(request: BlockedPublisherScreen.Request, result: () -> BlockedPublisherResult) =
        runBlockedPublisherRequest(request, { current }, { captured ->
            clears++
            if (captured == current) guest.also { current = it } else null
        }) { path, method, bearer ->
            check(bearer == a.token) // No guest or newer-account request in the old screen.
            observed.add(method to path)
            result()
        }

    val first = checkNotNull(screen.beginRead(a))
    check(screen.rowsFor(a) == null && screen.beginRead(a) == null)
    check(screen.finish(a, first, execute(first) { loaded }))
    check(screen.rowsFor(a) == privateRows && screen.rowsFor(guest) == null)
    check(screen.rowsFor(b) == null && screen.rowsFor(aba) == null) { "Private publisher label crossed viewers" }
    check(screen.beginDelete(b, BLOCK) == null && screen.beginDelete(aba, BLOCK) == null)
    check(screen.beginDelete(a, "../other") == null)
    val staleDelete = checkNotNull(screen.beginDelete(a, BLOCK))
    check(screen.rowsFor(a) == null && screen.beginDelete(a, BLOCK) == null)
    current = aba
    check(execute(staleDelete) { error("Stale action was sent") } == BlockedPublisherResult.ViewerChanged)
    check(observed.size == 1)
    screen.forget()
    current = a

    fun loadRows() {
        val req = checkNotNull(screen.beginRead(a))
        check(screen.finish(a, req, execute(req) { loaded }))
    }
    loadRows()
    val delete = checkNotNull(screen.beginDelete(a, BLOCK))
    val expired = execute(delete) { throw ApiFailure(401, "Session expirée", json = true) }
    check(expired == BlockedPublisherResult.ViewerChanged && current == guest && clears == 1)
    check(!screen.finish(current, delete, expired) && screen.rowsFor(current) == null)
    check(observed.last() == ("DELETE" to "me/blocked-publishers/$BLOCK"))
    screen.forget()
    current = a

    for (error in listOf(ApiFailure(401, "Session expirée"), ApiFailure(401, "Connexion requise", json = true),
        ApiFailure(403, "Session expirée", json = true), IllegalStateException("Réponse perdue"))) {
        loadRows()
        val attempted = checkNotNull(screen.beginDelete(a, BLOCK))
        val failed = execute(attempted) { throw error }
        check(screen.finish(a, attempted, failed) && failed == BlockedPublisherResult.Unavailable)
        check(screen.rowsFor(a) == null && screen.beginDelete(a, BLOCK) == null && clears == 1)
        check(current == a)
    }
    val retry = checkNotNull(screen.beginRead(a))
    check(screen.finish(a, retry, execute(retry) { BlockedPublisherResult.Records(emptyList()) }))
    check(screen.rowsFor(a) == emptyList<BlockedPublisher>()) // A successful empty list is not unavailable.
    check(observed.last() == ("GET" to "me/blocked-publishers"))

    val late = checkNotNull(screen.beginRead(a))
    val result = execute(late) { current = b; loaded }
    check(result == BlockedPublisherResult.ViewerChanged && clears == 1)
    check(!screen.finish(b, late, result) && screen.rowsFor(b) == null)
    screen.forget()
    current = a
    val request = checkNotNull(screen.beginRead(a))
    val expiryForOldViewer = execute(request) {
        current = aba
        throw ApiFailure(401, "Session invalide", json = true)
    }
    check(expiryForOldViewer == BlockedPublisherResult.ViewerChanged && current == aba && clears == 1)
    check(!screen.finish(aba, request, expiryForOldViewer) && screen.rowsFor(aba) == null)

    screen.forget()
    current = a
    loadRows()
    val successfulDelete = checkNotNull(screen.beginDelete(a, BLOCK))
    val deleted = execute(successfulDelete) { BlockedPublisherResult.Deleted }
    check(screen.finish(a, successfulDelete, deleted) && deleted == BlockedPublisherResult.Deleted)
    check(screen.rowsFor(a) == null && screen.beginDelete(a, BLOCK) == null)
    val confirmWithGet = checkNotNull(screen.beginRead(a))
    check(screen.finish(a, confirmWithGet, execute(confirmWithGet) { BlockedPublisherResult.Records(emptyList()) }))
    check(observed.takeLast(2) == listOf("DELETE" to "me/blocked-publishers/$BLOCK", "GET" to "me/blocked-publishers"))
}

fun verifyBlockedPublishers() {
    verifyBlockedPublisherFlow()
    val exact = """{"id":"$BLOCK","label":"Éditeur privé du compte A"}"""
    check(readBlockedPublishers(StringReader("[$exact]")) == privateRows)
    check(readBlockedPublishers(StringReader("[]")).isEmpty())
    for (invalid in listOf("", "{}", "[$exact,$exact]", "[$exact] {}", "[null]", exact,
        """[{"id":"$BLOCK","label":123}]""", """[{"id":"not-a-uuid","label":"Éditeur"}]""",
        """[{"id":"$BLOCK","label":"Un","label":"Deux"}]""")) {
        check(runCatching { readBlockedPublishers(StringReader(invalid)) }.isFailure)
    }
}
