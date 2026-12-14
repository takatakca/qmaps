package ca.qmaps.mobile.test

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import android.graphics.Bitmap
import java.io.File
import java.text.Normalizer
import ca.qmaps.mobile.R
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.TextView
import ca.qmaps.mobile.MainActivity

/** Runs against the installed APK and its real activity on the emulator. */
class JourneyInstrumentation : Instrumentation() {
    override fun onCreate(arguments: Bundle?) {
        super.onCreate(arguments)
        start()
    }

    override fun onStart() {
        val result = runCatching {
            verifyFlexsSourceCredit()
            verifyAccountReceipt()
            verifyMerchantPlaceCreation()
            verifyMerchantNewsPublication()
            verifyGuestWaitlist()
            verifyListingReport()
            verifyBlockedPublishers()
            verifyDirectoryPages()
            verifyPublicPlaceRead()
            verifyPlaceClaimHandoff()
            verifyCatalogueStartupRetry()
            val launch = Intent(targetContext, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            val activity = startActivitySync(launch)
            try {
                fun sceneRoot() = activity.window.decorView
                // A submitted field can already be blank on the previous (filtered) screen.
                // Wait for the catalogue created by Rechercher before accepting any cards.
                fun catalogueCard(retry: CatalogueStartupRetry, submittedField: EditText? = null): View? {
                    if (activity.isFinishing || activity.isDestroyed) return null
                    val root = sceneRoot()
                    if (!root.isAttachedToWindow || !root.isShown || submittedField?.isAttachedToWindow == true) return null
                    val field = root.findViewWithTag<EditText>("qmaps-city-search") ?: return null
                    if (!field.isShown || field.text.isNotEmpty() || root.findText("Rechercher") == null) return null
                    if (root.findText("Chargement…") != null) return null
                    root.findViewById<View>(R.id.catalogue_place)?.takeIf { it.isShown }?.let { return it }
                    val button = root.findText("Réessayer")?.takeIf { it.isEnabled && it.isClickable }
                    if (button != null && retry.clickOnce(catalogue = true, loading = false, click = button::performClick)) {
                        android.util.Log.i("QmapsJourney", "Réessayer exécuté sur le catalogue sans filtre")
                    }
                    return null
                }
                val startupRetry = CatalogueStartupRetry()
                awaitScreen("Catalogue chargé", diagnostics = {
                    onUi { catalogueDiagnostics(sceneRoot(), startupRetry.attempted) }
                }) { catalogueCard(startupRetry) != null }

                fun searchCity(value: String): EditText {
                    lateinit var submittedField: EditText
                    awaitScreen("Commande de recherche du catalogue", diagnostics = {
                        onUi { catalogueDiagnostics(sceneRoot(), startupRetry.attempted) }
                    }) {
                        val root = sceneRoot()
                        if (activity.isFinishing || activity.isDestroyed || !root.isAttachedToWindow || !root.isShown) {
                            return@awaitScreen false
                        }
                        val field = root.findViewWithTag<EditText>("qmaps-city-search")
                            ?.takeIf { it.isShown && it.isEnabled } ?: return@awaitScreen false
                        val button = root.findText("Rechercher")
                            ?.takeIf { it.isEnabled && it.isClickable } ?: return@awaitScreen false
                        if (field.text.toString() != value) field.setText(value)
                        if (!field.isAttachedToWindow || !field.isShown || !field.isEnabled ||
                            !button.isAttachedToWindow || !button.isShown || !button.isEnabled || !button.isClickable) {
                            return@awaitScreen false
                        }
                        check(button.performClick()) { "La commande de recherche n’a pas exécuté le clic." }
                        submittedField = field
                        true
                    }
                    return submittedField
                }
                searchCity("Qmaps-ville-inexistante-zz")
                awaitScreen("Aucun commerce dans cette ville") {
                    sceneRoot().findText("Aucun commerce.") != null && sceneRoot().findViewById<View>(R.id.catalogue_place) == null
                }
                searchCity("  Montreal  ")
                awaitScreen("Résultats de Montréal") {
                    val first = sceneRoot().findViewById<View>(R.id.catalogue_place)
                    val results = first?.parent as? ViewGroup ?: return@awaitScreen false
                    val cards = (0 until results.childCount).map(results::getChildAt)
                        .filter { it.id == R.id.catalogue_place }
                    cards.isNotEmpty() && cards.all { card ->
                        val label = (card as ViewGroup).getChildAt(1) as TextView
                        val city = Normalizer.normalize(label.text, Normalizer.Form.NFD)
                            .replace(Regex("\\p{M}+"), "")
                        city.equals("Montreal", ignoreCase = true)
                    } && sceneRoot().findText("Chargement…") == null
                }
                val submittedField = searchCity("")
                val resetRetry = CatalogueStartupRetry()
                fun resetDiagnostics() = onUi {
                    catalogueDiagnostics(sceneRoot(), resetRetry.attempted) +
                        ", submittedFieldAttached=${submittedField.isAttachedToWindow}"
                }
                awaitScreen("Retour au catalogue avec recherche réinitialisée", ::resetDiagnostics) {
                    catalogueCard(resetRetry, submittedField) != null
                }
                capture(activity, "accueil")
                // PixelCopy may span several frames. Recheck the card on the UI thread before opening it.
                awaitScreen("Ouverture d’une fiche depuis le catalogue", ::resetDiagnostics) {
                    catalogueCard(resetRetry, submittedField)?.performClick() == true
                }
                awaitScreen("Fiche chargée", diagnostics = { onUi { detailDiagnostics(sceneRoot()) } }) {
                    sceneRoot().findText("Enregistrer dans mes favoris") != null &&
                        sceneRoot().findText("Chargement…") == null
                }
                capture(activity, "fiche")
                onUi { check(checkNotNull(sceneRoot().findText("Compte")).performClick()) }
                awaitScreen("Compte") {
                    sceneRoot().findText("Se connecter") != null &&
                        sceneRoot().findText("Politique de confidentialité") != null &&
                        sceneRoot().findText("Supprimer mon compte QMAPS") != null
                }
                verifyAccountLegalLinks(sceneRoot())
                capture(activity, "compte")
            } finally {
                runOnMainSync { activity.finish() }
            }
        }
        val response = Bundle().apply {
            putString("qmaps_result", if (result.isSuccess) "passed" else "failed")
            putString("stream", result.exceptionOrNull()?.stackTraceToString() ?: "Discovery and account verified")
        }
        finish(if (result.isSuccess) Activity.RESULT_OK else Activity.RESULT_CANCELED, response)
    }

    // Intercept the outgoing activity instead of starting a browser or making a request.
    private fun verifyAccountLegalLinks(root: View) {
        val opened = mutableListOf<Intent>()
        val monitor = object : Instrumentation.ActivityMonitor() {
            override fun onStartActivity(intent: Intent): Instrumentation.ActivityResult {
                opened.add(Intent(intent))
                return Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null)
            }
        }
        addMonitor(monitor)
        try {
            onUi {
                for ((label, expected) in listOf(
                    "Politique de confidentialité" to "https://qmaps.ca/privacy",
                    "Supprimer mon compte QMAPS" to "https://qmaps.ca/compte/fermeture",
                )) {
                    opened.clear()
                    val link = checkNotNull(root.findText(label))
                    check(link.isEnabled && link.isClickable && link.performClick())
                    val intent = opened.single()
                    check(intent.action == Intent.ACTION_VIEW && intent.dataString == expected)
                    check(intent.clipData == null && intent.selector == null)
                    // The framework may provide the app's public referrer. No other extras are allowed.
                    val extras = intent.extras
                    check(extras == null || extras.keySet().all {
                        it == Intent.EXTRA_REFERRER && extras.get(it)?.toString() == "android-app://ca.qmaps.mobile"
                    })
                }
            }
        } finally {
            removeMonitor(monitor)
        }
    }

