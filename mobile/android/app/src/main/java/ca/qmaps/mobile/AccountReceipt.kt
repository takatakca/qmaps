package ca.qmaps.mobile

import org.json.JSONObject

enum class AccountOperation(val endpoint: String, val needsRecoveryCode: Boolean) {
    LOGIN("login", false), REGISTER("register", true), RECOVER("recover", true)
}

sealed interface AccountReceipt {
    data class Confirmed(val token: String, val recoveryCode: String?) : AccountReceipt
    data object Unconfirmed : AccountReceipt
}

private val receiptValue = Regex("[A-Za-z0-9_-]{43}")
private val accountHandle = Regex("[a-z0-9][a-z0-9_-]{2,39}")

fun parseAccountReceipt(operation: AccountOperation, submittedHandle: String, value: Any?): AccountReceipt {
    val response = value as? JSONObject ?: return AccountReceipt.Unconfirmed
    // Match the server's lowercase/trim normalization without accepting a changed receipt handle.
    val expectedHandle = submittedHandle.lowercase().trim {
        it in '\u0009'..'\u000D' || it == ' ' || it == '\u00A0' || it == '\u1680' ||
            it in '\u2000'..'\u200A' || it == '\u2028' || it == '\u2029' || it == '\u202F' ||
            it == '\u205F' || it == '\u3000' || it == '\uFEFF'
    }
    if (!accountHandle.matches(expectedHandle) || response.opt("handle") != expectedHandle) {
        return AccountReceipt.Unconfirmed
    }
    val token = (response.opt("token") as? String)?.takeIf(receiptValue::matches)
        ?: return AccountReceipt.Unconfirmed
    val code = if (operation.needsRecoveryCode) {
        (response.opt("recovery_code") as? String)?.takeIf(receiptValue::matches)
            ?: return AccountReceipt.Unconfirmed
    } else null
    return AccountReceipt.Confirmed(token, code)
}

fun unconfirmedAccountWrite(operation: AccountOperation, status: Int?, jsonError: Boolean): Boolean =
    operation.needsRecoveryCode && (!jsonError || status == null || status !in 400..499)
