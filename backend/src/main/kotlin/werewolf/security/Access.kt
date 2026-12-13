package werewolf.security

import jakarta.servlet.http.HttpServletResponse
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.security.config.annotation.web.builders.HttpSecurity
import org.springframework.security.core.userdetails.UserDetailsService
import org.springframework.security.core.userdetails.UsernameNotFoundException
import org.springframework.security.web.SecurityFilterChain
import org.springframework.security.web.csrf.CookieCsrfTokenRepository
import org.springframework.security.web.csrf.CsrfTokenRequestAttributeHandler
import org.springframework.security.web.context.HttpSessionSecurityContextRepository
import org.springframework.security.web.savedrequest.NullRequestCache

/** 브라우저 쓰기는 같은 호스트의 보안 쿠키와 명시적 요청 헤더가 모두 필요하다. */
@Configuration(proxyBeanMethods = false)
internal class Access {
    @Bean
    fun sessions() = HttpSessionSecurityContextRepository()

    // 기본 개발 계정과 자동 생성된 비밀번호를 사용하지 않는다.
    @Bean
    fun noDefaultLogin() = UserDetailsService { throw UsernameNotFoundException("Disabled") }

    @Bean
    fun csrf(): CookieCsrfTokenRepository = CookieCsrfTokenRepository.withHttpOnlyFalse().apply {
            setCookieName("__Host-XSRF-TOKEN")
            setCookieCustomizer { it.secure(true).sameSite("Lax").path("/") }
        }

    @Bean
    fun web(http: HttpSecurity, sessions: HttpSessionSecurityContextRepository, csrf: CookieCsrfTokenRepository): SecurityFilterChain {
        http.csrf {
            it.csrfTokenRepository(csrf)
            it.csrfTokenRequestHandler(CsrfTokenRequestAttributeHandler().apply {
                // GET /api/state에서만 JS용 위조 방지 쿠키를 실제로 발급한다.
                setCsrfRequestAttributeName("_csrf")
            })
        }.authorizeHttpRequests {
            it.requestMatchers("/", "/index.html", "/assets/**", "/art/**", "/error",
                "/api/state", "/api/browser", "/api/visits", "/api/clicks", "/api/register", "/api/login",
                "/actuator/prometheus", "/actuator/health", "/actuator/health/**", "/v3/api-docs").permitAll()
                .requestMatchers("/api/board", "/api/diary").hasRole("MEMBER")
                .anyRequest().denyAll()
        }.requestCache { it.requestCache(NullRequestCache()) }
            .securityContext { it.securityContextRepository(sessions).requireExplicitSave(true) }
            .exceptionHandling { config ->
                config.authenticationEntryPoint { _, res, _ -> failure(res, 401, "LOGIN_REQUIRED") }
                config.accessDeniedHandler { _, res, _ -> failure(res, 403, "DENIED") }
            }
        http.logout { it.disable() }
        return http.build()
    }

    private fun failure(res: HttpServletResponse, status: Int, code: String) {
        res.status = status
        res.contentType = "application/json"
        res.writer.write("""{"code":"$code"}""")
    }
}
