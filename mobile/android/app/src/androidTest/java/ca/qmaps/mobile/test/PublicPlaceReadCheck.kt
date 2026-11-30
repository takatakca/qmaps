package ca.qmaps.mobile.test

import ca.qmaps.mobile.ApiFailure
import ca.qmaps.mobile.PublicPlaceViewer
import ca.qmaps.mobile.loadPublicPlace

fun verifyPublicPlaceRead() {
    val id = "00000000-0000-4000-8000-000000000001"
    val path = "places/$id"
    var current = PublicPlaceViewer("expired", 0)
    val calls = mutableListOf<Pair<String, String?>>()
    val clears = mutableListOf<String>()

    fun switch(token: String?) {
        current = PublicPlaceViewer(token, current.generation + 1)
    }

    fun clear(expected: PublicPlaceViewer): PublicPlaceViewer? {
        clears += checkNotNull(expected.token)
        if (current != expected) return null
        switch(null)
        return current
    }

    val recovered = loadPublicPlace(id, current, ::clear) { route, viewer ->
        calls += route to viewer
        if (viewer != null) throw ApiFailure(401, "Session expirée", json = true)
        "Fiche publique"
    }
    check(calls == listOf(path to "expired", path to null) && clears == listOf("expired"))
    check(current.token == null && recovered.resultFor(current)?.getOrThrow() == "Fiche publique")
    check(recovered.resultFor(PublicPlaceViewer("new", current.generation)) == null)
    check(recovered.resultFor(PublicPlaceViewer(null, current.generation + 2)) == null)

    val rejected = listOf(
        null to ApiFailure(401, "Session expirée", json = true),
        "active" to ApiFailure(401, "Connexion requise", json = true),
        "active" to ApiFailure(401, "Session expirée", json = false),
        "active" to ApiFailure(403, "Interdit", json = true),
        "active" to ApiFailure(404, "Introuvable", json = true)
    )
    for ((viewer, error) in rejected) {
        switch(viewer)
        calls.clear()
        clears.clear()
        val failure = loadPublicPlace(id, current, ::clear) { route, authorization ->
            calls += route to authorization
            throw error
        }
        check(calls == listOf(path to viewer) && clears.isEmpty() && current.token == viewer)
        check(failure.resultFor(current)?.exceptionOrNull() === error)
    }

    switch("expired")
    calls.clear()
    clears.clear()
    val retryFailure = loadPublicPlace(id, current, ::clear) { route, viewer ->
        calls += route to viewer
        throw ApiFailure(401, "Session invalide", json = true)
    }
    check(calls == listOf(path to "expired", path to null) && clears == listOf("expired"))
    check((retryFailure.resultFor(current)?.exceptionOrNull() as ApiFailure).status == 401)

    switch("expired")
    calls.clear()
    clears.clear()
    val superseded = loadPublicPlace(id, current, ::clear) { route, viewer ->
        calls += route to viewer
        switch("new")
        throw ApiFailure(401, "Session expirée", json = true)
    }
    check(calls == listOf(path to "expired") && clears == listOf("expired") && current.token == "new")
    check(superseded.resultFor(current) == null)

    switch("expired")
    calls.clear()
    clears.clear()
    val switchedDuringRetry = loadPublicPlace(id, current, ::clear) { route, viewer ->
        calls += route to viewer
        if (viewer != null) throw ApiFailure(401, "Session expirée", json = true)
        switch("new")
        "Ne pas rendre cette réponse"
    }
    check(calls == listOf(path to "expired", path to null) && current.token == "new")
    check(switchedDuringRetry.resultFor(current) == null)

    calls.clear()
    clears.clear()
    val active = loadPublicPlace(id, current, ::clear) { route, viewer ->
        calls += route to viewer
        "Fiche personnalisée"
    }
    check(calls == listOf(path to "new") && clears.isEmpty())
    check(active.resultFor(current)?.getOrThrow() == "Fiche personnalisée")
    check(active.resultFor(PublicPlaceViewer(null, current.generation)) == null)
    check(active.resultFor(PublicPlaceViewer("autre", current.generation)) == null)

    val invalid = loadPublicPlace("../me/bookmarks", current, { error("Session touchée") }) { _, _ ->
        error("Route non publique appelée")
    }
    check(invalid.resultFor(current)?.exceptionOrNull() is IllegalArgumentException)
}
