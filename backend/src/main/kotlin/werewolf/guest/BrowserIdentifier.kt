package werewolf.guest

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/** 서버가 발급하는 256비트 브라우저 식별자. 계정 ID와 독립적이며 원문은 쿠키 경계에서만 다룬다. */
internal class BrowserIdentifier private constructor(private val value: String) {
    companion object {
        private val random = SecureRandom()
        private val encoder = Base64.getUrlEncoder().withoutPadding()
        private val cookieFormat = Regex("[A-Za-z0-9_-]{43}")

        fun issue(): BrowserIdentifier {
            val bytes = ByteArray(32)
            random.nextBytes(bytes)
            return BrowserIdentifier(encoder.encodeToString(bytes))
        }

        /** 동일한 32바이트에 여러 문자열 표현이 생기지 않도록 발급 형식과 일치할 때만 복원한다. */
        fun fromCookie(value: String): BrowserIdentifier? {
            if (!cookieFormat.matches(value)) return null
            val bytes = Base64.getUrlDecoder().decode(value)
            return if (encoder.encodeToString(bytes) == value) BrowserIdentifier(value) else null
        }
    }

    fun cookieValue(): String = value

    fun digest(): ByteArray = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.US_ASCII))

    override fun toString(): String = "BrowserIdentifier([redacted])"
}
