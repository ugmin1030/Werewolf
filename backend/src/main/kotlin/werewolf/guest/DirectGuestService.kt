package werewolf.guest

import java.time.Instant
import java.util.UUID
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Isolation
import org.springframework.transaction.annotation.Transactional

/**
 * 서버가 DIRECT로 확인한 실제 방문 또는 직접 새로고침. 재시도에는 같은 ID와 브라우저별 순서를 쓴다.
 * [expectedGuestId]가 지정된 요청은 그 게스트가 아직 유효할 때만 갱신할 수 있다.
 */
internal data class DirectVisit(val requestId: UUID, val order: Long, val expectedGuestId: UUID? = null) {
    init {
        require(order > 0) { "접속 순서는 양수여야 한다" }
    }
}

/** 종료되지 않은 DIRECT 게스트의 이용 구간. 만료 시각 자체는 유효 구간에 속하지 않는다. */
internal data class DirectGuest(val id: UUID, val lastUsedAt: Instant, val expiresAt: Instant) {
    fun isValidAt(now: Instant): Boolean = now < expiresAt
}

/** [applied]가 거짓이면 재시도·오래된 요청이다. 이때 쿠키 수명을 새로 시작해서는 안 된다. */
internal data class VisitResult(val guest: DirectGuest?, val applied: Boolean)

/** 비로그인 접속만 처리한다. 초대 유효성 판정과 회원 세션 확인은 호출 전에 끝나 있어야 한다. */
@Service
internal class DirectGuestService(private val store: GuestStore, private val clock: GuestClock) {
    /** 자동 조회는 브라우저 등록, 만료 처리, 이용 시각 갱신을 일으키지 않는다. */
    fun current(browser: BrowserIdentifier): DirectGuest? =
        store.findOpen(browser.digest())?.takeIf { it.isValidAt(clock.now()) }

    /**
     * 브라우저 행을 먼저 잠그고 잠금 대기가 끝난 시각으로 판정한다.
     * 접속 기록·기존 계정 종료·새 계정 생성은 함께 커밋되므로 실패한 접속 ID도 재시도할 수 있다.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    fun confirm(browser: BrowserIdentifier, visit: DirectVisit): VisitResult {
        val hash = browser.digest()
        if (visit.expectedGuestId == null) store.registerBrowser(hash)
        val browserId = store.lockBrowser(hash) ?: return VisitResult(null, applied = false)
        val open = store.lockOpen(browserId)
        val now = clock.now()
        val current = open?.takeIf { it.isValidAt(now) }

        // 이전 탭의 계정 지정 요청은 순서가 더 커도 최신 계정을 변경하거나 교체할 수 없다.
        if (visit.expectedGuestId != null && visit.expectedGuestId != current?.id) {
            return VisitResult(null, applied = false)
        }
        if (!store.recordNewVisit(browserId, visit)) return VisitResult(current, applied = false)

        if (current != null) return VisitResult(store.renew(current.id, now), applied = true)
        if (open != null) store.end(open.id, now)
        return VisitResult(store.create(browserId, now), applied = true)
    }

    /** 지연된 만료 판정은 잠금 획득 후 대상과 기한을 재확인한다. 후속 계정까지 종료하지 않는다. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    fun expireIfDue(browser: BrowserIdentifier, expectedGuestId: UUID): Boolean {
        val browserId = store.lockBrowser(browser.digest()) ?: return false
        val guest = store.lockOpen(browserId) ?: return false
        val now = clock.now()
        if (guest.id != expectedGuestId || guest.isValidAt(now)) return false
        store.end(guest.id, now)
        return true
    }
}