    private fun <T> onUi(operation: () -> T): T {
        var result: Result<T>? = null
        runOnMainSync { result = runCatching(operation) }
        return checkNotNull(result).getOrThrow()
    }

    private fun catalogueDiagnostics(root: View, attempted: Boolean): String =
        "attached=${root.isAttachedToWindow}, shown=${root.isShown}, focused=${root.hasWindowFocus()}, " +
            "catalogue=${root.findViewWithTag<EditText>("qmaps-city-search") != null}, " +
            "cityEmpty=${root.findViewWithTag<EditText>("qmaps-city-search")?.text?.isEmpty()}, " +
            "searchReady=${root.findText("Rechercher")?.let { it.isEnabled && it.isClickable } == true}, " +
            "cardFound=${root.findViewById<View>(R.id.catalogue_place) != null}, " +
            "cardShown=${root.findViewById<View>(R.id.catalogue_place)?.isShown == true}, " +
            "loading=${root.findText("Chargement…") != null}, retry=${root.findText("Réessayer") != null}, " +
            "restart=${root.findText("Relancer la recherche") != null}, " +
            "empty=${root.findText("Aucun commerce.") != null}, retryAttempted=$attempted"

    private fun detailDiagnostics(root: View): String =
        "attached=${root.isAttachedToWindow}, shown=${root.isShown}, detail=${root.findText("Fiche du commerce") != null}, " +
            "favorite=${root.findText("Enregistrer dans mes favoris") != null}, loading=${root.findText("Chargement…") != null}, " +
            "notFound=${root.findText("Introuvable") != null || root.findText("Fiche introuvable") != null}, " +
            "unavailable=${listOf("Connexion impossible", "Service indisponible", "Requête impossible").any { root.findText(it) != null }}"

