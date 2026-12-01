package ca.qmaps.mobile.test

/** CI recovery only. Never click through a missing, unrelated, or still-pending catalogue. */
internal class CatalogueStartupRetry {
    var attempted = false
        private set

    fun clickOnce(catalogue: Boolean, loading: Boolean, click: (() -> Boolean)?): Boolean {
        if (attempted || !catalogue || loading || click == null) return false
        attempted = true
        return click()
    }
}

internal fun verifyCatalogueStartupRetry() {
    val gate = CatalogueStartupRetry()
    var clicks = 0
    val click = { clicks++; true }
    check(!gate.clickOnce(catalogue = false, loading = false, click = click))
    check(!gate.clickOnce(catalogue = true, loading = true, click = click))
    check(!gate.clickOnce(catalogue = true, loading = false, click = null))
    check(!gate.attempted && clicks == 0)
    check(gate.clickOnce(catalogue = true, loading = false, click = click))
    check(gate.attempted && clicks == 1)
    check(!gate.clickOnce(catalogue = true, loading = false, click = click) && clicks == 1)
    val ignored = CatalogueStartupRetry()
    check(!ignored.clickOnce(catalogue = true, loading = false) { false })
    check(ignored.attempted && !ignored.clickOnce(catalogue = true, loading = false, click = click))
}
