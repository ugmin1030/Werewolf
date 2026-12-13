package werewolf

import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.jupiter.api.AfterAll
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.TestInstance
import org.junit.jupiter.api.Assertions.*
import org.springframework.boot.SpringApplication
import org.springframework.context.ConfigurableApplicationContext
import org.springframework.dao.DataAccessException
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.transaction.PlatformTransactionManager
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import org.testcontainers.postgresql.PostgreSQLContainer
import werewolf.activity.Activity
import werewolf.auth.CredentialsService
import werewolf.guest.*
import werewolf.infection.InfectionRanking
import werewolf.registration.Registration
import werewolf.web.Rejected

/** JDBC 연결과 실제 앱 빈을 사용한다. 테스트마다 서로 다른 계정으로 실행한다. */
@Testcontainers
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CommunityTest {
    companion object {
        @Container @JvmField val db = PostgreSQLContainer("postgres:17-alpine")
    }

    private lateinit var context: ConfigurableApplicationContext
    private lateinit var jdbc: JdbcTemplate
    private lateinit var guests: GuestService
    private lateinit var registration: Registration
    private lateinit var activity: Activity
    private lateinit var contention: PostgresContention

    @BeforeAll
    fun start() {
        context = SpringApplication(WerewolfApplication::class.java).run(
            "--server.address=127.0.0.1", "--server.port=0",
            // 100건의 커밋 정합성 검증에만 별도의 대기 예산을 둔다. 실제 서비스 풀의 한도는 2.5초다.
            "--spring.datasource.hikari.connection-timeout=60000",
            "--werewolf.cleanup-cron=-",
            "--spring.datasource.url=${db.jdbcUrl}", "--spring.datasource.username=${db.username}",
            "--spring.datasource.password=${db.password}",
            "--spring.flyway.url=${db.jdbcUrl}", "--spring.flyway.user=${db.username}",
            "--spring.flyway.password=${db.password}",
        )
        jdbc = context.getBean(JdbcTemplate::class.java)
        activity = context.getBean(Activity::class.java)
        guests = context.getBean(GuestService::class.java)
        registration = context.getBean(Registration::class.java)
        contention = PostgresContention(jdbc, context.getBean(PlatformTransactionManager::class.java))
    }

    @AfterAll fun stop() { if (::context.isInitialized) context.close() }

    private fun id() = UUID.randomUUID()
    private fun nickname() = "T" + id().toString().take(8)

    private fun guest(code: String? = null): Pair<BrowserIdentifier, Guest> {
        val browser = BrowserIdentifier.issue()
        return browser to checkNotNull(guests.confirm(browser, Visit(id(),1,invitation=code)).guest)
    }

    private fun join(browser: BrowserIdentifier, name: String = nickname(), key: UUID = id()) =
        registration.create(browser, key, name, "disabled", null)

    private fun link(member: UUID) =
        jdbc.queryForObject("SELECT invitation::text FROM member_account WHERE member_id=?", String::class.java, member)

    @Test
    fun `one hundred independent clicks keep their sum while the oldest diary expires`() {
        val (browser, guest) = guest()
        val first = id()
        val saved = activity.click(guest.id, false, first)
        val ready = CountDownLatch(1)
        val waiting = CountDownLatch(100)
        val pool = Executors.newVirtualThreadPerTaskExecutor()
        try {
            val calls = (1..100).map {
                pool.submit<Boolean> {
                    waiting.countDown()
                    ready.await()
                    activity.click(guest.id, false, id()).applied
                }
            }
            assertTrue(waiting.await(30, TimeUnit.SECONDS))
            ready.countDown()
            calls.forEach { assertTrue(it.get(90, TimeUnit.SECONDS)) }
        } finally { pool.shutdownNow() }
        val member = join(browser)
        assertEquals(100, activity.diary(member).size)
        val replay = activity.click(member, true, first)
        assertEquals(saved.copy(actor = member, applied = false), replay)
        assertThrows(Rejected::class.java) { activity.click(guest.id, false, first) }
        assertEquals(true, jdbc.queryForObject(
            """SELECT a.score=sum(c.reward) AND count(*)=101 AND a.revision=101
                FROM activity_owner a JOIN activity_click c USING(owner_id) WHERE a.member_id=?
                GROUP BY a.owner_id""", Boolean::class.java, member,
        ))
        assertEquals(2L, jdbc.queryForObject(
            "SELECT min(d.revision) FROM diary_entry d JOIN activity_owner a USING(owner_id) WHERE member_id=?",
            Long::class.java, member,
        ))
    }

    @Test
    fun `failure to write diary rolls back score and receipt before retry`() {
        val (_, g) = guest()
        val click = id()
        jdbc.execute("ALTER TABLE diary_entry ADD CONSTRAINT unavailable CHECK(false) NOT VALID")
        try {
            assertThrows(DataAccessException::class.java) { activity.click(g.id,false,click) }
        } finally { jdbc.execute("ALTER TABLE diary_entry DROP CONSTRAINT unavailable") }
        assertEquals(1L, activity.click(g.id,false,click).revision)
        assertFalse(activity.click(g.id,false,click).applied)
    }

    @Test
    fun `a pending click transfers once and a second signup cannot claim the guest`() {
        val (browser, g) = guest()
        val (score, user) = contention.race(
            first = { activity.click(g.id, false, id()) },
            second = { join(browser) },
        )
        assertEquals(score.score, activity.board().single { it.nickname == name(user) }.score)
        assertEquals(1, activity.diary(user).size)
        assertThrows(Rejected::class.java) { join(browser) }
        val (other, _) = guest()
        val failed = assertThrows(java.util.concurrent.ExecutionException::class.java) {
            contention.race(first = { join(other) }, second = { join(other) })
        }
        assertTrue(failed.cause is Rejected)
        assertNull(guests.current(other))
    }

    private fun name(user: UUID) = jdbc.queryForObject("SELECT nickname FROM member_account WHERE member_id=?", String::class.java, user)

    @Test
    fun `case insensitive concurrent names and injected signup failure leave the loser intact`() {
        val (a, _) = guest()
        val (b, _) = guest()
        val name = nickname()
        val first = Executors.newFixedThreadPool(2)
        try {
            val go = CountDownLatch(1)
            val calls = listOf(a to name, b to name.lowercase()).map { (browser, nickname) ->
                first.submit<Boolean> {
                    go.await()
                    try { join(browser, nickname); true } catch (e: Rejected) { assertEquals("TAKEN", e.code); false }
                }
            }
            go.countDown()
            assertEquals(1, calls.count { it.get(25, TimeUnit.SECONDS) })
            assertEquals(1, listOf(a,b).count { guests.current(it) != null })
        } finally { first.shutdownNow() }
        val (c, before) = guest()
        val key = id()
        val candidate = nickname()
        jdbc.execute("ALTER TABLE registration ADD CONSTRAINT unavailable CHECK(false) NOT VALID")
        try {
            assertThrows(DataAccessException::class.java) { join(c,candidate,key) }
        } finally { jdbc.execute("ALTER TABLE registration DROP CONSTRAINT unavailable") }
        assertEquals(before, guests.current(c))
        assertNull(registration.completed(key,c))
        assertEquals(join(c,candidate,key), registration.completed(key,c))
        assertThrows(Rejected::class.java) { registration.completed(key,b) }
    }

    @Test
    fun `latest route selects the parent and rankings include founders leaves branches and depth`() {
        val root = join(guest().first)
        val other = join(guest().first)
        val (browser, _) = guest(link(other))
        guests.confirm(browser, Visit(id(),2,invitation=link(root)))
        val child = join(browser)
        join(guest(link(root)).first)
        var leaf = child
        repeat(12) { leaf = join(guest(link(leaf)).first) }
        val ranks = context.getBean(InfectionRanking::class.java).results().associateBy { it.member }
        assertEquals(2L, ranks.getValue(root).direct)
        assertEquals(14L, ranks.getValue(root).descendants)
        assertEquals(12L, ranks.getValue(child).descendants)
        assertEquals(0L, ranks.getValue(leaf).direct)
        assertEquals(0L, ranks.getValue(other).descendants)
        jdbc.queryForList("EXPLAIN (ANALYZE,BUFFERS) " + InfectionRanking.QUERY, String::class.java)
            .filterNotNull().filter { it.contains("Execution Time") || it.contains("Recursive Union") }.forEach(::println)
    }

    @Test
    fun `three cleanup batches retain transferred clicks and recover from a partial failure`() {
        val (browser,g) = guest()
        val key = id()
        val count = activity.click(g.id, false, key)
        val user = join(browser)
        jdbc.execute("""WITH b AS (
            INSERT INTO guest_browser(identifier_hash)
            SELECT sha256(gen_random_uuid()::text::bytea) FROM generate_series(1,250) RETURNING browser_id
        ) INSERT INTO guest_account(browser_id,route,last_used_at,expires_at,ended_at)
          SELECT browser_id,'DIRECT',now()-interval '9 days',now()-interval '2 days',now()-interval '1 day' FROM b""")
        val cleanup = context.getBean(Cleanup::class.java)
        jdbc.execute("DELETE FROM cleanup_run")
        // PostgreSQL 시퀀스는 롤백되지 않아 101번째 삭제에서 한 번만 실패한다.
        jdbc.execute("CREATE SEQUENCE deletion_number")
        jdbc.execute("""CREATE FUNCTION interrupt_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN IF nextval('deletion_number')=101 THEN RAISE EXCEPTION 'injected'; END IF; RETURN OLD; END; $$""")
        jdbc.execute("CREATE TRIGGER test_cut BEFORE DELETE ON guest_account FOR EACH ROW EXECUTE FUNCTION interrupt_cleanup()")
        try {
            assertThrows(DataAccessException::class.java) { cleanup.run() }
            assertEquals(150, jdbc.queryForObject(
                "SELECT count(*) FROM guest_account WHERE ended_at < now()-interval '20 hours'", Int::class.java,
            ))
        } finally {
            jdbc.execute("DROP TRIGGER test_cut ON guest_account")
            jdbc.execute("DROP FUNCTION interrupt_cleanup()")
            jdbc.execute("DROP SEQUENCE deletion_number")
        }
        assertTrue(cleanup.run() >= 150)
        assertEquals(0, cleanup.run())
        assertEquals(count.copy(applied=false, actor=user), activity.click(user,true,key))
        assertEquals(1, activity.diary(user).size)
    }

    @Test
    fun `cleanup skips locked renewal and transfer and rechecks retained data`() {
        val (one, g) = guest()
        val (two, h) = guest()
        activity.click(h.id, false, id())
        val cleanup = context.getBean(Cleanup::class.java)
        val tx = org.springframework.transaction.support.TransactionTemplate(
            context.getBean(PlatformTransactionManager::class.java),
        )
        val worker = Executors.newSingleThreadExecutor()
        jdbc.execute("DELETE FROM cleanup_run")
        try {
            // 두 브라우저의 기존 비활성 세대가 정리 대상인 상태에서 같은 행을 갱신한다.
            for (guest in listOf(g, h)) {
                jdbc.update("""INSERT INTO guest_account(browser_id,route,last_used_at,expires_at,ended_at)
                    SELECT browser_id,'DIRECT',now()-interval '10 days',now()-interval '3 days',now()-interval '9 days'
                    FROM guest_account WHERE guest_id=?""", guest.id)
            }
            val member = tx.execute {
                guests.confirm(one, Visit(id(), 2, refresh=true))
                val owner = join(two)
                worker.submit<Int> { cleanup.run() }.get(30,TimeUnit.SECONDS)
                owner
            }
            assertEquals(2, jdbc.queryForObject(
                """SELECT count(*) FROM guest_account WHERE ended_at IS NOT NULL AND browser_id IN
                   (SELECT browser_id FROM guest_account WHERE guest_id IN (?,?)) AND guest_id NOT IN (?,?)""",
                Int::class.java, g.id, h.id, g.id, h.id,
            ))
            jdbc.execute("DELETE FROM cleanup_run")
            assertTrue(cleanup.run() >= 3)
            assertEquals(g.id,guests.current(one)?.id)
            assertEquals(1,activity.diary(checkNotNull(member)).size)
        } finally { worker.shutdownNow() }
    }

    @Test
    fun `request limits are shared by independent service instances`() {
        val sql = org.springframework.jdbc.core.simple.JdbcClient.create(jdbc)
        val a = CredentialsService(sql)
        val b = CredentialsService(sql)
        val bucket = id().toString()
        a.limit(bucket,1)
        assertEquals("RATE",assertThrows(Rejected::class.java) { b.limit(bucket,1) }.code)
    }
}
