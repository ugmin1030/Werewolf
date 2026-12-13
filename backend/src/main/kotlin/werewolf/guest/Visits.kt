package werewolf.guest

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import java.util.UUID
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.security.web.csrf.CsrfToken
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.*
import werewolf.web.*
import werewolf.auth.Grants

/** 탭이 전송하는 순서는 서버가 마지막 상태에서 제시한 다음 값 하나만 허용한다. */
internal data class Entry(val requestId: UUID, val order: Long, val invitation: String? = null, val refresh: Boolean = false)

@RestController
@RequestMapping("/api")
internal class Visits(
    private val jdbc: JdbcClient,
    private val store: GuestStore,
    private val guests: GuestService,
    private val grants: Grants,
) {
    /** HTML GET과 분리된 자동 조회다. 미등록 식별자로 게스트를 만들 수 없다. */
    @GetMapping("/state")
    fun state(request: HttpServletRequest, csrf: CsrfToken): State {
        csrf.token
        return snapshot(request)
    }

    /** 식별자 발급과 계정 생성을 분리해 쿠키가 브라우저에 도달한 뒤에만 계정을 만든다. */
    @PostMapping("/browser")
    fun prepare(request: HttpServletRequest, response: HttpServletResponse): State {
        val current = snapshot(request)
        if (current.next > 0 || current.nickname != null) return current
        val browser = BrowserIdentifier.issue()
        store.registerBrowser(browser.digest())
        response.issue(browser)
        return State(next = 1)
    }

    /** 적용된 새 방문만 쿠키와 DB의 기한을 연장한다. 역순·중복은 현재 상태로 수렴한다. */
    @PostMapping("/visits")
    @Transactional
    fun visit(@RequestBody entry: Entry, request: HttpServletRequest, response: HttpServletResponse): State {
        val member = grants.current(request, lock = true)
        if (member != null) {
            if (entry.order == 0L) grants.interact(entry.requestId)
            return snapshot(request)
        }
        val browser = request.requireBrowser()
        val id = store.lockBrowser(browser.digest()) ?: throw Rejected("BROWSER")
        val next = jdbc.sql("SELECT next_visit FROM guest_browser WHERE browser_id=?")
            .param(id).query(Long::class.java).single()
        if (entry.order !in 1..next) throw Rejected("ORDER")
        request.setAttribute("outcome", "duplicate")
        if (entry.order == next) {
            val before = store.lockOpen(id)
            val result = guests.confirm(browser, Visit(entry.requestId, next, invitation = entry.invitation, refresh = entry.refresh))
            if (result.applied) {
                request.setAttribute("outcome", when {
                    before == null -> "created"
                    before.id == result.guest?.id -> "renewed"
                    before.expiresAt <= checkNotNull(result.guest).lastUsedAt -> "expired"
                    else -> "replaced"
                })
                jdbc.sql("UPDATE guest_browser SET next_visit=next_visit+1 WHERE browser_id=?").param(id).update()
                response.issue(browser)
            }
        }
        return snapshot(request)
    }

    private fun snapshot(request: HttpServletRequest): State {
        val member = grants.current(request)
        if (member != null) {
            return jdbc.sql(
                """SELECT m.nickname,m.invitation,a.score,a.revision FROM member_account m
                   JOIN activity_owner a USING(member_id) WHERE member_id=?""",
            ).param(member).query { rs, _ ->
                State(member, rs.getString(1), rs.getObject(2, UUID::class.java), rs.getLong(3), rs.getLong(4))
            }.single()
        }
        val browser = request.browser() ?: return State()
        return jdbc.sql(
            """
            SELECT b.next_visit,g.guest_id,a.score,a.revision
            FROM guest_browser b LEFT JOIN guest_account g
              ON g.browser_id=b.browser_id AND g.ended_at IS NULL AND g.expires_at>clock_timestamp()
            LEFT JOIN activity_owner a ON a.guest_id=g.guest_id
            WHERE b.identifier_hash=?
            """,
        ).param(browser.digest()).query { rs, _ ->
            State(actor = rs.getObject("guest_id", UUID::class.java), score = rs.getLong("score"),
                revision = rs.getLong("revision"), next = rs.getLong("next_visit"))
        }.optional().orElse(State())
    }
}
