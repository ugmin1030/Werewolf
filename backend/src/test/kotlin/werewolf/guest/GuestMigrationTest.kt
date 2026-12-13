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

    private fun verifySession(id: String, marker: String) {

        val sessions: SessionRepository<out Session> = repository()
        val restored = checkNotNull(sessions.findById(id))
        assertTrue(restored.id == id)
        assertTrue(restored.getAttribute<String>("marker") == marker)
    }

    private val latest = 6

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
