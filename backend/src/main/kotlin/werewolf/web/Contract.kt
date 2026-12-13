package werewolf.web

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import java.util.UUID
import org.springframework.dao.DataAccessException
import org.springframework.http.ResponseEntity
import org.springframework.http.ResponseCookie
import org.springframework.http.converter.HttpMessageNotReadableException
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.RestControllerAdvice
import org.springframework.transaction.TransactionException
import werewolf.guest.BrowserIdentifier

internal const val GUEST_COOKIE = "__Host-werewolf-guest"

internal class Rejected(val code: String, val status: Int = 409) : RuntimeException(code)

/** 오류에 쿼리, 식별자, 원문 입력을 포함하지 않는다. */
@RestControllerAdvice
internal class Errors {
    @ExceptionHandler(Rejected::class)
    fun reject(ex: Rejected) = ResponseEntity.status(ex.status).body(mapOf("code" to ex.code))

    @ExceptionHandler(DataAccessException::class, TransactionException::class)
    fun unavailable() = ResponseEntity.status(503).body(mapOf("code" to "RETRY"))

    @ExceptionHandler(HttpMessageNotReadableException::class)
    fun malformed() = ResponseEntity.badRequest().body(mapOf("code" to "INPUT"))
}

/** actor는 화면 세대 비교용이다. 소유권은 서버가 매번 쿠키와 현재 DB 행으로 결정한다. */
internal data class State(
    val actor: UUID? = null, val nickname: String? = null, val invitation: UUID? = null,
    val score: Long = 0, val revision: Long = 0, val next: Long = 0,
)

internal fun HttpServletRequest.browser(): BrowserIdentifier? =
    cookies?.singleOrNull { it.name == GUEST_COOKIE }?.value?.let(BrowserIdentifier::fromCookie)

internal fun HttpServletRequest.requireBrowser(): BrowserIdentifier = browser() ?: throw Rejected("BROWSER")

internal fun HttpServletResponse.issue(browser: BrowserIdentifier) {
    addHeader("Set-Cookie", ResponseCookie.from(GUEST_COOKIE, browser.cookieValue())
        .secure(true).httpOnly(true).sameSite("Lax").path("/").maxAge(604800).build().toString())
}
