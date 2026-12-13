# 늑대인간 감염시키기

늑대인간을 누르면 이웃과의 사건 하나가 일기에 남고 인간성이 오른다. 가입하면 지금까지의 점수와 최근 일기를 이어 받는다. 내 닉네임을 누르면 재사용할 수 있는 초대 링크를 복사한다. 초대 없이 가입해도 된다.

[서비스 정책](docs/service-design.md) · [실행 구조와 API](docs/architecture.md) · [검증 절차](docs/testing.md) · [측정 결과](docs/measurements.md) · [운영과 복구](docs/operations.md) · [자산과 권리](docs/assets.md) · [진행 기록](docs/progress.md)

## 현재 구현 상태

로컬 HTTPS에서 실행하는 React·Kotlin 서비스다. PostgreSQL 17에 게스트 세대·접속 경로·로그인 세션·회원·최초 감염 관계·활동 내역을 저장한다. 같은 앱 이미지 한두 개와 Caddy를 사용한다. 공개 GitHub는 소스와 CI 전용이다. 실제 서비스는 이 PC에서만 접근하도록 구성했다.

게스트도 사회생활에 참여할 수 있다. 게시판과 일기장은 회원 전용이다. 기존 회원으로 로그인하면 게스트 점수를 합산하지 않는다. 게시판에는 인간성 순위만 공개한다. 직접 감염 수와 누적 후손 수의 랭킹은 내부에서 계산한다. 사용자용 계보 화면과 조회 API, 카르텔, 직접 로그아웃은 제공하지 않는다.

## 로컬 개발

### 가장 빠른 시작

Windows에서는 PowerShell 7, JDK 21, Node.js 24와 npm, Docker Desktop의 Linux 엔진 및 Compose v2를 사용한다. `JAVA_HOME`과 PATH에서 JDK 21을 선택하고 저장소 루트에서 실행한다. 검증한 호스트 도구는 Microsoft JDK 21.0.10, Gradle Wrapper 9.7.0, Node 24.15.0, npm 11.12.1, Docker 27.5.1, Compose 2.32.4다.

```powershell
./scripts/up.ps1
```

