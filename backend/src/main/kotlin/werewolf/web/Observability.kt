package werewolf.web

import io.micrometer.core.instrument.MeterRegistry
import io.swagger.v3.oas.models.Operation
import io.swagger.v3.oas.models.parameters.Parameter
import io.swagger.v3.oas.models.responses.ApiResponse
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springdoc.core.customizers.OperationCustomizer
import org.springframework.beans.factory.annotation.Value
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.web.servlet.HandlerInterceptor
import org.springframework.web.servlet.config.annotation.InterceptorRegistry
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer
import java.util.UUID

/** 요청별 식별자는 로그 상관관계에만 사용한다. 개별 사용자 값은 메트릭에 넣지 않는다. */
@Configuration(proxyBeanMethods = false)
internal class Observability(
    private val metrics: MeterRegistry,
    @Value("\${INSTANCE:local}") private val instance: String,
) : WebMvcConfigurer {
    override fun addInterceptors(registry: InterceptorRegistry) {
        registry.addInterceptor(object : HandlerInterceptor {
            override fun preHandle(req: HttpServletRequest, res: HttpServletResponse, handler: Any): Boolean {
                res.setHeader("X-Request-Id", UUID.randomUUID().toString())
                res.setHeader("X-Werewolf-Instance", instance)
                res.setHeader("Cache-Control", "no-store")
                return true
            }

            override fun afterCompletion(
                req: HttpServletRequest, res: HttpServletResponse, handler: Any, ex: Exception?,
            ) {
                val action = (handler as? org.springframework.web.method.HandlerMethod)?.method?.name ?: "other"
                val result = if (res.status >= 400) "refused" else req.getAttribute("outcome") as? String ?: "ok"
                metrics.counter("werewolf.requests", "instance", instance, "action", action,
                    "result", result, "status", res.status.toString()).increment()
                if (action != "state") {
                    org.slf4j.LoggerFactory.getLogger("werewolf.request").atInfo()
                        .addKeyValue("trace", res.getHeader("X-Request-Id"))
                        .addKeyValue("instance", instance).addKeyValue("action", action)
                        .addKeyValue("status", res.status).addKeyValue("result", result).log("request")
                }
            }
        }).addPathPatterns("/api/**")
    }

    @Bean
    fun contracts() = OperationCustomizer { op: Operation, handler ->
        val name = handler.method.name
        op.description = when (name) {
            "state" -> "자동 조회. __Host-XSRF-TOKEN 발급. 활동 기한을 갱신하지 않는다."
            "prepare" -> "미등록 브라우저에서만 __Host-werewolf-guest 발급. 계정 생성 없음."
            "visit" -> "브라우저 쿠키와 서버가 반환한 next 필수. 재시도는 동일 요청 ID·순서 사용."
            "register" -> "닉네임 형식 → 중복 → 비밀번호. 동일 ID는 원래 브라우저·입력과 자격 증명 확인 후 인증만 복구한다. 새 게스트는 합산 없이 종료."
            "login" -> "브라우저 쿠키 필수. 성공하면 게스트를 종료하고 회원 세션을 발급한다."
            "click" -> "actor는 현재 계정과 일치해야 한다. 동일 requestId는 예산 차감 없이 최초 결과를 반환한다. 신규 요청은 소유자별 최대 120건의 여유와 초당 20건의 회복 한도를 공유한다."
            "board", "diary" -> "유효한 __Host-werewolf-member 회원 세션 전용."
            else -> op.description
        }
        if (name in listOf("prepare", "visit", "register", "login", "click")) {
            op.addParametersItem(Parameter().name("X-XSRF-TOKEN").`in`("header").required(true)
                .description("같은 출처의 __Host-XSRF-TOKEN 값").schema(io.swagger.v3.oas.models.media.StringSchema()))
        }
        if (op.responses == null) op.responses = io.swagger.v3.oas.models.responses.ApiResponses()
        mapOf(
            "400" to "NAME, LENGTH, CHARACTER, INPUT", "401" to "LOGIN, LOGIN_REQUIRED, EXPIRED",
            "403" to "DENIED", "409" to "BROWSER, ORDER, STALE, TAKEN, REUSED",
            "429" to "RATE. 신규 클릭은 반영되지 않으며 같은 ID로 재시도 가능. 인증은 브라우저별 분당 12건, 공통 60건.", "503" to "RETRY. 같은 ID로 재시도",
        ).forEach { (code, description) -> op.responses.addApiResponse(code, ApiResponse().description(description)) }
        op
    }
}
