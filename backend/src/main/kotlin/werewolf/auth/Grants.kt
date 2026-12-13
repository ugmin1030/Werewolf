package werewolf.auth

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import java.util.UUID
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken
import org.springframework.security.core.authority.SimpleGrantedAuthority
import org.springframework.security.core.context.SecurityContextHolder
import org.springframework.security.core.context.SecurityContext
import org.springframework.session.SessionRepository
import org.springframework.security.web.context.HttpSessionSecurityContextRepository
import org.springframework.security.web.csrf.CookieCsrfTokenRepository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import werewolf.guest.BrowserIdentifier
import werewolf.guest.GuestStore
import werewolf.web.Rejected

/** Spring Session의 컨테이너 접근 시각은 권한 연장에 사용하지 않는다. */
@Service
internal class Grants(
    private val jdbc: JdbcClient,
    private val sessions: HttpSessionSecurityContextRepository,
    private val persisted: SessionRepository<*>,
    private val csrf: CookieCsrfTokenRepository,
    private val store: GuestStore,
) {
    private fun grant(): UUID? = SecurityContextHolder.getContext().authentication?.details as? UUID

    fun current(request: HttpServletRequest, lock: Boolean = false): UUID? {
        val id = grant() ?: return null
        if (lock) {
            jdbc.sql("SELECT grant_id FROM login_grant WHERE grant_id=? FOR UPDATE")
                .param(id).query(UUID::class.java).optional()
        }
        val member = jdbc.sql(
            """SELECT member_id FROM login_grant WHERE grant_id=?
               AND active_at + interval '30 minutes' > clock_timestamp()
               AND started_at + interval '8 hours' > clock_timestamp()""",
        ).param(id).query(UUID::class.java).optional().orElse(null)
        if (member == null) {
            request.getSession(false)?.invalidate()
            SecurityContextHolder.clearContext()
            throw Rejected("EXPIRED", 401)
        }
        return member
    }

    fun interact(requestId: UUID) {
        val inserted = jdbc.sql("INSERT INTO interaction VALUES (?,?) ON CONFLICT DO NOTHING")
            .param(checkNotNull(grant())).param(requestId).update()
        if (inserted == 1) touch()
    }

    fun touch() {
        val rows = jdbc.sql(
            """UPDATE login_grant SET active_at=clock_timestamp() WHERE grant_id=?
               AND active_at + interval '30 minutes' > clock_timestamp()
               AND started_at + interval '8 hours' > clock_timestamp()""",
        ).param(checkNotNull(grant())).update()
        if (rows != 1) throw Rejected("EXPIRED", 401)
    }

    /** 새 컨텍스트의 JDBC 저장에 실패하면 로그인 시 게스트 종료와 권한 발급을 함께 롤백한다. */
    @Transactional
    fun signIn(
        member: UUID, browser: BrowserIdentifier,
        request: HttpServletRequest, response: HttpServletResponse,
    ) {
        val key = store.lockBrowser(browser.digest()) ?: throw Rejected("BROWSER")
        val guest = store.lockOpen(key)
        // 최초 가입과 세션 재발급 사이에 다른 탭이 연 게스트도 인증 커밋 시 종료한다.
        // 새 게스트의 활동은 이미 확정한 승계에 추가하지 않는다.
        if (guest != null) {
            check(jdbc.sql("UPDATE guest_account SET ended_at=clock_timestamp() WHERE guest_id=?")
                .param(guest.id).update() == 1)
        }
        // 이전 게스트로 제출된 지연 접속은 이미 소비된 순서가 된다.
        jdbc.sql("UPDATE guest_browser SET next_visit=next_visit+1 WHERE browser_id=?").param(key).update()
        grant()?.let { jdbc.sql("DELETE FROM login_grant WHERE grant_id=?").param(it).update() }
        val id = jdbc.sql("INSERT INTO login_grant(member_id) VALUES (?) RETURNING grant_id")
            .param(member).query(UUID::class.java).single()
        request.getSession(false)?.invalidate()
        val token = UsernamePasswordAuthenticationToken.authenticated(
            member.toString(), null, listOf(SimpleGrantedAuthority("ROLE_MEMBER")),
        )
        token.details = id
        val context = SecurityContextHolder.createEmptyContext()
        context.authentication = token
        // JDBC immediate flush로 세션과 보안 컨텍스트 쓰기를 메서드 안에서 완료한다.
        // 저장소가 속성 INSERT 오류를 동시 삭제로 보고 무시하더라도 성공으로 전환하지 않는다.
        // 새 JDBC 조회로 실제 권한까지 확인한 후에만 기존 게스트 종료 트랜잭션을 커밋한다.
        try {
            sessions.saveContext(context, request, response)
            val session = request.getSession(false) ?: throw Rejected("RETRY", 503)
            val saved = persisted.findById(session.id)
                ?.getAttribute<SecurityContext>(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY)
            if (saved?.authentication?.details != id) throw Rejected("RETRY", 503)
        } catch (ex: RuntimeException) {
            request.getSession(false)?.invalidate()
            throw ex
        }
        SecurityContextHolder.setContext(context)
        csrf.saveToken(csrf.generateToken(request), request, response)
    }
}
