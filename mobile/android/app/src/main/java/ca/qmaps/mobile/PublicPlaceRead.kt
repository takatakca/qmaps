package ca.qmaps.mobile

private val placeIdPattern = Regex("[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}")

data class PublicPlaceViewer(val token: String?, val generation: Long)

class PublicPlaceRead<T> internal constructor(private val viewer: PublicPlaceViewer, private val result: Result<T>) {
    fun resultFor(currentViewer: PublicPlaceViewer): Result<T>? = result.takeIf { viewer == currentViewer }
}

// Authentication recovery is deliberately limited to this public place GET.
// A new viewer must never inherit a result fetched with an earlier session.
fun <T> loadPublicPlace(
    id: String,
    viewer: PublicPlaceViewer,
    clearIfCurrent: (PublicPlaceViewer) -> PublicPlaceViewer?,
    get: (String, String?) -> T
): PublicPlaceRead<T> {
    if (!placeIdPattern.matches(id)) {
        return PublicPlaceRead(viewer, Result.failure(IllegalArgumentException("Fiche introuvable")))
    }
    val path = "places/$id"
    val first = runCatching { get(path, viewer.token) }
    val error = first.exceptionOrNull() as? ApiFailure
    if (viewer.token != null && error?.status == 401 && error.json &&
        (error.message == "Session expirée" || error.message == "Session invalide")) {
        val guest = clearIfCurrent(viewer)
        if (guest != null) return PublicPlaceRead(guest, runCatching { get(path, null) })
    }
    return PublicPlaceRead(viewer, first)
}
