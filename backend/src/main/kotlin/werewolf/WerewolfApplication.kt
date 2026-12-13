package werewolf

import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication

/** 감염 서비스 백엔드의 자동 구성을 시작하고 `werewolf` 아래의 기능 패키지를 탐색한다. */
@SpringBootApplication
class WerewolfApplication

fun main(args: Array<String>) {
    runApplication<WerewolfApplication>(*args)
}
