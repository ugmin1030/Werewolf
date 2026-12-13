package werewolf.auth

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.web.bind.annotation.*
import werewolf.registration.Registration
import werewolf.web.*

/** 업무 데이터의 성공과 인증 세션의 성공을 분리한다. 요청 ID만으로는 인증하지 않는다. */
@RestController
@RequestMapping("/api")
internal class Accounts(
    private val credentials: CredentialsService, private val signup: Registration, private val grants: Grants,
) {
    @PostMapping("/login")
    fun login(@RequestBody input: Credentials, request: HttpServletRequest, response: HttpServletResponse) {
        credentials.limit("auth", 60)
        val browser = request.requireBrowser()
        if (grants.current(request) != null) throw Rejected("STALE")
        val account = credentials.login(input)
        grants.signIn(account.id, browser, true, request, response)
    }

    @PostMapping("/register")
    fun register(@RequestBody input: Credentials, request: HttpServletRequest, response: HttpServletResponse) {
        credentials.limit("auth", 60)
        val id = input.requestId ?: throw Rejected("INPUT", 400)
        val browser = request.requireBrowser()
        fun recover(): Boolean {
            val saved = signup.completed(id, browser) ?: return false
            val account = credentials.login(input)
            if (account.id != saved || input.nickname != account.nickname) throw Rejected("REUSED")
            val current = grants.current(request)
            if (current != null && current != saved) throw Rejected("REUSED")
            if (current == null) grants.signIn(saved, browser, false, request, response)
            request.setAttribute("outcome", "recovered")
            return true
        }

        if (recover()) return
        if (grants.current(request) != null) throw Rejected("STALE")
        if (!Input.nickname(input.nickname)) throw Rejected("NAME", 400)
        if (credentials.find(input.nickname) != null) {
            if (recover()) return
            throw Rejected("TAKEN")
        }
        val encoded = credentials.encode(input.password)
        val member = try {
            signup.create(browser, id, input.nickname, encoded, input.invitation)
        } catch (ex: Rejected) {
            if ((ex.code == "RECOVER" || ex.code == "TAKEN") && recover()) return
            throw ex
        }
        grants.signIn(member, browser, false, request, response)
        request.setAttribute("outcome", "transferred")
    }
}
