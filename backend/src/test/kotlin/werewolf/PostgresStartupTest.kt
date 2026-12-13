package werewolf

import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.springframework.boot.runApplication
import org.springframework.boot.web.server.context.WebServerApplicationContext
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.session.Session
import org.springframework.session.SessionRepository
import org.springframework.session.jdbc.JdbcIndexedSessionRepository
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import org.testcontainers.postgresql.PostgreSQLContainer
import tools.jackson.databind.json.JsonMapper

@Testcontainers
class PostgresStartupTest {
    companion object {
        @Container
        @JvmField
        val postgres = PostgreSQLContainer("postgres:17-alpine")
    }

    @Test
    fun `starts against an empty PostgreSQL database and persists a session`() {
        runApplication<WerewolfApplication>(
            "--server.address=127.0.0.1",
            "--server.port=0",
            "--spring.datasource.url=${postgres.jdbcUrl}",
            "--spring.datasource.username=${postgres.username}",
            "--spring.datasource.password=${postgres.password}",
            // 셸에 별도 Flyway 접속 설정이 있어도 테스트 컨테이너에만 마이그레이션한다.
            "--spring.flyway.url=${postgres.jdbcUrl}",
            "--spring.flyway.user=${postgres.username}",
            "--spring.flyway.password=${postgres.password}",
        ).use { application ->
            val jdbc = application.getBean(JdbcClient::class.java)
            val migrationApplied = jdbc.sql("SELECT success FROM flyway_schema_history WHERE version = '1'")
                .query(Boolean::class.javaObjectType)
                .single()
            assertTrue(migrationApplied)

            verifySessionRoundTrip(application.getBean(JdbcIndexedSessionRepository::class.java))

            val server = requireNotNull((application as WebServerApplicationContext).webServer)
            val request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:${server.port}/actuator/health"))
                .timeout(Duration.ofSeconds(10))
                .build()

            HttpClient.newHttpClient().use { client ->
                val response = client.send(request, HttpResponse.BodyHandlers.ofString())
                val health = application.getBean(JsonMapper::class.java).readTree(response.body())
                assertEquals(200, response.statusCode())
                assertEquals("UP", health.path("status").stringValue())
                assertFalse(health.has("components"))
            }
        }
    }

    private fun <S : Session> verifySessionRoundTrip(sessions: SessionRepository<S>) {
        val session = sessions.createSession()
        session.setAttribute("participant", "test-participant")
        sessions.save(session)
        val storedSession = requireNotNull(sessions.findById(session.id))
        assertEquals("test-participant", storedSession.getAttribute<String>("participant"))
    }
}
