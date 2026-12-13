# 늑대인간 감염시키기

서경대학교 클라우드 컴퓨팅 텀 프로젝트다. 게스트로 시작해 사회생활로 인간성을 쌓고 회원가입 시 기록을 승계하는 서비스를 목표로 한다. 초대는 선택 사항이다. 가입 시 유효한 초대자가 있으면 해당 회원을 부모로, 그 외 정상적으로 판정된 가입은 부모 없는 시조로 기록한다. 여러 시조를 허용한다. [프로젝트 지침](AGENTS.md) · [승인 정책과 서비스 설계](docs/service-design.md)

## 현재 구현 상태

- Kotlin·Spring Boot 앱은 PostgreSQL에 연결해 Flyway 마이그레이션을 적용한다. Spring Session JDBC 세션 저장·재조회, 새 JVM 복구, 두 JVM의 HTTP 쿠키 공유와 Actuator 헬스를 로컬에서 검증한다.
- 2-1A에서 서버 내부의 DIRECT 게스트 생명주기를 구현했다. `BrowserIdentifier`가 만든 브라우저 식별자와 게스트 계정 UUID는 독립적이다. `DirectGuestService`의 `confirm`은 실제 접속을 확정하고, `current`는 이용 기간을 연장하지 않고 조회한다. `expireIfDue`는 지정한 계정의 만료를 잠금 후 재확인한다.
- React는 독립적인 최소 진입 화면이다. 게스트 쿠키용 HTTP API와 탭 동기화, 실제 초대 조회, 사회생활·일기·회원 인증·승계·감염·랭킹 및 운영 배포는 후속 단계에 속한다. 아래 개발 기록은 각 검증일의 범위를 담는다.

## 로컬 개발

### React 진입 화면

검증에 사용한 버전은 Node.js 24.15.0과 npm 11.12.1이다. 프로젝트 루트에서 다음 명령을 실행한다. `npm ci`는 `frontend/package-lock.json`에 기록된 버전으로 설치한다. 이 화면은 백엔드나 DB 없이 열 수 있다.

```powershell
Set-Location frontend
npm.cmd ci
npm.cmd run dev
```

개발 서버가 출력한 로컬 URL을 브라우저에서 연다. 기본 주소는 `http://127.0.0.1:5173/`이다. 개발 서버를 `Ctrl+C`로 종료하거나, `frontend/`에서 별도 터미널을 열어 다음 명령을 실행한다.

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run preview -- --port 4173 --strictPort
```

`test`는 Vitest를 한 번 실행한다. `build`는 TypeScript 타입 검사 후 `dist/`를 생성하고, `preview`는 그 산출물을 제공한다. `http://127.0.0.1:4173/`에서 제목을 확인하고 새로고침한다. 개발자 도구의 Console에서 오류를, Network에서 문서·JS·CSS 응답을 확인할 수 있다. macOS와 Linux에서는 `npm.cmd` 대신 `npm`을 사용한다. [Vite 가이드](https://vite.dev/guide/) · [Vitest 가이드](https://vitest.dev/guide/)

### 백엔드 빌드와 PostgreSQL 통합 테스트

- JDK 21이 필요하다. `JAVA_HOME`에 JDK 21 경로를 설정한다. PowerShell에서는 `& "$env:JAVA_HOME\bin\java.exe" -version`으로 Gradle이 사용할 JDK를 확인할 수 있다.
- 빌드는 `backend/`에 포함된 Gradle Wrapper를 사용한다. 첫 빌드에는 Gradle과 Maven 의존성을 받는 네트워크 연결이 필요하다.
- 통합 테스트는 실행 중인 Linux Docker 엔진에서 PostgreSQL 17 컨테이너를 시작한다. 첫 실행 시 컨테이너 이미지를 내려받는다.

프로젝트 루트에서 실행한다. 통합 테스트는 앱을 임의의 로컬 포트에서 시작하고, 테스트가 끝나면 앱과 DB 컨테이너를 종료한다.

```powershell
.\backend\gradlew.bat -p backend build
```

macOS와 Linux에서는 `sh ./backend/gradlew -p backend build`를 실행한다. 실행 JAR은 `backend/build/libs/`, 테스트 보고서는 `backend/build/reports/tests/test/index.html`에서 확인할 수 있다.

Windows의 OneDrive 폴더에서 Gradle이 이전 산출물을 삭제하지 못하면 `-PwerewolfBuildDir`로 동기화 대상 밖의 출력 경로를 지정할 수 있다. 이 경우 `libs/`와 `reports/tests/test/`는 지정한 경로 아래에 생성된다.

```powershell
$werewolfOutput = Join-Path $env:LOCALAPPDATA 'Werewolf\backend-build'
.\backend\gradlew.bat -p backend "-PwerewolfBuildDir=$werewolfOutput" build
```

