package testsupport.session

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpSession
import org.springframework.context.annotation.Bean
import org.springframework.core.annotation.Order
import org.springframework.security.config.annotation.web.builders.HttpSecurity
import org.springframework.security.web.SecurityFilterChain
import org.springframework.boot.SpringApplication
import org.springframework.boot.web.server.context.WebServerApplicationContext
import org.springframework.http.HttpStatus
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.PutMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.ResponseStatus
import org.springframework.web.bind.annotation.RestController
import werewolf.WerewolfApplication

internal const val SESSION_MARKER_PATH = "/_test/session-marker"
private const val MARKER_ATTRIBUTE = "http-sharing-marker"

/** 운영 앱의 컴포넌트 스캔 범위 밖에 있는 표식 컨트롤러를 이 테스트 JVM에서만 명시적으로 등록한다. */
internal object HttpSessionTestApp {
    @JvmStatic
    fun main(args: Array<String>) {
        val ready = System.out
        System.setOut(System.err)
        SpringApplication(WerewolfApplication::class.java, SessionMarkerController::class.java)
            .run("--server.address=127.0.0.1", "--server.port=0", "--server.servlet.session.cookie.secure=false",
                "--server.servlet.session.cookie.name=SESSION").use { app ->
                val server = requireNotNull((app as WebServerApplicationContext).webServer)
                ready.use { it.println(server.port) }
                // 부모가 HTTP 검증을 끝내고 stdin 파이프를 닫을 때까지 서버를 유지한다.
                System.`in`.read()
            }
    }
}

/** POST가 세션을 만들고, GET과 PUT은 쿠키로 식별된 기존 세션만 사용한다. */
@RestController
@RequestMapping(SESSION_MARKER_PATH)
internal class SessionMarkerController {
    // 별도 테스트 JVM에서만 명시적으로 등록한다. 마커 검사의 HTTP 클라이언트에는 CSRF 쿠키가 없다.
    @Bean
    @Order(0)
    fun markers(http: HttpSecurity): SecurityFilterChain =
        http.securityMatcher(SESSION_MARKER_PATH).authorizeHttpRequests { it.anyRequest().permitAll() }
            .csrf { it.disable() }.build()

    @PostMapping(consumes = [MediaType.TEXT_PLAIN_VALUE])
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun create(session: HttpSession, @RequestBody marker: String) {
        session.setAttribute(MARKER_ATTRIBUTE, marker)
    }

    @GetMapping(produces = [MediaType.TEXT_PLAIN_VALUE])
    fun read(request: HttpServletRequest): ResponseEntity<String> {
        val marker = request.getSession(false)?.getAttribute(MARKER_ATTRIBUTE) as? String
            ?: return ResponseEntity.noContent().build()
        return ResponseEntity.ok(marker)
    }

    @PutMapping(consumes = [MediaType.TEXT_PLAIN_VALUE])
    fun update(request: HttpServletRequest, @RequestBody marker: String): ResponseEntity<Void> {
        val session = request.getSession(false) ?: return ResponseEntity.notFound().build()
        session.setAttribute(MARKER_ATTRIBUTE, marker)
        return ResponseEntity.noContent().build()
    }
}
