package werewolf

import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit.SECONDS
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.jdbc.datasource.DriverManagerDataSource
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import org.testcontainers.postgresql.PostgreSQLContainer

/** 두 앱의 수명 밖에서 PostgreSQL을 유지하고, 한 JVM에서 저장한 세션을 다음 JVM에서 복구한다. */
@Testcontainers
class SessionRestartTest {
    @Container
    private val postgres = PostgreSQLContainer("postgres:17-alpine")

    @Test
    fun `recovers the saved session after the writing JVM has exited`() {
        val expectedValue = UUID.randomUUID().toString()
        val issuedId = runApp("save", expectedValue).single()
        assertTrue(issuedId.isNotBlank(), "앱 A가 발급한 세션 ID가 필요하다")

        // 이 시점에는 앱 A가 종료됐고 앱 B는 시작 전이다. 컨테이너에 남은 행을 직접 확인한다.
        val jdbc = JdbcClient.create(DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password))
        val persisted = jdbc.sql("SELECT EXISTS (SELECT 1 FROM public.spring_session WHERE session_id = ?)")
            .param(issuedId)
            .query(Boolean::class.javaObjectType)
            .single()
        assertTrue(persisted, "앱 A 종료 후 같은 DB에 발급된 세션이 있어야 한다")

        val restored = runApp("restore", issuedId)
        assertEquals(2, restored.size, "앱 B는 읽어 온 ID와 속성값을 반환해야 한다")
        val (restoredId, restoredValue) = restored
        // 실패 보고서에도 파이프로 받은 원문을 남기지 않는다.
        assertTrue(issuedId == restoredId, "복구된 세션 ID가 발급된 ID와 다르다")
        assertTrue(expectedValue == restoredValue, "복구된 세션 속성이 이번 실행의 값과 다르다")
    }

    private fun runApp(operation: String, input: String): List<String> {
        val app = startPostgresTestApp(postgres, SessionRestartApp::class.java, operation)
        try {
            app.outputWriter(Charsets.UTF_8).use { it.appendLine(input) }
            val response = CompletableFuture.supplyAsync {
                app.inputReader(Charsets.UTF_8).use { it.readLines() }
            }.get(120, SECONDS)
            // 자식은 컨텍스트를 닫기 전에 응답 파이프를 닫는다. 다음 기동은 JVM 종료까지 기다린다.
            assertTrue(app.waitFor(30, SECONDS), "앱 $operation JVM 종료 시간 초과")
            assertEquals(0, app.exitValue(), "앱 $operation JVM 종료 코드")
            println("앱 $operation JVM 정상 종료 (PID ${app.pid()}, exit=0)")
            return response
        } finally {
            if (app.isAlive) {
                check(app.destroyForcibly().waitFor(15, SECONDS)) { "앱 $operation JVM 정리 실패" }
            }
        }
    }
}