이전 테스트 결과나 빌드 캐시를 재사용하지 않고 회귀를 검증하려면 위와 같은 PowerShell 창에서 다음 명령을 실행한다. 클래스별 실행 건수와 실패·오류·건너뜀 수는 `$werewolfOutput/test-results/test/TEST-*.xml`에 기록된다.

```powershell
.\backend\gradlew.bat -p backend "-PwerewolfBuildDir=$werewolfOutput" --no-build-cache build --rerun-tasks
```

#### 2-1A 게스트 테스트 재현

Windows의 PowerShell 7에서 프로젝트 루트를 기준으로 실행한다. 아래 JDK 경로는 검증 PC의 예시다. 전용 출력 디렉터리는 OneDrive 밖에 둔다. 첫 테스트 명령은 게스트 패키지만, 다음 명령은 기존 세션 회귀를 포함한 백엔드 전체를 실행한다.

```powershell
Set-Location backend
$env:JAVA_HOME = Join-Path $HOME '.jdks/ms-21.0.10'
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
$werewolfOutput = Join-Path $env:TEMP 'werewolf-direct-mxlr9mlv\backend-build'
docker version
.\gradlew.bat "-PwerewolfBuildDir=$werewolfOutput" "-Pkotlin.compiler.execution.strategy=in-process" --no-daemon --no-build-cache test --tests 'werewolf.guest.*'
.\gradlew.bat "-PwerewolfBuildDir=$werewolfOutput" "-Pkotlin.compiler.execution.strategy=in-process" --no-daemon --no-build-cache build --rerun-tasks
```

이 테스트는 Testcontainers의 일회용 PostgreSQL 17을 사용한다. 경합 검증에는 한 DB에 선행·대기·관찰 연결이 동시에 필요하다. `reports/tests/test/index.html`과 `test-results/test/`는 각 실행의 출력 경로 아래에 생성된다. 다음 실행은 이전 실행의 같은 경로에 보고서를 다시 작성한다.

### 앱 단독 실행

최초 실행에는 마이그레이션을 적용할 수 있는 빈 로컬 PostgreSQL 데이터베이스와 접속 계정이 필요하다. 아래 PowerShell 7 예제의 URL과 사용자 이름은 개발 환경에 맞게 바꾼다. Spring Boot는 `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, `SPRING_DATASOURCE_PASSWORD`로 접속 정보를 받는다.

```powershell
$env:SPRING_DATASOURCE_URL = 'jdbc:postgresql://127.0.0.1:15432/werewolf'
$env:SPRING_DATASOURCE_USERNAME = 'werewolf'
$env:SPRING_DATASOURCE_PASSWORD = Read-Host '개발 DB 비밀번호' -MaskInput
$env:SERVER_ADDRESS = '127.0.0.1'
.\backend\gradlew.bat -p backend bootRun
```

같은 PC의 별도 터미널에서 헬스 응답을 확인한다.

```powershell
Invoke-RestMethod http://127.0.0.1:8080/actuator/health
```

DB 연결이 정상이면 `UP`을 반환한다. Actuator의 HTTP 노출은 헬스 엔드포인트로 제한되며, DB 연결 세부 정보는 응답에 포함되지 않는다.

#### 일회용 DB와 실행 JAR로 브라우저에서 확인

별도의 Spring·Flyway 접속 설정이 없는 검증용 PowerShell 7 창에서 위의 `-PwerewolfBuildDir` 예제로 빌드한 뒤 실행한다. 기본 출력 경로로 빌드했다면 첫 줄의 `$werewolfOutput` 대신 `'backend/build'`를 사용한다. DB는 루프백의 임의 포트를 받고, 비밀번호는 현재 실행에서 생성한다.

```powershell
$jar = Get-ChildItem (Join-Path $werewolfOutput 'libs') -Filter '*.jar' | Where-Object Name -NotLike '*-plain.jar' | Select-Object -First 1
$db = $null
try {
    $env:POSTGRES_PASSWORD = [guid]::NewGuid().ToString('N')
    $db = docker run --rm -d -p 127.0.0.1::5432 -e POSTGRES_DB=werewolf -e POSTGRES_USER=werewolf -e POSTGRES_PASSWORD postgres:17-alpine
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL 컨테이너 시작 실패' }
    for ($i = 0; $i -lt 60; $i++) {
        docker exec $db pg_isready -h 127.0.0.1 -U werewolf -d werewolf *> $null
        if ($LASTEXITCODE -eq 0) { break }
        Start-Sleep -Seconds 1
    }
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL 준비 시간 초과' }
    $dbEndpoint = docker port $db 5432/tcp
    $env:SPRING_DATASOURCE_URL = "jdbc:postgresql://$dbEndpoint/werewolf"
    $env:SPRING_DATASOURCE_USERNAME = 'werewolf'
    $env:SPRING_DATASOURCE_PASSWORD = $env:POSTGRES_PASSWORD
    $env:SERVER_ADDRESS = '127.0.0.1'
    $env:SERVER_PORT = '0'
    & "$env:JAVA_HOME\bin\java.exe" -jar $jar.FullName
} finally {
    if ($db) { docker stop $db | Out-Null }
    Remove-Item Env:POSTGRES_PASSWORD, Env:SPRING_DATASOURCE_PASSWORD -ErrorAction SilentlyContinue
}
```

앱 로그의 `Tomcat started on port`에 표시된 포트로 `http://127.0.0.1:<포트>/actuator/health`를 연다. 브라우저 개발자 도구의 Network에서 문서 응답이 HTTP 200이고 JSON의 `status`가 `UP`인지 확인한다. 현재 응답에는 `groups`에 헬스 그룹 이름도 표시된다. DB 주소·계정·구성 요소별 상태는 공개되지 않는다. `Ctrl+C`로 JAR을 종료하면 위 블록이 일회용 컨테이너를 정리한다.

