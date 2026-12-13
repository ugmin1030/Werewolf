package werewolf.registration

import java.util.UUID
import java.security.MessageDigest
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import werewolf.guest.BrowserIdentifier
import werewolf.guest.GuestClock
import werewolf.guest.GuestStore
import werewolf.invitation.Invitations
import werewolf.web.Rejected

/** 가입 업무의 한 커밋 경계. 세션 발급은 이 커밋 이후 다시 시도할 수 있다. */
@Service
internal class Registration(
    private val jdbc: JdbcClient, private val store: GuestStore,
    private val clock: GuestClock, private val invitations: Invitations,
) {
    // 실제 감염원은 잠근 게스트가 결정한다. 재시도 시에는 최초 요청의 초대 입력도 바뀌지 않아야 한다.
    private fun invitationDigest(input: String?) = MessageDigest.getInstance("SHA-256")
        .digest((input?.let { "1$it" } ?: "0").toByteArray(Charsets.UTF_8))

    fun completed(id: UUID, browser: BrowserIdentifier, invitation: String? = null): UUID? {
        return jdbc.sql(
            """SELECT member_id,browser_hash=? AND (invitation_digest IS NULL OR invitation_digest=?) AS owned
               FROM registration WHERE request_id=?""",
        ).param(browser.digest()).param(invitationDigest(invitation)).param(id).query { r, _ ->
            if (!r.getBoolean("owned")) throw Rejected("REUSED")
            r.getObject("member_id", UUID::class.java)
        }.optional().orElse(null)
    }

    @Transactional
    fun create(browser: BrowserIdentifier, id: UUID, name: String, hash: String, invitation: String?): UUID {
        val key = store.lockBrowser(browser.digest()) ?: throw Rejected("BROWSER")
        // 같은 요청이 잠금 대기 중 완료됐다면 밖에서 원래 비밀번호로 다시 인증한다.
        if (completed(id, browser, invitation) != null) throw Rejected("RECOVER")
        val old = store.lockOpen(key) ?: throw Rejected("STALE")
        val now = clock.now()
        val guest = if (old.isValidAt(now)) old else {
            store.end(old.id, now)
            store.create(key, now, invitations.owner(invitation))
        }
        val member = jdbc.sql(
            "INSERT INTO member_account(nickname,password_hash) VALUES (?,?) ON CONFLICT DO NOTHING RETURNING member_id",
        ).param(name).param(hash).query(UUID::class.java).optional().orElseThrow { Rejected("TAKEN") }
        jdbc.sql("INSERT INTO infection(member_id,parent_id) VALUES (?,?)")
            .param(member).param(guest.inviter).update()
        check(jdbc.sql("UPDATE activity_owner SET member_id=?,guest_id=NULL WHERE guest_id=?")
            .param(member).param(guest.id).update() == 1)
        store.end(guest.id, now)
        val inserted = jdbc.sql(
            """INSERT INTO registration(request_id,browser_hash,old_guest,member_id,invitation_digest)
               VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING""",
        ).param(id).param(browser.digest()).param(guest.id).param(member).param(invitationDigest(invitation)).update()
        if (inserted != 1) throw Rejected("REUSED")
        store.recordUse(key)
        return member
    }
}
