package werewolf

import java.net.CookieManager
import java.net.HttpCookie
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit.SECONDS
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNotEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import org.testcontainers.postgresql.PostgreSQLContainer
import testsupport.session.HttpSessionTestApp
import testsupport.session.SESSION_MARKER_PATH

/** 같은 DB를 사용하는 두 JVM 사이에서 실제 HTTP 쿠키로 세션이 공유되고 다른 클라이언트와 격리되는지 검증한다. */
@Testcontainers
class HttpSessionSharingTest {
    @Container
    private val postgres = PostgreSQLContainer("postgres:17-alpine")

    @Test
    fun `shares session writes in both directions and isolates a client without the cookie`() {
        withApp { appA, uriA ->
            withApp { appB, uriB ->
                assertNotEquals(appA.pid(), appB.pid())
                assertNotEquals(uriA.port, uriB.port)
                assertTrue(appA.isAlive && appB.isAlive, "첫 요청 전에 두 앱이 실행 중이어야 한다")
                verifyHttpSession(uriA, uriB)
                assertTrue(appA.isAlive && appB.isAlive, "마지막 응답까지 두 앱이 실행 중이어야 한다")
                println("HTTP 검증 전후 두 JVM 생존 (A PID ${appA.pid()} port ${uriA.port}, B PID ${appB.pid()} port ${uriB.port})")
            }
        }
    }

    private fun verifyHttpSession(uriA: URI, uriB: URI) {
        val run = UUID.randomUUID()
        val initial = "initial-$run"
        val updated = "updated-$run"
        val cookies = CookieManager()
        client(cookies).use { shared ->
            val created = shared.write(uriA, "POST", initial)
            assertEquals(204, created.statusCode(), "A 세션 저장")
            val responseCookies = created.headers().allValues("Set-Cookie").flatMap { HttpCookie.parse(it) }
            val issued = checkNotNull(responseCookies.singleOrNull { it.name == "SESSION" && it.value.isNotEmpty() }) {
                "A의 응답에 Spring Session 쿠키가 필요하다"
            }
            // 쿠키 전송은 CookieManager가 맡는다. 실패 메시지에도 쿠키 원문을 포함하지 않는다.
            fun hasIssuedCookie(uri: URI) = cookies.cookieStore.get(uri).any {
                it.name == issued.name && it.value == issued.value
            }
            assertTrue(hasIssuedCookie(uriB), "B 요청에 사용할 쿠키가 A의 발급값과 달라졌다")
            val firstRead = shared.read(uriB)
            assertEquals(200, firstRead.statusCode(), "B 최초 조회")
            assertTrue(firstRead.body() == initial, "B가 A의 최초 표식을 읽어야 한다")
            println("A → B 조회 HTTP ${firstRead.statusCode()}, 최초 표식 일치")

            assertEquals(204, shared.write(uriB, "PUT", updated).statusCode(), "B 기존 세션 갱신")
            assertTrue(hasIssuedCookie(uriA), "A 재조회에 사용할 쿠키가 최초 발급값과 달라졌다")
            val secondRead = shared.read(uriA)
            assertEquals(200, secondRead.statusCode(), "A 갱신 조회")
            assertTrue(secondRead.body() == updated, "A가 B의 갱신 표식을 읽어야 한다")
            println("B → A 조회 HTTP ${secondRead.statusCode()}, 갱신 표식 일치")
        }
        client(CookieManager()).use { anonymous ->
            val response = anonymous.read(uriA)
            assertEquals(204, response.statusCode(), "쿠키 없는 클라이언트 조회")
            assertTrue(response.body().isEmpty(), "쿠키 없는 응답에 표식이 노출됐다")
            println("쿠키 없는 조회 HTTP ${response.statusCode()}, 본문 ${response.body().length}자")
        }
    }

    private fun client(cookies: CookieManager): HttpClient = HttpClient.newBuilder()
        .proxy(HttpClient.Builder.NO_PROXY)
        .connectTimeout(Duration.ofSeconds(10))
        .cookieHandler(cookies)
        .build()

    private fun HttpClient.read(uri: URI): HttpResponse<String> {
        val request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10)).GET().build()
        return send(request, HttpResponse.BodyHandlers.ofString())
    }

    private fun HttpClient.write(uri: URI, method: String, marker: String): HttpResponse<String> {
        val request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10))
            .header("Content-Type", "text/plain; charset=utf-8")
            .method(method, HttpRequest.BodyPublishers.ofString(marker))
            .build()
        return send(request, HttpResponse.BodyHandlers.ofString())
    }

    private fun withApp(verify: (Process, URI) -> Unit) {
        val app = startPostgresTestApp(postgres, HttpSessionTestApp::class.java)
        try {
            val port = CompletableFuture.supplyAsync {
                app.inputReader(Charsets.UTF_8).use { it.readLine()?.toIntOrNull() }
            }.get(120, SECONDS) ?: error("테스트 앱이 기동 포트를 보내지 않았다")
            app.outputStream.use { verify(app, URI.create("http://127.0.0.1:$port$SESSION_MARKER_PATH")) }
            assertTrue(app.waitFor(30, SECONDS), "HTTP 테스트 JVM 종료 시간 초과")
            assertEquals(0, app.exitValue(), "HTTP 테스트 JVM 종료 코드")
        } finally {
            if (app.isAlive) {
                check(app.destroyForcibly().waitFor(15, SECONDS)) { "HTTP 테스트 JVM 정리 실패" }
            }
        }
    }
}
