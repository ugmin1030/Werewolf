package werewolf.guest

import ch.qos.logback.classic.Logger
import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.core.read.ListAppender
import java.sql.SQLException
import java.time.Duration
import java.time.Instant
import java.time.temporal.ChronoUnit.MICROS
import java.util.UUID
import org.junit.jupiter.api.AfterAll
import org.junit.jupiter.api.Assertions.assertArrayEquals
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.TestInstance
import org.slf4j.LoggerFactory
import org.springframework.boot.SpringApplication
import org.springframework.context.ConfigurableApplicationContext
import org.springframework.context.annotation.Primary
import org.springframework.dao.DataAccessException
import org.springframework.dao.DuplicateKeyException
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.transaction.PlatformTransactionManager
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import org.testcontainers.postgresql.PostgreSQLContainer
import werewolf.WerewolfApplication

/** 명시적으로 등록한 테스트 시계만 고정할 수 있다. 기본 경로는 실제 PostgreSQL 시계를 호출한다. */
@Primary
internal class TestGuestClock(private val database: PostgresGuestClock) : GuestClock {
    @Volatile
    var fixed: Instant? = null

    override fun fixedForRead(): Instant? = fixed
    override fun now(): Instant = fixed ?: database.now()
}

@Testcontainers
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DirectGuestIntegrationTest {
    companion object {
        @Container
        @JvmField
        val postgres = PostgreSQLContainer("postgres:17-alpine")
    }

    private lateinit var app: ConfigurableApplicationContext
    private lateinit var service: GuestService
    private lateinit var clock: TestGuestClock
    private lateinit var jdbc: JdbcTemplate
    private lateinit var contention: PostgresContention
    private lateinit var browser: BrowserIdentifier
    private val lifetime = Duration.ofHours(168)
    private val start = Instant.parse("2026-12-01T00:00:00Z")

    @BeforeAll
    fun startApp() {
        app = SpringApplication(WerewolfApplication::class.java, TestGuestClock::class.java).run(
            "--server.address=127.0.0.1", "--server.port=0",
            "--spring.datasource.url=${postgres.jdbcUrl}",
            "--spring.datasource.username=${postgres.username}",
            "--spring.datasource.password=${postgres.password}",
            "--spring.flyway.url=${postgres.jdbcUrl}",
            "--spring.flyway.user=${postgres.username}",
            "--spring.flyway.password=${postgres.password}",
            "--spring.datasource.hikari.schema=public", "--spring.flyway.schemas=public",
        )
        service = app.getBean(GuestService::class.java)
        clock = app.getBean(TestGuestClock::class.java)
        jdbc = app.getBean(JdbcTemplate::class.java)
        contention = PostgresContention(jdbc, app.getBean(PlatformTransactionManager::class.java))
    }

    @AfterAll
    fun closeApp() {
        if (::app.isInitialized) app.close()
    }

    @BeforeEach
    fun newBrowser() {
        browser = BrowserIdentifier.issue()
        clock.fixed = null
    }

    @Test
    fun `first confirmed visit uses database time and a different browser cannot access the account`() {
        assertNull(service.current(browser))
        assertEquals(0, browserCount())
        val before = clock.now()
        val original = confirm(1)
        assertTrue(original.lastUsedAt in before..clock.now())
        assertEquals(original.lastUsedAt.plus(lifetime), original.expiresAt)
        val restored = requireNotNull(BrowserIdentifier.fromCookie(browser.cookieValue()))
        assertEquals(original, service.current(restored))
        assertEquals("DIRECT", jdbc.queryForObject("SELECT route FROM guest_account WHERE guest_id = ?", String::class.java, original.id))

        val other = BrowserIdentifier.issue()
        assertNull(service.current(other))
        assertFalse(service.confirm(other, visit(1, original.id)).applied)
        val otherGuest = checkNotNull(service.confirm(other, visit(1)).guest)
        assertNotEquals(original.id, otherGuest.id)
        assertEquals(original, service.current(browser))
    }

    @Test
    fun `a real revisit and a manual refresh retain the account and each reset the full lifetime`() {
        clock.fixed = start
        val original = confirm(1)
        clock.fixed = start.plusSeconds(7200)
        val revisited = confirm(2)
        assertEquals(original.id, revisited.id)
        assertEquals(clock.fixed, revisited.lastUsedAt)
        assertEquals(revisited.lastUsedAt.plus(lifetime), revisited.expiresAt)
        clock.fixed = revisited.expiresAt.minus(1, MICROS)
        val refreshed = confirm(3, original.id)
        assertEquals(original.id, refreshed.id)
        assertEquals(clock.fixed, refreshed.lastUsedAt)
        assertEquals(refreshed.lastUsedAt.plus(lifetime), refreshed.expiresAt)
        assertEquals(1, guestCount())
    }

    @Test
    fun `automatic reads retries duplicate IDs and out of order visits cannot extend the lifetime`() {
        clock.fixed = start
        val firstVisit = visit(1)
        val first = service.confirm(browser, firstVisit)
        clock.fixed = start.plusSeconds(60)
        assertEquals(first.guest, service.current(browser))
        assertEquals(first.copy(applied = false), service.confirm(browser, firstVisit))
        val newest = confirm(3)
        clock.fixed = start.plusSeconds(120)
        for (duplicate in listOf(visit(2), visit(3), firstVisit, firstVisit.copy(order = 4))) {
            assertEquals(VisitResult(newest, applied = false), service.confirm(browser, duplicate))
        }
        assertEquals(newest, service.current(browser))
        assertEquals(2, visitCount())
    }

    @Test
    fun `expiry is exclusive to the microsecond and a replay cannot replace the expired guest`() {
        clock.fixed = start
        val request = visit(1)
        val guest = checkNotNull(service.confirm(browser, request).guest)
        clock.fixed = guest.expiresAt.minus(1, MICROS)
        assertEquals(guest, service.current(browser))
        clock.fixed = guest.expiresAt
        assertNull(service.current(browser))
        assertEquals(VisitResult(null, applied = false), service.confirm(browser, request))
        assertFalse(service.confirm(browser, visit(2, guest.id)).applied)
        clock.fixed = guest.expiresAt.plus(1, MICROS)
        assertNull(service.current(browser))
        assertEquals(1, guestCount())
        assertEquals(1, visitCount())
    }

    @Test
    fun `replacement at expiry ends the old guest and rejects late requests even with a higher order`() {
        clock.fixed = start
        val oldRequest = visit(1)
        val old = checkNotNull(service.confirm(browser, oldRequest).guest)
        clock.fixed = old.expiresAt
        val replacement = confirm(3)
        assertNotEquals(old.id, replacement.id)
        assertEquals(old.expiresAt, replacement.lastUsedAt)
        assertEquals(old.expiresAt.plus(lifetime), replacement.expiresAt)
        assertEquals(2, guestCount())
        assertEquals(1, guestCount(openOnly = true))
        clock.fixed = replacement.lastUsedAt.plusSeconds(30)
        assertFalse(service.confirm(browser, visit(100, old.id)).applied)
        assertFalse(service.confirm(browser, oldRequest.copy(order = 101)).applied)
        assertFalse(service.confirm(browser, visit(2)).applied)
        assertFalse(service.expireIfDue(browser, old.id))
        assertEquals(replacement, service.current(browser))
        assertEquals(replacement.id, confirm(4).id)
    }

    @Test
    fun `database rejects a second open guest even when bypassing the service`() {
        val guest = confirm(1)
        assertThrows(DuplicateKeyException::class.java) {
            jdbc.update(
                """
                INSERT INTO guest_account (browser_id, route, last_used_at, expires_at)
                SELECT browser_id, route, last_used_at, expires_at FROM guest_account WHERE guest_id = ?
                """,
                guest.id,
            )
        }
        assertEquals(guest, service.current(browser))
    }

    @Test
    fun `a concurrent retry of the first request creates one guest and records one visit`() {
        val request = visit(1)
        val (first, retry) = contention.race(
            first = { service.confirm(browser, request) },
            second = { service.confirm(browser, request) },
        )
        assertTrue(first.applied)
        assertEquals(first.copy(applied = false), retry)
        assertEquals(1, browserCount())
        assertEquals(1, guestCount())
        assertEquals(1, guestCount(openOnly = true))
        assertEquals(1, visitCount())
    }

    @Test
    fun `distinct first requests for one identifier share a guest even without a browser row to lock`() {
        val (first, second) = contention.race(
            first = { confirm(1) },
            second = { confirm(2) },
        )
        assertEquals(first.id, second.id)
        assertEquals(second, service.current(browser))
        assertEquals(1, browserCount())
        assertEquals(1, guestCount())
        assertEquals(1, guestCount(openOnly = true))
        assertEquals(2, visitCount())
    }

    @Test
    fun `two distinct visits after expiry share one replacement`() {
        clock.fixed = start
        val old = confirm(1)
        clock.fixed = old.expiresAt
        val (first, second) = contention.race(
            first = { confirm(2) },
            second = { confirm(3) },
        )
        assertNotEquals(old.id, first.id)
        assertEquals(first.id, second.id)
        assertEquals(2, guestCount())
        assertEquals(1, guestCount(openOnly = true))
    }

    @Test
    fun `expiry waiting behind a revisit rechecks the extended deadline`() {
        clock.fixed = start
        val original = confirm(1)
        clock.fixed = original.expiresAt.minus(1, MICROS)
        val (renewed, expired) = contention.race(
            first = { confirm(2) },
            second = { service.expireIfDue(browser, original.id) },
            whileBlocked = { clock.fixed = original.expiresAt },
        )
        assertFalse(expired)
        assertEquals(original.id, renewed.id)
        assertEquals(renewed, service.current(browser))
    }

    @Test
    fun `revisit uses the time after waiting for the browser lock when expiry passes during contention`() {
        clock.fixed = start
        val old = confirm(1)
        clock.fixed = old.expiresAt.minus(1, MICROS)
        val (expiredEarly, replacement) = contention.race(
            first = { service.expireIfDue(browser, old.id) },
            second = { confirm(2) },
            whileBlocked = { clock.fixed = old.expiresAt },
        )
        assertFalse(expiredEarly)
        assertNotEquals(old.id, replacement.id)
        assertEquals(old.expiresAt, replacement.lastUsedAt)
        assertEquals(1, guestCount(openOnly = true))
    }

    @Test
    fun `an expiry committed before a competing revisit still leads to one new guest`() {
        clock.fixed = start
        val old = confirm(1)
        clock.fixed = old.expiresAt
        val (expired, replacement) = contention.race(
            first = { service.expireIfDue(browser, old.id) },
            second = { confirm(2) },
        )
        assertTrue(expired)
        assertNotEquals(old.id, replacement.id)
        assertEquals(replacement, service.current(browser))
        assertEquals(1, guestCount(openOnly = true))
    }

    @Test
    fun `an insert failure rolls back the preceding termination and visit so the same request can succeed`() {
        clock.fixed = start
        val old = confirm(1)
        clock.fixed = old.expiresAt
        val request = visit(2)
        // 이전 행이 실제로 종료된 뒤에만 예외를 발생시킨다. 운영 코드에 장애 주입 분기를 두지 않는다.
        jdbc.execute(
            """
            CREATE FUNCTION fail_guest_replacement() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                IF EXISTS (SELECT FROM guest_account WHERE browser_id = NEW.browser_id AND ended_at IS NOT NULL) THEN
                    RAISE EXCEPTION 'injected failure after termination' USING ERRCODE = 'P0001';
                END IF;
                RETURN NEW;
            END;
            $$
            """,
        )
        try {
            jdbc.execute(
                "CREATE TRIGGER reject_replacement BEFORE INSERT ON guest_account " +
                    "FOR EACH ROW EXECUTE FUNCTION fail_guest_replacement()",
            )
            val failure = assertThrows(DataAccessException::class.java) { service.confirm(browser, request) }
            assertEquals("P0001", (failure.mostSpecificCause as SQLException).sqlState)
        } finally {
            jdbc.execute("DROP TRIGGER IF EXISTS reject_replacement ON guest_account")
            jdbc.execute("DROP FUNCTION fail_guest_replacement()")
        }
        assertEquals(1, guestCount())
        assertEquals(1, guestCount(openOnly = true))
        assertEquals(1, visitCount())
        assertNull(service.current(browser))
        val retry = service.confirm(browser, request)
        assertTrue(retry.applied)
        assertNotEquals(old.id, checkNotNull(retry.guest).id)
        assertEquals(1, guestCount(openOnly = true))
    }

    @Test
    fun `raw browser credential is absent from guest rows and application log messages`() {
        val logger = LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME) as Logger
        val capture = ListAppender<ILoggingEvent>().apply { start() }
        logger.addAppender(capture)
        try {
            val guest = confirm(1)
            assertEquals(guest, service.current(browser))
            service.confirm(browser, visit(1))
            logger.info("브라우저 표시 보호 확인 {}", browser)
        } finally {
            logger.detachAppender(capture)
            capture.stop()
        }
        val raw = browser.cookieValue()
        assertTrue(capture.list.isNotEmpty())
        assertTrue(capture.list.none { it.formattedMessage.contains(raw) })
        val stored = jdbc.queryForObject(
            "SELECT identifier_hash FROM guest_browser WHERE identifier_hash = ?",
            ByteArray::class.java, browser.digest(),
        )
        assertArrayEquals(browser.digest(), stored)
        val rows = jdbc.queryForList(
            """
            SELECT to_jsonb(b)::text FROM guest_browser b
            UNION ALL SELECT to_jsonb(g)::text FROM guest_account g
            UNION ALL SELECT to_jsonb(v)::text FROM guest_visit v
            """,
            String::class.java,
        )
        assertTrue(rows.none { checkNotNull(it).contains(raw) })
    }

    private fun member(): Pair<UUID, String> {
        val id = UUID.randomUUID()
        val code = UUID.randomUUID()
        jdbc.update(
            """WITH m AS (INSERT INTO member_account (member_id,nickname,password_hash,invitation)
               VALUES (?,?,?,?) RETURNING member_id)
               INSERT INTO infection(member_id) SELECT member_id FROM m""",
            id, id.toString().take(8), "disabled", code,
        )
        return id to code.toString()
    }

    @Test
    fun `external invitations replace a guest once per route while refresh preserves the current route`() {
        val (a, codeA) = member()
        val (b, codeB) = member()
        fun open(order: Long, code: String?, refresh: Boolean = false): Guest =
            checkNotNull(service.confirm(browser, visit(order).copy(invitation = code, refresh = refresh)).guest)

        val direct = confirm(1)
        val first = open(2, codeA)
        assertNotEquals(direct.id, first.id)
        assertEquals(a, first.inviter)
        assertEquals(first.id, open(3, codeA).id)
        val changed = open(4, codeB)
        assertEquals(b, changed.inviter)
        assertNotEquals(first.id, changed.id)
        assertEquals(changed.id, open(5, codeA, refresh = true).id)
        val returned = open(6, codeA)
        assertNotEquals(first.id, returned.id)
        assertEquals(a, returned.inviter)
        val invalid = open(7, UUID.randomUUID().toString())
        assertNull(invalid.inviter)
        assertNotEquals(returned.id, invalid.id)
        assertEquals(invalid.id, open(8, "invalid").id)
        val invited = open(9, codeA)
        clock.fixed = invited.expiresAt
        val after = open(10, codeB, refresh = true)
        assertNotEquals(invited.id, after.id)
        assertEquals(b, after.inviter)
        assertNull(confirm(11).inviter)
        assertEquals(1, guestCount(openOnly = true))
    }

    @Test
    fun `an invitation database error cannot erase the previous guest or consume the request`() {
        val (parent, code) = member()
        val current = confirm(1)
        val request = visit(2).copy(invitation = code)
        jdbc.execute("ALTER TABLE member_account RENAME TO unavailable_member")
        try {
            assertThrows(DataAccessException::class.java) { service.confirm(browser, request) }
        } finally {
            jdbc.execute("ALTER TABLE unavailable_member RENAME TO member_account")
        }
        assertEquals(current, service.current(browser))
        assertEquals(1, visitCount())
        val invited = service.confirm(browser, request)
        assertEquals(parent, invited.guest?.inviter)
        assertEquals(invited.copy(applied = false), service.confirm(browser, request))
    }

    @Test
    fun `an older competing invitation cannot roll back the newer path`() {
        val (_, a) = member()
        val (parent, b) = member()
        confirm(1)
        val (winner, stale) = contention.race(
            first = { service.confirm(browser, visit(3).copy(invitation = b)) },
            second = { service.confirm(browser, visit(2).copy(invitation = a)) },
        )
        assertTrue(winner.applied)
        assertFalse(stale.applied)
        assertEquals(parent, service.current(browser)?.inviter)
        assertEquals(2, guestCount())
        assertEquals(1, guestCount(openOnly = true))
    }

    @Test
    fun `a failed invitation switch leaves the original valid guest intact`() {
        val original = confirm(1)
        val (_, code) = member()
        val request = visit(2).copy(invitation = code)
        jdbc.execute("ALTER TABLE guest_account ADD CONSTRAINT fail_invite CHECK (route = 'DIRECT') NOT VALID")
        try {
            assertThrows(DataAccessException::class.java) { service.confirm(browser, request) }
        } finally {
            jdbc.execute("ALTER TABLE guest_account DROP CONSTRAINT fail_invite")
        }
        assertEquals(original, service.current(browser))
        assertTrue(service.confirm(browser, request).applied)
    }

    private fun visit(order: Long, target: UUID? = null) = Visit(UUID.randomUUID(), order, target)

    private fun confirm(order: Long, target: UUID? = null): Guest {
        val result = service.confirm(browser, visit(order, target))
        assertTrue(result.applied)
        return checkNotNull(result.guest)
    }

    private fun browserCount() = jdbc.queryForObject(
        "SELECT count(*) FROM guest_browser WHERE identifier_hash = ?", Int::class.java, browser.digest(),
    )

    private fun guestCount(openOnly: Boolean = false) = jdbc.queryForObject(
        """
        SELECT count(*) FROM guest_account JOIN guest_browser USING (browser_id)
        WHERE identifier_hash = ? AND (NOT ? OR ended_at IS NULL)
        """,
        Int::class.java, browser.digest(), openOnly,
    )

    private fun visitCount() = jdbc.queryForObject(
        "SELECT count(*) FROM guest_visit JOIN guest_browser USING (browser_id) WHERE identifier_hash = ?",
        Int::class.java, browser.digest(),
    )
}
