package werewolf.invitation

import java.util.UUID
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Repository

/** 클라이언트의 부모 ID를 받지 않는다. SQL 실패와 정상 조회 결과 없음은 다른 결과다. */
@Repository
internal class Invitations(private val jdbc: JdbcClient) {
    fun owner(code: String?): UUID? {
        if (code == null || code.length != 36) return null
        val token = try {
            UUID.fromString(code)
        } catch (_: IllegalArgumentException) {
            return null
        }
        if (!code.equals(token.toString(), ignoreCase = true)) return null
        return jdbc.sql("SELECT member_id FROM member_account WHERE invitation = ?")
            .param(token).query(UUID::class.java).optional().orElse(null)
    }
}