## 단계별 개발 계획

| 단계 | 구현 및 확인 기준 |
| --- | --- |
| 1. 백엔드 기반 | JDK 21에서 Kotlin·Spring Boot를 빌드하고 빈 PostgreSQL에 Flyway 마이그레이션을 적용한다. HTTP 헬스 응답과 JDBC 세션 저장·조회를 확인한다. |
| 2-1. 게스트 생명주기 | 2-1A에서 PostgreSQL 기반 DIRECT 내부 서비스를 구현한다. 2-1B에서 쿠키·접속 확정·브라우저 탭 동기화로 연결한다. |
| 2-2. 사회생활과 일기 저장 | 클릭마다 서버가 결과와 보상, 점수 버전, 일기 기록을 함께 확정하고 동일 클릭의 재시도를 구분한다. |
| 2-3. 가입·인증·승계·최초 감염 | 최신 유효 게스트에서 회원으로 데이터를 한 번 승계하고 최초 감염·개인 링크·가입 결과를 원자적으로 저장한다. 자동 로그인과 실패 복구를 검증한다. |
| 2-4. 초대와 감염 집계 | 무기한 재사용 개인 링크, 초대자 판정, 직접 감염 수와 본인 제외 누적 후손 수 집계·랭킹을 구현한다. |
| 2-5. 게시판·일기장 조회 | 전체 회원의 인간성 순위 및 본인의 최근 일기 최대 100건을 제공한다. |
| 2-6. React 연결과 브라우저 검증 | 동일 출처에서 승인된 화면과 API를 연결하고 Playwright로 회귀를 검증한다. |
| 2-7. 정리와 장애 검증 | 비활성 게스트 정리, 중복 처리 정보 보존, 경합·응답 유실·복구를 검증한다. |
| 3. 로컬 컨테이너 | Docker 이미지와 Compose 실행 환경을 만들고 문서화한 명령으로 앱과 DB의 초기 실행을 재현한다. |
| 4. Azure 배포 | 구독·예산·리전·네트워크를 협의한다. 승인된 Azure 구성을 사용해 동일 출처 HTTPS에서 교수님이 직접 가입하고 체험할 수 있는 경로를 검증한다. |
| 5. 확장 및 복구 | 자동 확장과 인스턴스 교체, 여러 Replica의 세션·감염 데이터 일관성을 검증한다. Probe 구성과 DB 포함 여부는 검토 중이다. |
| 6. CI/CD | GitHub Actions에서 빌드·테스트를 자동화하고 승인된 환경에 대한 배포 흐름을 확인한다. |
| 7. 관측 | Azure Monitor와 Log Analytics에서 요청·오류·리소스 사용량·Replica 변화를 확인한다. |
| 8. 부하 검증 | 통제된 환경에서 k6로 트래픽을 발생시키고 응답 시간, 오류율, Replica 변화와 DB 연결 한계를 기록한다. |
| 9. 인프라 코드화 | Bicep에 Azure 구성을 기록하고 실제 설정과 비교하며 재구축 가능성을 검증한다. |

GitHub Actions CI와 Bicep은 일부 선행할 수 있다. Azure 인증은 OIDC를 사용한다. 배포 후에는 결과 보고서에 사용할 실제 리소스 화면과 접속·기능 검증 결과, 확장 측정값을 기록한다.

## 개발 기록

### 2026-12-10 · 1단계

