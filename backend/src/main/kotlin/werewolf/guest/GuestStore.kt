package werewolf.guest

import java.sql.Timestamp
import java.time.Instant
import java.time.OffsetDateTime
import java.util.UUID
import org.springframework.jdbc.core.RowMapper
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Component
import org.springframework.stereotype.Repository

/** 모든 앱이 같은 시계로 판정한다. 테스트에서는 만료 경계의 한 시점에 고정할 수 있다. */
internal fun interface GuestClock {
    fun now(): Instant

    // 기본 조회는 SQL 안에서 시각을 판정한다. 테스트만 고정한 시각을 제공한다.
    fun fixedForRead(): Instant? = null
}

@Component
internal class PostgresGuestClock(private val jdbc: JdbcClient) : GuestClock {
    // 트랜잭션 시작 시각은 행 잠금 대기 중에 만료되는 경우를 놓친다.
    override fun now(): Instant =
        jdbc.sql("SELECT clock_timestamp()").query(OffsetDateTime::class.java).single().toInstant()
}

/** 브라우저 → 미종료 게스트 순서로 잠근 트랜잭션 안에서만 게스트와 접속 기록을 변경한다. */
@Repository
internal class GuestStore(private val jdbc: JdbcClient) {
    private val guestRow = RowMapper { row, _ ->
        Guest(
            id = row.getObject("guest_id", UUID::class.java),
            lastUsedAt = row.getTimestamp("last_used_at").toInstant(),
            expiresAt = row.getTimestamp("expires_at").toInstant(),
            inviter = row.getObject("inviter_id", UUID::class.java),
        )
    }

    fun registerBrowser(hash: ByteArray) {
        jdbc.sql("INSERT INTO guest_browser (identifier_hash) VALUES (?) ON CONFLICT (identifier_hash) DO NOTHING")
            .param(hash).update()
    }

    // 최초 INSERT 경합에서 이긴 트랜잭션의 커밋을 볼 수 있도록 READ COMMITTED의 다음 문장에서 잠근다.
    fun lockBrowser(hash: ByteArray): Long? =
        jdbc.sql("SELECT browser_id FROM guest_browser WHERE identifier_hash = ? FOR UPDATE")
            .param(hash).query(Long::class.javaObjectType).optional().orElse(null)

    fun findOpen(hash: ByteArray, fixed: Instant?): Guest? =
        jdbc.sql(
            """
            SELECT g.guest_id, g.last_used_at, g.expires_at, g.inviter_id
            FROM guest_browser b JOIN guest_account g USING (browser_id)
            WHERE b.identifier_hash = ? AND g.ended_at IS NULL
              AND g.expires_at > COALESCE(CAST(? AS timestamptz), clock_timestamp())
            """,
        ).param(hash).param(fixed?.let(Timestamp::from)).query(guestRow).optional().orElse(null)

    fun lockOpen(browserId: Long): Guest? =
        jdbc.sql(
            """
            SELECT guest_id, last_used_at, expires_at, inviter_id FROM guest_account
            WHERE browser_id = ? AND ended_at IS NULL FOR UPDATE
            """,
        ).param(browserId).query(guestRow).optional().orElse(null)

    /** 브라우저 잠금으로 순서 비교를 직렬화하고, 이미 적용한 요청 ID는 고유 키로 거른다. */
    fun recordNewVisit(browserId: Long, visit: Visit): Boolean =
        jdbc.sql(
            """
            INSERT INTO guest_visit (browser_id, request_id, visit_order)
            SELECT :browser, :request, :sequence
            WHERE NOT EXISTS (
                SELECT 1 FROM guest_visit WHERE browser_id = :browser AND visit_order >= :sequence
            )
            ON CONFLICT (browser_id, request_id) DO NOTHING
            """,
        ).param("browser", browserId)
            .param("request", visit.requestId)
            .param("sequence", visit.order)
            .update() == 1

    fun create(browserId: Long, now: Instant, inviter: UUID?): Guest =
        jdbc.sql(
            """
            INSERT INTO guest_account (browser_id, route, inviter_id, last_used_at, expires_at)
            VALUES (:browser, :route, :inviter, :now, CAST(:now AS timestamptz) + INTERVAL '168 hours')
            RETURNING guest_id, last_used_at, expires_at, inviter_id
            """,
        ).param("browser", browserId).param("route", if (inviter == null) "DIRECT" else "INVITE")
            .param("inviter", inviter).param("now", Timestamp.from(now)).query(guestRow).single()

    fun renew(id: UUID, now: Instant): Guest =
        jdbc.sql(
            """
            UPDATE guest_account
            SET last_used_at = :now, expires_at = CAST(:now AS timestamptz) + INTERVAL '168 hours'
            WHERE guest_id = :id AND ended_at IS NULL
            RETURNING guest_id, last_used_at, expires_at, inviter_id
            """,
        ).param("id", id).param("now", Timestamp.from(now)).query(guestRow).single()

    /** 호출자가 브라우저 행을 잠근 상태에서 새 이용이 확정된 경우에만 호출한다. */
    fun recordUse(browserId: Long) {
        check(jdbc.sql("UPDATE guest_browser SET last_activity_at=clock_timestamp() WHERE browser_id=?")
            .param(browserId).update() == 1)
    }

    fun end(id: UUID, now: Instant) {
        val rows = jdbc.sql("UPDATE guest_account SET ended_at = ? WHERE guest_id = ? AND ended_at IS NULL")
            .param(Timestamp.from(now)).param(id).update()
        check(rows == 1) { "잠근 게스트를 종료할 수 없습니다" }
    }
}
