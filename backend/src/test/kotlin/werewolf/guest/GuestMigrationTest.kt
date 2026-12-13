package werewolf.guest

import java.util.UUID
import org.flywaydb.core.Flyway
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.datasource.DriverManagerDataSource
import org.springframework.jdbc.support.JdbcTransactionManager
import org.springframework.session.Session
import org.springframework.session.SessionRepository
import org.springframework.session.jdbc.JdbcIndexedSessionRepository
import org.springframework.transaction.support.TransactionTemplate
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import org.testcontainers.postgresql.PostgreSQLContainer

/** 각 테스트가 독립된 빈 PostgreSQL에서 전체 적용과 V1 업그레이드를 각각 검증한다. */
@Testcontainers
class GuestMigrationTest {
    @Container
    private val postgres = PostgreSQLContainer("postgres:17-alpine")
    private val dataSource by lazy { DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password) }
    private val jdbc by lazy { JdbcTemplate(dataSource) }

    @Test
    fun `a blank database applies all migrations in order`() {
        val result = Flyway.configure().dataSource(dataSource).load().migrate()
        assertEquals(latest, result.migrationsExecuted)
        verifyVersions()
    }

    @Test
    fun `upgrading a populated V1 database preserves the JDBC session and its attribute`() {
        Flyway.configure().dataSource(dataSource).target("1").load().migrate()
        assertFalse(jdbc.queryForObject("SELECT to_regclass('guest_account') IS NOT NULL", Boolean::class.java)!!)
        val marker = UUID.randomUUID().toString()
        val id = saveSession(repository(), marker)
        val migration = Flyway.configure().dataSource(dataSource).target("2").load().migrate()
        assertEquals(1, migration.migrationsExecuted)
        verifyVersions(2)
        verifySession(id, marker)
        val browser = jdbc.queryForObject(
            "INSERT INTO guest_browser(identifier_hash) VALUES (?) RETURNING browser_id",
            Long::class.java, ByteArray(32),
        )
        val guest = jdbc.queryForObject(
            """INSERT INTO guest_account(browser_id,route,last_used_at,expires_at)
               VALUES (?, 'DIRECT', now(), now() + interval '168 hours') RETURNING guest_id""",
            UUID::class.java, browser,
        )
        Flyway.configure().dataSource(dataSource).load().migrate()
        verifyVersions()
        assertEquals(1, jdbc.queryForObject(
            "SELECT count(*) FROM guest_account WHERE guest_id=? AND route='DIRECT' AND inviter_id IS NULL",
            Int::class.java, guest,
        ))
        verifySession(id, marker)
    }

    @Test
    fun `V6 upgrade preserves grants guest usage transfer and activity receipts`() {
        Flyway.configure().dataSource(dataSource).target("6").load().migrate()
        val marker = UUID.randomUUID().toString()
        val session = saveSession(repository(),marker)
        jdbc.execute("""BEGIN;
            INSERT INTO guest_browser(identifier_hash,issued_at)
                VALUES (sha256('old'::bytea),now()-interval '10 days'),(sha256('live'::bytea),now()-interval '10 days');
            INSERT INTO guest_account(browser_id,route,last_used_at,expires_at)
                VALUES (2,'DIRECT',now()-interval '1 hour',now()+interval '167 hours');
            INSERT INTO member_account(nickname,password_hash) VALUES ('V6','disabled');
            INSERT INTO infection SELECT member_id,NULL FROM member_account;
            INSERT INTO login_grant(member_id) SELECT member_id FROM member_account;
            INSERT INTO registration SELECT gen_random_uuid(),sha256('old'::bytea),gen_random_uuid(),member_id,now() FROM member_account;
            INSERT INTO activity_owner(member_id,score,revision) SELECT member_id,5,1 FROM member_account;
            INSERT INTO activity_click SELECT owner_id,gen_random_uuid(),1,5,5 FROM activity_owner WHERE member_id IS NOT NULL;
            INSERT INTO diary_entry SELECT owner_id,1,'보존' FROM activity_click;
            COMMIT;""")
        fun snapshot() = listOf("member_account","infection","login_grant","activity_click","diary_entry").map {
            jdbc.queryForObject("SELECT md5(row_to_json(t)::text) FROM $it t",String::class.java)
        }
        val before = snapshot()
        assertEquals(1,Flyway.configure().dataSource(dataSource).load().migrate().migrationsExecuted)
        verifyVersions()
        verifySession(session,marker)
        assertTrue(before == snapshot())
        assertEquals(2,jdbc.queryForObject(
            "SELECT count(*) FROM guest_browser WHERE last_activity_at>now()-interval '2 hours'",Int::class.java))
        assertEquals(1,jdbc.queryForObject("""SELECT count(*) FROM registration r JOIN activity_owner a USING(member_id)
            JOIN member_account m USING(member_id) WHERE a.score=5 AND a.revision=1 AND m.nickname='V6'
            AND r.invitation_digest IS NULL AND a.click_ready_at='-infinity'""",Int::class.java))
    }

    private fun verifySession(id: String, marker: String) {

        val sessions: SessionRepository<out Session> = repository()
        val restored = checkNotNull(sessions.findById(id))
        assertTrue(restored.id == id)
        assertTrue(restored.getAttribute<String>("marker") == marker)
    }

    private val latest = 7

    private fun verifyVersions(through: Int = latest) {
        val versions = jdbc.queryForList(
            "SELECT version FROM flyway_schema_history WHERE success ORDER BY installed_rank",
            String::class.java,
        )
        assertEquals((1..through).map { it.toString() }, versions)
    }

    private fun repository() = JdbcIndexedSessionRepository(jdbc, TransactionTemplate(JdbcTransactionManager(dataSource)))

    private fun <S : Session> saveSession(repository: SessionRepository<S>, marker: String): String {
        val session = repository.createSession()
        session.setAttribute("marker", marker)
        repository.save(session)
        return session.id
    }
}