- Spring Initializr의 Spring Boot 4.2.0, Kotlin 2.4.21 구성을 사용했다. Wrapper는 해당 Kotlin 플러그인의 공식 호환 범위에 있는 Gradle 9.7.0으로 구성했다. Boot 기본 테스트 의존성은 JUnit 6을 사용하므로 `AGENTS.md`의 승인 버전에 맞춰 Jupiter 5.14.3을 지정했다. 통합 테스트는 Spring TestContext 없이 앱을 직접 실행한다. [Kotlin과 Gradle 호환 범위](https://kotlinlang.org/docs/gradle-configure-project.html) · [Spring TestContext 지원 버전](https://docs.spring.io/spring-framework/reference/7.0/testing/testcontext-framework/support-classes.html)
- 애플리케이션은 외부에서 받은 정보로 PostgreSQL에 연결하고, Flyway가 Spring Session JDBC 4.2.0의 PostgreSQL 스키마를 `V1`으로 적용한다. 세션과 세션 속성 테이블은 이후 로그인 기능이 사용한다. 적용된 `V1`을 수정하면 Flyway 체크섬 검증에 실패하므로 후속 스키마 변경은 새 마이그레이션으로 추가한다. [Spring Session JDBC](https://docs.spring.io/spring-session/reference/configuration/jdbc.html)
- 통합 테스트는 Flyway의 `V1` 성공 기록, JDBC 세션 속성 저장과 재조회, HTTP 200 및 `UP` 응답을 확인한다.
- 검증 환경은 Windows, Microsoft OpenJDK 21.0.10, Docker Linux 엔진 27.5.1, PostgreSQL 17.12였다. OneDrive 내의 읽기 전용 속성이 있는 생성물 디렉터리에서 `clean`과 테스트 재실행이 삭제 오류로 중단됐다. `-PwerewolfBuildDir`로 OneDrive 밖에 생성물을 두고 `build`와 `test --rerun`을 각각 다시 실행해 통과했다. 최종 테스트 결과는 1건 통과, 실패·건너뜀 0건이다.
- 빌드한 JAR을 `java -jar`로 별도 실행하고 환경 변수로 새 PostgreSQL에 연결했다. DB에서 `V1` 적용 성공을 확인했고, `/actuator/health`는 HTTP 200과 `UP`을 반환했다. Azure 및 가입 기능 검증은 후속 단계에 해당한다.

### 2026-12-10 · React 개발 기반과 백엔드 로컬 회귀

인증·초대 정책을 정하기 전에도 화면을 개발하고 검증할 수 있도록 `frontend/`에 독립적인 React 진입점을 추가했다. 실행에 필요한 화면은 제목과 프로젝트 설명으로 구성했다. 백엔드는 기존 소스와 V1 마이그레이션으로 다시 빌드했다.

#### React 빌드와 브라우저

- Windows에서 Node.js 24.15.0, npm 11.12.1, React 19.3.1, TypeScript 7.0.2, Vite 8.4.2, Vitest 5.1.2를 사용했다. `frontend/`에서 `npm.cmd install --package-lock-only --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org`로 잠금 파일을 만들고 `npm.cmd ci --no-audit --no-fund`로 새로 설치했다.
- `npm.cmd test`로 jsdom에 React 컴포넌트를 렌더링해 화면의 1단계 제목을 검사했다. 테스트 파일 1개, 테스트 1건 통과, 실패·건너뜀 0건이었다. `npm.cmd run build`의 타입 검사와 프로덕션 번들 생성이 성공했다.
- `npm.cmd run dev -- --port 5173 --strictPort`에서 HTML과 진입 모듈이 각각 HTTP 200을 반환했다. `npm.cmd run preview -- --port 4173 --strictPort`로 빌드 산출물을 제공하고 Playwright CLI로 Chrome 158.0.8127.108을 열었다. 최초 접속과 새로고침 모두 문서가 HTTP 200이었고, ‘늑대인간 감염시키기’ 제목과 소개 문장이 표시됐다. 두 번의 탐색 동안 콘솔 오류·페이지 예외·실패한 요청·외부 요청은 각각 0건이었다.
- 앱 소스와 Vite 설정에서 고정된 서비스 주소, 환경 변수 참조, 자격 증명 패턴을 검색했다. 빌드 프로세스에 점검용 API 주소와 DB 연결값을 주입해도 고유 표식은 `dist/`에서 0건이었다. 번들의 절대 URL은 React 오류 문서와 W3C 네임스페이스였고, 브라우저는 로컬 문서·JS·CSS만 요청했다.

#### PostgreSQL 통합 테스트와 브라우저 헬스

- Microsoft OpenJDK 21.0.10, 저장소 Gradle Wrapper 9.7.0, Docker Desktop Linux 엔진 27.5.1, PostgreSQL 17.12에서 검증했다. 기존에 기록된 OneDrive 삭제 문제를 피하기 위해 `$werewolfOutput`을 이번 실행 전용 `%TEMP%` 하위 경로로 정했다. `backend/`에서 `.\gradlew.bat "-PwerewolfBuildDir=$werewolfOutput" --no-build-cache build --rerun-tasks`를 실행해 빌드에 성공했다.
- 새 Testcontainers DB를 사용한 `PostgresStartupTest`는 XML 보고서 기준 1건 통과, 실패·오류·건너뜀 0건이었다. 빈 스키마에서 Flyway V1 성공을 조회하고, JDBC에 저장한 세션을 ID로 다시 읽어 같은 속성값을 확인했다. 실제 앱에 보낸 HTTP 요청은 200과 `UP`을 반환했고 본문에 `components`가 없었다.
- 브라우저 확인용으로 `docker run --rm --detach --publish 127.0.0.1::5432 --env POSTGRES_DB --env POSTGRES_USER --env POSTGRES_PASSWORD postgres:17-alpine`을 별도로 실행했다. `psql`로 시작 전 `public` 테이블 0개를 확인했다. 빌드한 JAR을 `java -jar`로 실행할 때 `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, `SPRING_DATASOURCE_PASSWORD`를 프로세스 환경으로 전달했고, 같은 DB에서 V1 성공 기록을 조회했다.
- Chrome으로 `/actuator/health`를 직접 열어 **HTTP 200**과 본문 `{"groups":["liveness","readiness"],"status":"UP"}`을 확인했다. 첫 브라우저 검사는 `status`만 있어야 한다고 가정해 실패했다. 응답 필드를 다시 확인한 결과 추가 필드는 두 헬스 그룹의 이름뿐이었고 DB 주소·계정·연결 세부 정보는 없었다. 같은 탭에서 Chrome이 별도로 요청한 `/favicon.ico`는 404였다. 검증 후 브라우저, Vite 서버, JAR과 일회용 컨테이너를 종료했다.

검증 범위는 Windows 로컬의 독립 React 화면과 백엔드 헬스까지다. 두 서비스 간 인증 API 연동과 운영 출처·Azure 배포는 후속 범위다. 현재 프로젝트 폴더에는 `.git`이 없어 이번 파일 변경은 작업 시작 시점의 내용과 비교했다.

### 2026-12-11 · 새 JVM에서 Spring Session JDBC 세션 복구

기존 `PostgresStartupTest`는 한 JVM에서 세션 저장과 재조회를 검증한다. 새 `SessionRestartTest`는 자체 PostgreSQL 17 컨테이너 하나를 유지하면서 두 JVM에서 차례로 실제 앱을 기동한다. 부모 테스트가 A에서 발급한 세션 ID와 실행별 임의 속성값을 메모리에 보관하고, B에는 조회할 ID만 전달한다. ID 전달에는 프로세스 간 파이프를 사용한다.

| 실행 시점 | 전체 빌드에서 관찰한 결과 |
| --- | --- |
| 앱 A 기동과 종료 | PID `24212`에서 Flyway가 빈 `public` 스키마에 V1을 적용했다. `JdbcIndexedSessionRepository`로 세션을 생성해 속성을 저장했고, 부모가 발급 ID를 받은 뒤 JVM의 종료 코드 0을 확인했다. |
| A 종료 후, B 기동 전 | 부모가 같은 컨테이너의 `public.spring_session`을 발급 ID로 직접 조회해 행이 남아 있음을 확인했다. 두 기동 사이에 DB를 초기화하는 단계는 없다. |
| 앱 B 기동과 종료 | 새 JVM의 PID는 `28108`이었다. 두 앱의 DataSource와 Flyway에 같은 컨테이너의 접속값과 `public` 스키마를 지정했고, 두 Flyway 로그의 JDBC 주소도 일치했다. B에서는 기존 V1이 최신 상태였다. B가 `findById`로 읽은 ID와 속성값이 각각 A의 발급 ID 및 부모의 기대값과 일치했고, B도 종료 코드 0으로 끝났다. |

Windows에서 Microsoft OpenJDK 21.0.10, Spring Boot 4.2.0, 저장소 Gradle Wrapper 9.7.0, Docker Desktop Linux 엔진 27.5.1, PostgreSQL 17.12로 검증했다. `JAVA_HOME`을 JDK 21로 설정한 PowerShell의 `backend/`에서 아래 명령을 실행했다. `$werewolfOutput`은 OneDrive 밖의 이번 실행 전용 빌드 경로다. Gradle은 단발성 데몬으로, Kotlin 컴파일러는 해당 프로세스 안에서 실행했다.

```powershell
$werewolfOutput = Join-Path $env:TEMP 'werewolf-session-mxiozu9c\backend-build'
.\gradlew.bat "-PwerewolfBuildDir=$werewolfOutput" "-Pkotlin.compiler.execution.strategy=in-process" --no-daemon --no-build-cache test --tests werewolf.SessionRestartTest --rerun-tasks
.\gradlew.bat "-PwerewolfBuildDir=$werewolfOutput" "-Pkotlin.compiler.execution.strategy=in-process" --no-daemon --no-build-cache build --rerun-tasks
```

새 테스트 단독 실행은 1건 통과했다. 최종 전체 빌드는 `BUILD SUCCESSFUL`이었고, JUnit XML 기준 기존 Flyway V1·JDBC 세션 왕복·HTTP 헬스 검사와 새 JVM 복구 검사가 각각 1건씩 **총 2건 통과, 실패 0건, 오류 0건, 건너뜀 0건**이었다. 종료 후 두 실행에서 시작한 앱 JVM, 일회용 PostgreSQL 및 Testcontainers 보조 컨테이너가 남아 있지 않음을 확인했다.

자식 JVM용 클래스패스는 Gradle 테스트 태스크가 Java 인자 파일로 전달한다. 실행 보조 코드는 `src/test`에 두었고, 운영용 실행 JAR에서 테스트 클래스가 0개임을 확인했다. 검증한 범위는 PostgreSQL을 유지한 정상 재기동에서의 저장소 복구다. 브라우저 쿠키를 통한 로그인 유지와 세션 만료 동작은 후속 범위다.

### 2026-12-11 · 동시에 실행한 두 JVM의 HTTP 세션 쿠키 공유

`HttpSessionSharingTest` 한 건에서 PostgreSQL 17 컨테이너 하나와 실제 Spring Boot 앱 두 개를 실행했다. 두 앱의 DataSource와 Flyway는 같은 컨테이너의 `public` 스키마를 사용했다. 두 Flyway 로그의 JDBC 주소가 일치했고, A가 빈 스키마에 V1을 적용한 뒤 B가 기존 V1을 확인했다.

전체 빌드에서 A는 PID `23380`의 `127.0.0.1:59689`, B는 PID `28380`의 `127.0.0.1:59703`에서 요청을 받았다. 두 Tomcat 로그에서 나중에 기동한 B의 준비 완료는 18:14:35.278, 먼저 종료한 B의 종료 시작은 18:14:37.671이었다(KST). 이 2.393초 동안 두 서버가 모두 기동된 상태였고, 테스트도 첫 요청 전과 마지막 응답 후에 두 프로세스의 생존을 확인했다.

| 순서 | 실제 HTTP 관찰 |
| --- | --- |
| A 저장 → B 최초 조회 | A의 POST가 실행별 고유 표식을 `HttpSession`에 저장하고 HTTP 204와 `Set-Cookie`를 반환했다. JDK `HttpClient`의 `CookieManager`가 발급 쿠키를 보관하고 B에 자동 전송했다. B는 GET에서 HTTP 200과 최초 표식을 반환했다. |
| B 갱신 → A 재조회 | 같은 클라이언트로 B의 기존 세션을 PUT으로 갱신했다. HTTP 204 응답이 끝난 뒤 A에 GET을 보냈고, 동일한 발급 쿠키로 HTTP 200과 갱신된 표식을 읽었다. |
| 쿠키 없는 클라이언트 → A 조회 | 빈 쿠키 저장소를 가진 별도 클라이언트는 같은 GET에서 HTTP 204와 빈 본문(0자)을 받았다. |

조회 요청에는 쿼리 매개변수와 본문이 없다. 테스트 컨트롤러의 GET과 PUT은 `getSession(false)`로 기존 세션을 찾아 각각 조회와 갱신을 수행한다. 쿠키 비교는 메모리에서 수행하고, 보고서에는 원문 없이 상태 코드와 표식 일치 여부를 기록했다.

Windows, Microsoft OpenJDK 21.0.10, Spring Boot 4.2.0, Gradle Wrapper 9.7.0, Docker Desktop Linux 엔진 27.5.1, PostgreSQL 17.12에서 검증했다. `JAVA_HOME`을 JDK 21로 설정한 PowerShell의 `backend/`에서 OneDrive 밖의 빌드 경로를 사용해 다음 명령을 실행했다.

```powershell
$werewolfOutput = Join-Path $env:TEMP 'werewolf-http-mxirj7rz\backend-build'
.\gradlew.bat "-PwerewolfBuildDir=$werewolfOutput" "-Pkotlin.compiler.execution.strategy=in-process" --no-daemon --no-build-cache test --tests werewolf.HttpSessionSharingTest --rerun-tasks
.\gradlew.bat "-PwerewolfBuildDir=$werewolfOutput" "-Pkotlin.compiler.execution.strategy=in-process" --no-daemon --no-build-cache build --rerun-tasks
```

단독 실행은 1건 통과했다. 전체 빌드는 `BUILD SUCCESSFUL`이었고, JUnit XML 기준 기존 PostgreSQL 기동·JDBC 세션 왕복·헬스 검사, 새 JVM 재기동 복구, HTTP 쿠키 공유가 각각 1건씩 **총 3건 통과, 실패 0건, 오류 0건, 건너뜀 0건**이었다. 두 실행이 끝난 뒤 대상 JVM, HTTP 리스닝 포트 및 테스트 컨테이너가 모두 정리됐음을 확인했다.

표식 경로 `/_test/session-marker`는 `src/test`에서 테스트 앱이 컨트롤러를 명시적으로 등록할 때만 열린다. 컴파일된 테스트 컨트롤러에서 이 경로 문자열을 확인한 뒤, `jar tf`와 Python `zipfile`로 운영용 실행 JAR 및 내부 JAR(총 63개)을 검사했다. 테스트 클래스와 경로 문자열은 각각 0건이었다.

이번 결과는 두 로컬 서버에서 순서대로 보낸 HTTP 요청의 세션 공유와 쿠키 없는 클라이언트의 격리를 확인한 것이다. 실제 사용자 로그인, 세션 만료, 동시 쓰기 경합 및 Azure 다중 Replica에서의 동작은 후속 검증 범위다.

### 2026-12-13 · 2-1A 승인 기준 정리와 PostgreSQL DIRECT 게스트

초대 선택·여러 시조·게스트 승계 등 최신 정책을 [프로젝트 지침](AGENTS.md)과 [서비스 설계](docs/service-design.md)에 반영했다. 이번 구현은 서버가 비회원의 DIRECT 접속으로 확인한 경우까지다. 회원 인증 세션과 분리된 게스트가 여러 요청 사이에서 유지되고, 중복 접속이나 지연된 만료 처리가 새 상태를 덮어쓰지 않게 했다.

- 기존 V1과 Spring Session 테이블은 유지했다. V2는 `guest_browser`(256비트 난수 식별자의 SHA-256 해시), `guest_account`(별도 UUID, DIRECT 경로, 이용·만료·종료 시각), `guest_visit`(브라우저별 적용한 요청 ID와 순서)를 추가한다. 인간성 0과 빈 일기는 활동 이력이 없는 초기 상태다. 점수·일기 저장은 2-2에서 구현한다.
- READ COMMITTED에서 해시 고유 키와 `INSERT … ON CONFLICT DO NOTHING`으로 최초 등록을 조율한다. 다음 SQL에서 브라우저 행 → 미종료 게스트 행 순으로 잠근 뒤 PostgreSQL `clock_timestamp()`로 만료를 판정한다. 브라우저별 미종료 계정을 하나로 제한하는 부분 고유 인덱스가 두 번째 계정 삽입을 차단한다. 요청 ID와 순서도 각각 브라우저별로 고유하다.

#### 실행 환경과 명령

Windows, PowerShell 7.6.9, Microsoft OpenJDK 21.0.10, Gradle Wrapper 9.7.0, Kotlin 2.4.21, Spring Boot 4.2.0, Docker Desktop Linux 엔진 27.5.1, Testcontainers 2.0.5, `postgres:17-alpine`(PostgreSQL 17.12)을 사용했다. 기본 Java 24 대신 해당 셸에서만 JDK 21을 지정하고 산출물은 OneDrive 밖에 뒀다. `dependencyInsight`로 기존 Spring Boot 스타터가 Spring JDBC 7.1.0을 제공하는 것을 확인해 빌드 설정과 의존성을 유지했다.

`backend/`에서 실행했다. [로컬 개발의 재현 절차](#2-1a-게스트-테스트-재현)에도 동일한 JDK와 경로 설정이 있다.

```powershell
$env:JAVA_HOME = Join-Path $HOME '.jdks/ms-21.0.10'
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
$werewolfOutput = Join-Path $env:TEMP 'werewolf-direct-mxlr9mlv\backend-build'
.\gradlew.bat "-PwerewolfBuildDir=$werewolfOutput" "-Pkotlin.compiler.execution.strategy=in-process" --no-daemon --no-build-cache dependencyInsight --configuration compileClasspath --dependency org.springframework:spring-jdbc
.\gradlew.bat "-PwerewolfBuildDir=$werewolfOutput" "-Pkotlin.compiler.execution.strategy=in-process" --no-daemon --no-build-cache test --tests 'werewolf.guest.*' --rerun-tasks
.\gradlew.bat "-PwerewolfBuildDir=$werewolfOutput" "-Pkotlin.compiler.execution.strategy=in-process" --no-daemon --no-build-cache test --tests 'werewolf.guest.*'
.\gradlew.bat "-PwerewolfBuildDir=$werewolfOutput" "-Pkotlin.compiler.execution.strategy=in-process" --no-daemon --no-build-cache build --rerun-tasks
```

첫 패키지 실행은 테스트에서 JDBC 조회 결과의 `String?`을 바로 사용해 컴파일 단계에서 중단됐다. 값이 있어야 하는 자리에 `checkNotNull`을 적용했다. 다음 실행은 단위 4건이 통과했으나 Ryuk의 호스트 포트가 5초 안에 확인되지 않아 컨테이너 초기화 3건이 실패했다. `docker version`으로 엔진 연결을 확인하고 별도의 일회용 PostgreSQL로 포트 할당을 점검한 뒤 정리했다. Docker 설정을 바꾸지 않고 패키지 테스트를 다시 실행해 19건이 통과했고, 서로 다른 최초 접속 두 건의 경합을 추가해 같은 명령으로 재검증했다.

#### 관찰 결과

- 빈 DB에는 V1 → V2가 적용됐다. 별도 DB에서 V1에 실제 JDBC 세션과 속성을 저장한 뒤 V2만 적용해 같은 세션 ID와 속성을 다시 읽었다.
- 서로 다른 브라우저의 계정은 분리됐다. 정상 재방문과 직접 새로고침은 동일 계정의 이용 시각부터 168시간을 다시 부여했다. 자동 조회, 재시도, 이미 적용한 ID를 더 높은 순서로 보낸 요청, 낮거나 같은 순서, 과거 계정 지정 요청은 갱신하지 않았다. 게스트 세 테이블과 해당 처리 중 수집한 애플리케이션 로그에서 브라우저 식별자 원문이 발견되지 않았다.
- 실제 DB 시각으로 생성 시각을 확인하고, 경계 테스트에서는 시계를 고정했다. 만료 1µs 전까지 유효했고 정확히 만료된 시각과 1µs 뒤에는 조회할 수 없었다. 만료 후 정상 재접속 시 기존 행을 종료하고 다른 UUID를 발급했다.
- 경합 6건은 독립된 두 JDBC 트랜잭션에서 서로 다른 PostgreSQL 연결 PID를 확인했다. 선행 커밋을 보류하고 세 번째 연결에서 [`pg_blocking_pids`](https://www.postgresql.org/docs/17/functions-info.html)로 후행 연결이 선행 연결을 기다리는 것을 확인한 뒤 커밋했다. 최초 동시 재시도는 접속 한 건, 서로 다른 최초 요청은 접속 두 건을 기록했고 양쪽 모두 게스트는 한 명이었다. 만료 후 두 재접속, 갱신 우선, 잠금 대기 중 만료, 만료 처리 우선에서도 미종료 계정은 한 명이었다.
- 테스트 DB의 트리거로 기존 게스트 종료 후 새 행 삽입 직전에 오류를 발생시켰다. 종료와 접속 기록이 함께 롤백됐고 기존 행은 기한이 지나 이용할 수 없었다. 트리거를 제거한 뒤 같은 요청 ID와 순서로 재시도해 새 게스트 한 명을 생성했다.
- 기존 3건도 V2 적용 환경에서 통과했다. JDBC 세션 저장·재조회와 헬스 HTTP 200·`UP`·`components` 미노출을 확인했다. 저장 JVM 종료 후 새 JVM에서 같은 세션 ID와 속성을 복구했고 두 프로세스 모두 종료 코드 0이었다. 별도의 두 JVM을 동시에 실행한 HTTP 쿠키 검사에서는 A → B 최초 표식과 B → A 갱신 표식이 각각 HTTP 200으로 일치했다. 쿠키 없는 클라이언트는 HTTP 204와 빈 본문을 받았다.

#### 최종 실행 결과

JUnit XML 기준이다. 게스트 패키지 실행과 전체 실행의 중복 건수는 합산하지 않는다.

| 실행 | 신규 단위 | 신규 통합 | 기존 회귀 | 통과 | 실패 | 오류 | 건너뜀 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 게스트 패키지 | 4 | 16 | 0 | 20 | 0 | 0 | 0 |
| 백엔드 전체 | 4 | 16 | 3 | **23** | 0 | 0 | 0 |

신규 통합은 생명주기 14건과 마이그레이션 2건이다. 전체 빌드는 `BUILD SUCCESSFUL`(9분 10초)이었고 실행 대상 Gradle 작업 7개를 모두 다시 수행했다. 실행 JAR의 V1·V2 해시가 각각 소스와 일치했고 앱 클래스 경로에 테스트 클래스는 없었다. 종료 후 전체 테스트 보고서의 JVM 5개와 이번 빌드 경로를 쓰는 Java 프로세스, 일회용 컨테이너가 남지 않았음을 확인했다.

#### 2-1B 선행 조건과 미검증 범위

게스트 경합은 한 테스트 JVM이 **이미 같은 브라우저 식별자를 가진** 두 요청을 독립된 DB 연결에서 실행한 결과다. 기존 두 JVM HTTP 검사는 Spring Session 공유를 검증한다. 게스트의 다중 JVM 호출, 쿠키 없는 두 탭의 동시 최초 방문, 실제 브라우저 재시작, 회원 인증과 Azure 환경은 검증하지 않았다.

2-1B에서 서버 발급 식별자의 귀속 확인과 최초 쿠키 발급, 전용 POST의 보호 방식, 표시된 최상위 페이지 판정, 접속 순서 발급·복원과 재시도 계약을 구체화해야 한다. Web Locks와 BroadcastChannel, 서버 재조회로 최초 탭 경합과 늦은 응답을 다루고, 로컬 HTTPS에서 운영 쿠키 속성과 재시작·삭제 동작을 Playwright로 확인한다. 접속 기록은 적용한 요청당 한 행을 유지한다. 이후 저장량을 측정하고 중복 판정을 유지할 수 있는 정리 기준을 정한다.
