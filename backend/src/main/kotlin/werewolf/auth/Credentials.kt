package werewolf.auth

import java.text.Normalizer
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Semaphore
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder
import org.springframework.stereotype.Service
import werewolf.guest.BrowserIdentifier
import werewolf.web.Rejected

/** 원문과 해시는 toString에 포함하지 않는다. 로그인·가입에서 같은 정규화를 사용한다. */
internal class Credentials(val nickname: String, val password: String, val requestId: UUID? = null, val invitation: String? = null)

internal object Input {
    fun nickname(value: String) = value.matches(Regex("[가-힣A-Za-z0-9]{2,12}"))

    fun normalize(value: String): String {
        if (value.length > 1024) throw Rejected("LENGTH", 400)
        val n = Normalizer.normalize(value, Normalizer.Form.NFC)
        if (n.codePointCount(0, n.length) !in 15..64) throw Rejected("LENGTH", 400)
        if (n.codePoints().anyMatch {
                Character.isISOControl(it) || it == 0x2028 || it == 0x2029 || it in 0xd800..0xdfff
            }) throw Rejected("CHARACTER", 400)
        return n
    }
}

internal class Account(val id: UUID, val nickname: String, val hash: String)

/** 공유 DB에서 인증 예산을 차감한다. 고비용 해시는 업무 트랜잭션·행 잠금 밖에서 처리한다. */
@Service
internal class CredentialsService(private val jdbc: JdbcClient) {
    private val encoder = Argon2PasswordEncoder(16, 32, 1, 19456, 2)
    private val slots = Semaphore(2)
    private val dummy by lazy { encoder.encode(UUID.randomUUID().toString()) }

    /** 등록된 브라우저의 예산을 먼저 검사해 한 곳의 반복 실패가 공통 해시 예산을 전부 쓰지 못하게 한다. */
    fun admit(browser: BrowserIdentifier) {
        val id = jdbc.sql("SELECT browser_id FROM guest_browser WHERE identifier_hash=?")
            .param(browser.digest()).query(Long::class.java).optional().orElseThrow { Rejected("BROWSER") }
        limit("browser:$id", 12)
        limit("auth", 60)
    }

    fun limit(key: String, max: Int) {
        val attempts = jdbc.sql(
            """
            INSERT INTO auth_attempt(bucket,period,attempts) VALUES (?,date_trunc('minute',clock_timestamp()),1)
            ON CONFLICT(bucket) DO UPDATE SET period=excluded.period,
                attempts=CASE WHEN auth_attempt.period=excluded.period THEN auth_attempt.attempts+1 ELSE 1 END
            RETURNING attempts
            """,
        ).param(key).query(Int::class.java).single()
        if (attempts > max) throw Rejected("RATE", 429)
    }

    fun find(name: String): Account? =
        jdbc.sql("SELECT member_id,nickname,password_hash FROM member_account WHERE lower(nickname COLLATE \"C\")=?")
            .param(name.lowercase(Locale.ROOT)).query { r, _ ->
                Account(r.getObject(1, UUID::class.java), r.getString(2), r.getString(3))
            }.optional().orElse(null)

    fun login(input: Credentials): Account {
        val invalid = Rejected("LOGIN", 401)
        if (!Input.nickname(input.nickname)) throw invalid
        val pass = try { Input.normalize(input.password) } catch (_: Rejected) { throw invalid }
        val found = find(input.nickname)
        val ok = expensive { encoder.matches(pass, found?.hash ?: dummy) }
        if (!ok || found == null) throw invalid
        return found
    }

    fun encode(password: String): String = expensive { checkNotNull(encoder.encode(Input.normalize(password))) }

    private fun <T> expensive(action: () -> T): T {
        if (!slots.tryAcquire()) throw Rejected("RETRY", 503)
        return try { action() } finally { slots.release() }
    }
}