의존성 설치와 빌드 후 [로컬 공책 열기](https://127.0.0.1:8443/)로 접속한다. 로컬 CA라 브라우저에서 인증서 신뢰 경고가 나타날 수 있다. 시스템 전체에 CA를 설치하지 않는다. [인증서와 실행 확인](docs/operations.md#실행과-종료)에 루트 파일로 이 서버만 검증하는 명령이 있다. 두 앱을 함께 기동하려면 위 명령에 `-Pair`를 추가한다. 포트는 호스트의 127.0.0.1에만 연다. Docker 포트 게시와 방화벽 변경은 없다.

터미널에서 Ctrl+C로 중계를 종료한 뒤 아래 명령으로 컨테이너를 정리한다. DB 볼륨과 전용 실행 폴더의 `runtime.env`를 함께 보존한다. Windows 기본 위치는 `%LOCALAPPDATA%\Werewolf\werewolf`다. `WEREWOLF_HOME`을 따로 지정하면 모든 터미널에서 같은 기준 폴더를 사용한다. [기존 환경과 백업 보관](docs/operations.md#실행과-종료)을 먼저 확인한다.

```powershell
$runtime = node scripts/runtime.mjs werewolf
docker compose -p werewolf --env-file "$runtime/runtime.env" --profile pair --profile monitor down
```

### 빌드와 회귀

```powershell
./scripts/verify.ps1
```

잠금 파일로 설치한 뒤 Vitest, React 프로덕션 빌드, PostgreSQL 17 Testcontainers를 이용하는 전체 백엔드 빌드를 수행한다. OneDrive 밖의 임시 출력 경로를 사용한다. 실행 JAR에 React 진입점, PNG 네 개, WOFF2, 저작권과 OFL 전문이 포함됐는지, 세션 공유 테스트용 코드가 빠졌는지도 검사한다.

```powershell
# 필요한 경우 개별 실행
$root = (Get-Location).Path
Set-Location frontend
npm.cmd ci --no-fund --no-audit
npm.cmd test
npm.cmd run build
Set-Location ../backend
$werewolfOutput = Join-Path $env:TEMP 'werewolf-backend-check'
./gradlew.bat "-PwerewolfBuildDir=$werewolfOutput" "-PfrontendDist=$root/frontend/dist" "-Pkotlin.compiler.execution.strategy=in-process" --no-daemon --no-build-cache --max-workers=2 build --rerun-tasks
Set-Location ..
```

브라우저로 기능을 확인할 때에는 같은 출처의 Spring Boot API와 보안 쿠키가 필요하다. Vite 개발 서버만으로는 가입과 세션을 확인할 수 없다. DB 접속값과 Flyway 계정은 Compose의 환경 변수로 주입한다. 번들에서 요청하는 경로는 현재 출처를 사용한다.

## 단계별 개발 계획

G-1·G-2 기준선 → 게스트 경로 → HTTPS 접속 → 사회생활 → 가입·승계 → 초대·랭킹 → 게시판·일기장 → React → 정리 → 운용 실험 순서의 실제 결과는 [진행 기록](docs/progress.md)에 모았다. 아래 과거 개발 기록의 Azure 계획과 초기 정책은 당시의 판단이다. 현재 기준은 로컬 실행과 선택적 초대다.

## 개발 기록

### 2026-12-14 · 장애 복구와 재시도 최종 보완

`eb50f7c`에서 초대 판정 실패 직후 잘못된 승계, 가입과 인증 사이에 열린 게스트 잔존, 실제 이용 중인 브라우저의 조기 정리 가능성과 권한 만료 뒤 남는 일기를 재현했다. 미확정 클릭이 다음 계정의 첫 클릭을 막는 경우도 확인했다. 새 접속을 같은 ID와 순서로 마치고 더 최신 탭이 있으면 조회만 한다. 인증 복구는 새 게스트를 합산 없이 닫는다. 응답을 받은 순서와 실제 적용한 상태를 구분해 일시 장애 중에도 이미 확인된 만료를 반영한다.

- V1~V6을 유지하고 V7로 브라우저 보존 시각, 신규 가입 초대 입력 대조, 소유권별 요청 제어를 추가했다. 기존 V6 데이터의 승급을 검증했다. 기존 볼륨이 있다면 승급 전에 데이터를 [백업](docs/operations.md#백업과-복원)하고 실행 환경과 볼륨을 함께 보존한다.
- 최종 JDK 21 전체 빌드와 패키지 검사 성공. JUnit XML 8개에서 42건, Vitest 2파일에서 12건이 통과했다. 실패·오류·건너뜀 0건이다. Chrome·Edge·Firefox·Playwright WebKit에서 기존 흐름을 확인했다. Chrome과 Edge에는 401 뒤 503이 겹쳐도 보호 화면을 비우는 회귀를 추가했다. 실제 BFCache 적중과 Safari 실기기는 미확인이다.
- [재현 절차](docs/testing.md)와 [추가 실측](docs/measurements.md#2026-12-14--장애-경계-보완-후-추가-검증)에 실제 명령, 각 단계의 실패와 재검사 및 범위를 정리했다. 일반 회귀에는 위의 `./scripts/verify.ps1`을 사용한다. 고의로 장애를 내는 실험은 새 일회용 프로젝트에서만 수행한다.
- 통제된 논리 클릭은 앱 한 개·두 개 각각 34개 중 26개 확정, 명시적 미반영 8개, 중복·오귀속·미확정 0개였다. k6 기본 비교 3,646건과 추가 1,680건은 전부 성공했다. 250건 적체와 잠금 소유 JVM 중단 후 재처리를 확인했다. 별도 볼륨의 V7 백업 복원에서 회원 44명과 영수증 915건이 일치했고 과거 권한과 미가입 게스트 진행은 폐기됐다.

### 2026-12-14 · 공개 main에서 전체 재현

[e1fa5ad](https://github.com/ugmin1030/Werewolf/commit/e1fa5ad54081e217c9a578fb0713f97d906cf15a)를 GitHub에서 새로 복제해 `./scripts/verify.ps1`을 실행했다. 백엔드 38건과 Vitest 3건이 모두 통과했다. 첫 실행에 필요한 비밀값은 `./scripts/up.ps1 -Project $project -Detached`가 생성했다. 별도 중계로 127.0.0.1에서 CA 검증과 OFL 본문 대조, Chrome의 가입·초대·로그인 재검증을 통과했다. [검증 기록](docs/progress.md#2026-12-14--공개-저장소-재현과-최종-검증)과 [CI 실행](https://github.com/ugmin1030/Werewolf/actions/runs/49130089277)을 참고한다.

### 2026-12-13~14 · 게스트·회원 서비스와 로컬 운용

- 기존 작업을 보존하고 공개 가능 파일만 선별해 Git 기준선을 세웠다. 검증했던 커밋과 진행 순서는 [진행 기록](docs/progress.md)에 남겼다. Azure 사용 계획은 종료했고 초대 없이 가입할 수 있다.
- V3~V6에서 초대 경로와 방문 순서, 사회생활·일기, 가입 트랜잭션과 실제 인증을 연결했다. 최초 감염과 활동 승계는 한 번만 확정한다. 가입과 인증 발급을 분리해 후자에 실패해도 재인증으로 복구한다. 세션 저장 실패 실험에서 발견한 잘못된 200 응답은 저장소 재조회로 수정했다.
- 위 개별 명령으로 JDK 21에서 `--no-build-cache build --rerun-tasks` 38건, Vitest 3건을 통과했다. 실패·오류·건너뜀 0건이다. React, 실행 JAR, Compose 앱에서 손그림 네 개·학교안심 꼬꼬마 R·저작권과 OFL을 확인했다.
- 두 앱의 동일 요청 경합, Chrome·Edge·Firefox·WebKit의 실제 가입 및 로그인, 회원 인증·승계·초대와 점수·일기를 확인했다. 브라우저에서 관찰하지 못한 조건과 부하·장애·복원 수치는 [측정 기록](docs/measurements.md)에 구분했다. 나머지 항목은 당시 정책을 사용한 과거 개발 기록이다.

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