    private fun awaitScreen(name: String, diagnostics: (() -> String)? = null, ready: () -> Boolean) {
        val deadline = SystemClock.elapsedRealtime() + 45000
        while (SystemClock.elapsedRealtime() < deadline) {
            if (onUi(ready)) {
                waitForIdleSync()
                return
            }
            SystemClock.sleep(200)
        }
        val suffix = diagnostics?.let { " (${it()})" }.orEmpty()
        error("Écran non chargé : $name$suffix")
    }

    private fun awaitCaptureFrame(root: View, name: String) {
        val rendered = CountDownLatch(1)
        onUi {
            check(root.isAttachedToWindow && root.isShown) { "Fenêtre QMAPS masquée : $name" }
            if (android.os.Build.VERSION.SDK_INT >= 29 && root.isHardwareAccelerated) {
                root.viewTreeObserver.registerFrameCommitCallback { rendered.countDown() }
            } else {
                root.postOnAnimation { root.postOnAnimation { rendered.countDown() } }
            }
            root.invalidate()
        }
        check(rendered.await(15, TimeUnit.SECONDS)) { "Aucune nouvelle image de la fenêtre QMAPS : $name" }
    }

    private fun capture(activity: Activity, name: String) {
        val window = activity.window
        val root = window.decorView
        val handler = Handler(Looper.getMainLooper())
        for (attempt in 1..2) {
            awaitCaptureFrame(root, name)
            val shot = onUi { Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888) }
            val ready = CountDownLatch(1)
            var result = PixelCopy.ERROR_UNKNOWN
            try {
                onUi {
                    PixelCopy.request(window, shot, { outcome ->
                        result = outcome
                        ready.countDown()
                    }, handler)
                }
                check(ready.await(15, TimeUnit.SECONDS)) { "PixelCopy sans réponse : $name (essai $attempt)" }
                if (result == PixelCopy.SUCCESS) {
                    File(targetContext.cacheDir, "qmaps-$name.png").outputStream().use {
                        check(shot.compress(Bitmap.CompressFormat.PNG, 100, it))
                    }
                    return
                }
                val retryable = result == PixelCopy.ERROR_SOURCE_NO_DATA || result == PixelCopy.ERROR_TIMEOUT ||
                    result == PixelCopy.ERROR_UNKNOWN
                check(attempt == 1 && retryable) { "Capture de la fenêtre QMAPS impossible : $name ($result, essai $attempt)" }
                android.util.Log.i("QmapsJourney", "Nouvelle capture de $name après PixelCopy $result")
            } finally {
                // A timed-out copy may still hold its destination bitmap.
                if (ready.count == 0L) shot.recycle()
            }
        }
    }

    private fun View.findText(label: String): TextView? {
        if (this is TextView && isShown && text.toString() == label) return this
        if (this is ViewGroup) {
            for (index in 0 until childCount) {
                getChildAt(index).findText(label)?.let { return it }
            }
        }
        return null
    }
}
