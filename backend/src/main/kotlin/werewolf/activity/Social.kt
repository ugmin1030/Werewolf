package werewolf.activity

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import java.util.UUID
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.*
import werewolf.auth.Grants
import werewolf.guest.GuestClock
import werewolf.guest.GuestStore
import werewolf.web.*

internal data class Click(val actor: UUID, val requestId: UUID)

/** 승인된 클릭만 실제 이용으로 계산한다. 과거 응답의 actor와 revision도 클라이언트에서 확인한다. */
@RestController
@RequestMapping("/api")
internal class Social(
    private val store: GuestStore, private val clock: GuestClock, private val activity: Activity,
    private val grants: Grants,
) {
    @PostMapping("/clicks")
    @Transactional
    fun click(@RequestBody input: Click, request: HttpServletRequest, response: HttpServletResponse): Score {
        val member = grants.current(request, lock = true)
        if (member != null) {
            if (member != input.actor) throw Rejected("STALE")
            val score = activity.click(member, true, input.requestId)
            request.setAttribute("outcome", if (score.applied) "credited" else "duplicate")
            if (score.applied) grants.touch()
            return score
        }
        val browser = request.requireBrowser()
        val key = store.lockBrowser(browser.digest()) ?: throw Rejected("BROWSER")
        val guest = store.lockOpen(key) ?: throw Rejected("STALE")
        val now = clock.now()
        if (guest.id != input.actor || !guest.isValidAt(now)) throw Rejected("STALE")
        val score = activity.click(guest.id, false, input.requestId)
        request.setAttribute("outcome", if (score.applied) "credited" else "duplicate")
        if (score.applied) {
            store.renew(guest.id, now)
            store.recordUse(key)
            response.issue(browser)
        }
        return score
    }

    @GetMapping("/diary")
    fun diary(request: HttpServletRequest) = activity.diary(grants.current(request) ?: throw Rejected("EXPIRED", 401))

    @GetMapping("/board")
    fun board(request: HttpServletRequest): List<Place> {
        grants.current(request) ?: throw Rejected("EXPIRED", 401)
        return activity.board()
    }
}
