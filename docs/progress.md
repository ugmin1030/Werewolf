# 진행 기록

## 재개 방법

1. [개발 지침](../AGENTS.md), [서비스 정책](service-design.md), 아래의 마지막 검증과 다음 작업을 확인한다.
2. `git status -sb`, `git log -6 --oneline`, `git diff`, `git diff --cached`, `git ls-remote origin refs/heads/main`을 대조한다. 작업 중인 파일과 Git에서 제외한 로컬 원본을 보존한다.
3. [재현 명령](../README.md#로컬-개발)과 JUnit XML, Vitest 결과, 해당 커밋의 Actions 실행을 확인한다. 검증 기록이 없는 항목은 미확인으로 둔다.

## G-1 · 안전한 기준선

이전 해시 49개 중 기존 소스·자료 47개 및 변경 전 문서 사본 2개가 일치했다. 사본은 작업 파일을 덮지 않고 인덱스에서 복원했다. 과거 기획 원본과 미확인 글꼴은 로컬에만 남겼다. 과거 커밋을 소급 작성하지 않았다.

- `298447e` 개발 기반·세션 검증, 공개 제외 규칙, 실행 가능한 LF Wrapper
- `9bc8128` V2 및 DIRECT 구현과 테스트
- `e0885d6` 2-1A 설계와 개발 기록. Windows 계정 경로는 홈 기준으로 바꿨다.

## G-2 · 로컬 검증 완료

로컬 전용 기준과 공개 경계를 동기화했다. 2026-12-13에 `e0885d6`을 별도 디렉터리에 `git clone --no-local --single-branch --branch main`으로 복제했다. 기존 프로젝트의 미추적 파일을 복사하지 않았다.

- Windows 11 Home, Microsoft JDK 21.0.10, Docker Linux 27.5.1, PostgreSQL 17, Node 24.15.0·npm 11.12.1. 2코어 PC에서 빌드용 프로세스에만 `JAVA_TOOL_OPTIONS=-XX:ActiveProcessorCount=2 -XX:TieredStopAtLevel=1`을 지정했다.
- `backend/`에서 `./gradlew.bat "-PwerewolfBuildDir=$werewolfOutput" "-Pkotlin.compiler.execution.strategy=in-process" --no-daemon --no-build-cache --max-workers=2 build --rerun-tasks` 성공(4분 44초). JUnit XML 기준 단위 4, 게스트 통합 16, 세션 회귀 3건 통과. 실패·오류·건너뜀 0건.
- `frontend/`에서 `npm.cmd ci --no-audit --no-fund`, `npm.cmd test` 1건 통과, `npm.cmd run build` 성공. 잠금 파일과 실행용 Wrapper가 추적되며 Linux 스크립트는 LF·100755다.
- 공개용 작성자는 GitHub에서 확인한 ID·로그인 기반 noreply로 이 저장소에서만 지정했다. staged diff, 공백, 비공개 경로·식별자 패턴, Gitleaks 8.30.1의 마스킹 검사를 사용했다. 다음 작업은 최초 원격 해시 확인과 자동 검증 구성이다.

## 이후 단계

2-1B 경로 → 2-1C HTTP와 브라우저 → 2-2 사회생활 → 2-3 인증·승계 → 2-4 감염 랭킹 → 2-5 게시판·일기 → 2-6 UI → 2-7 정리 → 로컬 다중 앱·장애·관측·부하·복원·최종 재현 순으로 진행한다. 각 단계의 구현과 검증은 아래의 별도 기록을 기준으로 판단한다.

## CI 기반

최초 공개 `f97f7ce`의 로컬·원격 main 해시 일치를 확인했다. 무료 표준 Ubuntu runner의 읽기 전용 작업이 `pwsh -File scripts/verify.ps1`로 npm 잠금 설치·테스트·빌드와 백엔드 실제 PostgreSQL 전체 회귀를 실행한다. 외부 작업은 검토한 공식 릴리스 커밋에 고정했고 checkout의 인증 정보 유지를 껐다. 스크립트 구문을 검증했다. 실행 결과는 아래에 기록한다.

## 2-1B · 초대 경로와 접속 경합 검증 완료

[CI 기준선 실행](https://github.com/ugmin1030/Werewolf/actions/runs/49120619744)은 전체 성공했다. V3는 회원에 개인 코드 한 개를 고유하게 두고 게스트가 초대 회원을 참조하게 했다. GuestService는 현재 경로를 유지하는 새로고침과 새 외부 접속을 구별한다. 자동 조회는 DB 시각 조건을 한 문장에 포함한다.

초기 V3 닉네임 정규식의 따옴표 손상과 중복 SQL을 수정했다. JDK 21에서 G-2 설정으로 `test --tests 'werewolf.guest.*'` 24건, `build --rerun-tasks` 6분 18초 전체 27건 통과, 실패·오류·건너뜀 0건이다. V1 세션과 V2 게스트 보존, 경로 변경과 재시도, 역순 경합, 조회 실패 및 교체 롤백을 확인했다.

다음 작업은 2-1C HTTPS와 브라우저 계약, 사회생활·인증·승계 및 정리 통합 검증이다. 쿠키 없는 실제 탭을 이 결과에 포함하지 않았다.

## 실행 자산 · 원본 보존 및 표시 확인

2-1B [CI 실행](https://github.com/ugmin1030/Werewolf/actions/runs/49121836909)이 통과했다. 이후 실제 UI와 별도 컨테이너까지 확인한 [실행 자산](assets.md)을 독립 단위로 반영한다. 직접 제작한 4종과 글꼴·OFL 전문만 공개한다. 준비 중인 서버, React 및 장애 실험은 검증 후 다음 단위에서 반영한다.

## 2026-12-13~14 · 2-1C~2-5, 2-7 구현과 부분 검증

자산 [9448994 CI](https://github.com/ugmin1030/Werewolf/actions/runs/49124347223)가 통과했다. V4~V6의 방문 순서, 활동 소유권, 가입과 인증은 같은 잠금·커밋 경계를 공유한다. HTTP 접속과 클릭, 회원 승계 및 정리 구현의 의존을 [실행 구조](architecture.md)에 정리했다. 사용자용 계보·카르텔·로그아웃은 제공하지 않는다.

- G-2 환경과 빌드 설정에 `"-PfrontendDist=$root/frontend/dist"`를 추가했다. `bootJar test --tests werewolf.PolicyTest --tests werewolf.CommunityTest`의 초기 컴파일에서 Kotlin nullable 결과와 JUnit 중복 import를 고쳐 10건을 통과했다. 첫 전체 회귀는 37건 중 36건 통과, 1건 실패, 건너뜀 0건이다. 동시 부하에서 Hikari 6개가 모두 사용 중이고 5개가 대기해 2595ms에 테스트 연결 획득이 실패했다.
- 100건을 가상 스레드로 동시에 출발시켰다. 실제 앱의 풀 제한은 그대로 두고 점수 정합성 테스트에만 60초를 허용했다. 갱신·승계 중 정리 건너뛰기를 추가하고 위 두 클래스 11건을 4분 26초에 모두 통과했다. SQL 실행 계획 표본은 여러 시조, 자녀 2명, 12단계 아래의 가지에서 Recursive Union 92행과 실행 1.368ms였다. 대규모 성능 근거로 사용하지 않는다.
- 일회용 두 앱에서 `node tests/local/regression.mjs`를 실행했다. 세션 속성 INSERT를 거부했는데도 첫 가입이 200으로 응답했다. 저장 직후 실제 JDBC에서 같은 보안 컨텍스트의 권한을 다시 확인하게 바꿨다. 재실행에서 가입·로그인 모두 503 RETRY, 확정된 가입의 복구와 기존 로그인 시 게스트 롤백을 확인했다. 두 JVM으로 나뉜 동일 클릭과 가입 동시 처리, 계정 분리, 로그인 전후 세션 교체, 30분·8시간 경계, 중복·자동 조회 불연장과 공통 인증 한도도 확인했다.

다음 검증은 전체 빌드 재실행 및 React·운영 흐름이다. 운영 단계의 명령과 스크립트는 해당 검증 단위에서 반영한다.

## 2026-12-14 · 백엔드 전체 회귀 통과

같은 G-2 옵션과 frontendDist를 지정한 `build --rerun-tasks`가 12분 47초에 성공했다. XML 기준 기존 세션 3, 게스트 24, PolicyTest 3, CommunityTest 8로 38건 통과, 실패·오류·건너뜀 모두 0건이다. 100건 동시 요청의 확정 보상 합계와 마지막 버전, 100개 일기, 가입·클릭 롤백과 정리 재시도를 포함한다. 앱별 Actuator 세 그룹은 UP이고 OpenAPI 3.1의 실제 8개 경로와 400·401·403·409·429·503 응답을 확인했다. 실행 JAR에 테스트 경로 클래스가 없는 것도 확인했다.

## 2026-12-14 · 2-6 React와 정적 자산 연결

백엔드 `d97be51`의 첫 CI는 Gradle 플러그인 해석 중 Maven Central 429로 중단됐다. 소스 변경 없이 [동일 실행 재시도](https://github.com/ugmin1030/Werewolf/actions/runs/49126363068)가 성공했다.

- React의 로그인·가입·초대·게시판·일기장과 실제 API를 연결했다. 초기화와 쓰기를 Web Locks로 직렬화하고 다른 탭 알림은 서버 재조회의 신호로 쓴다. 중복 응답은 계정과 점수 버전을 대조한다. 무작위 표식으로 초대 가입 결과를 DB에서도 확인했다.
- `npm.cmd test` 3건 통과, `npm.cmd run build` 성공. `bootJar`와 `scripts/check-artifacts.ps1`에서 최신 번들 및 자산 검사를 통과했다. CI도 같은 검사를 실행하도록 변경했다.
- Chrome 158.0.8127.108, Edge 159.0.4402.55, Firefox 162.0은 실제 HTTPS에서 가입·승계·새 프로필 초대 가입·기존 로그인과 회원 일기·순위를 확인했다. Chromium은 복사 성공과 거부 문구도 검증했다. 초기 WebKit은 부하 중 타임아웃과 화면 캡처 단계의 CSP 오류를 관찰했다. 별도 실행 결과는 후속 기록에서 다룬다.
- Chrome에서 최초 두 탭과 동기화, 쿠키 삭제·변조, 동일 프로필 재실행, 초대 전환, 새로고침과 뒤로 가기, 클릭·가입 성공 응답 유실과 같은 ID의 재시도, 30분 만료 후 회원 페이지 이탈을 확인했다. 375px에서 게시판 아래 선 밖으로 나가던 목록을 줄였다. 마지막 행과 머리글의 스크롤, 세 종류의 일기와 긴 닉네임을 다시 확인했다. 일기는 한 줄로 유지하고 길면 가로로 스크롤한다.
- 실제 BFCache 적중은 관찰하지 못했다. 브라우저가 no-store 및 HttpOnly 쿠키 변경 등을 제외 사유로 보고했다. 헤드리스에서 background로 만든 탭도 처음에 visible이었다. 두 경로는 실제 수명주기 관찰을 완료한 것으로 집계하지 않는다.

다음 작업은 로컬 HTTPS 운영 설정과 검증 자동화, 복원·장애·부하 비교 및 최종 재현이다.

## 2026-12-14 · 웹 적용 및 운영 검증 중

`fd1b536`으로 React와 패키지 검사를 반영했다. 게시판 수정 후 375×780에서 처음·끝 행의 위치, 스크롤과 일기 9건의 DB 최신순을 확인했다. WebKit 27.2는 이전과 같은 6회 캡처에서 6개 stylesheet CSP 차단이 있었고, `node frontend/tests/smoke.mjs webkit`에서 캡처만 제거한 대조 실행은 가입·초대·기존 로그인까지 콘솔 오류 없이 통과했다. 서비스 CSP는 유지했다. 보안 예외는 브라우저 테스트 컨텍스트의 로컬 CA로 한정하며, Node HTTPS에서는 CA로 인증서를 검증했다.

기본 readiness에서 앱 중단·무응답·풀 고갈·공유 DB 장애를 실험했다. 앱 두 대 모두 자동 재시작 없이 복구했고 기존 인증과 게스트 첫 보상이 유지됐다. 첫 k6 예비 실행의 HTTP 처리 후 다중 열 대조 SQL이 잘못된 점을 고쳐 개별 집계로 재검증했다. 2명 집중 클릭 예비 측정은 39요청, 업무 오류 0, 불일치 0건이다. 비교 실험과 격리 복원은 측정 기록에 이어서 남긴다.

## 2026-12-14 · 2-7과 로컬 운영 실험

[React CI](https://github.com/ugmin1030/Werewolf/actions/runs/49127285127)가 통과했다. `f054c74`에 로컬 실행 구성과 백업 도구를 분리했다. DB 초기화 스크립트에서 민감정보 검사에 걸린 두 행은 psql이 배포 시 환경에서 읽는 변수 참조였다. 두 참조의 정확한 구문만 구분하고 나머지 정적 검사, staged diff 및 전체 이력과 Gitleaks 검사를 통과했다.

- [측정 기록](measurements.md)에 `node tests/local/restore.mjs`, `./scripts/experiment.ps1`의 normal·db·cleanup·single·load·pair·fault·monitor 결과, 시간과 부하 원자료 집계, 메모리 한계, 해시 비용을 남겼다. [실행 절차](testing.md)를 따른다.
- 250개 정리 중 담당 JVM 종료 후 약 29초에 적체가 해소됐다. 백업은 별도 프로젝트에서 복원해 기존 권한 폐기, 재로그인, 승계와 클릭 중복 방지를 확인했다. 두 JVM의 Prometheus 지표와 내부 Grafana 조회를 통과했다. 첫 Grafana 기동 지연과 플러그인 공개 키 다운로드 오류는 실제 준비 상태 확인과 오프라인 설정으로 처리했다.
- 예열을 포함한 무장애 k6 3,920건은 전부 성공했다. 장애 중에는 3,181건 중 68건이 실패하고 두 앱이 복귀했다. 모든 측정 직후 데이터 불일치는 0건이다. 앱 2개의 혼합 요청 처리량 우위는 확인되지 않았다. 가용 메모리를 고려해 3개 비교는 생략했다.
- `node frontend/tests/visibility.mjs`에서 Chrome의 실제 hidden 탭은 API와 게스트 생성 없이 첫 표시를 기다렸다. 표시 후 한 건이 생성됐다. Chrome·Firefox·WebKit 뒤로 가기의 실제 BFCache 적중은 확인하지 못했다. OS 신뢰·보안 헤더 변경과 외부 공개는 하지 않았다.

이 단계의 측정은 완료했다. 다음 확인은 새 공개 복제본에서 전체 회귀와 기본 구성 실행 및 최종 CI다.

## 2026-12-14 · 공개 저장소 재현과 최종 검증

검증한 실행 소스는 [e1fa5ad](https://github.com/ugmin1030/Werewolf/commit/e1fa5ad54081e217c9a578fb0713f97d906cf15a)다. [Ubuntu 24.04 Actions](https://github.com/ugmin1030/Werewolf/actions/runs/49130089277)는 성공했다. 이 기록을 포함하는 후속 문서 커밋의 CI는 [Verify 실행 목록](https://github.com/ugmin1030/Werewolf/actions/workflows/verify.yml)에서 해당 커밋의 결과로 확인할 수 있다.

- Windows 11 Home에서 `git clone --single-branch --branch main https://github.com/ugmin1030/Werewolf.git`으로 별도 임시 폴더에 복제했다. 공개 main과 HEAD 일치, 작업 트리 청결, design과 .local 부재를 먼저 확인했다. 의존성 캐시와 기존 Docker 기본 이미지는 사용할 수 있는 환경이었다. 추적 96개 파일에서 비공개 디렉터리 포함과 문서의 끊긴 로컬 파일 참조는 모두 0건이다. 실행 자산 6개를 대조했다. 텍스트 고지는 줄바꿈을 정규화하고 PNG·WOFF2는 바이트 그대로 확인했다.
- PowerShell 7, Microsoft JDK 21.0.10, Node 24.15.0, npm 11.12.1, Docker 27.5.1에서 [회귀 명령](testing.md)의 JVM 설정과 `./scripts/verify.ps1`을 사용했다. npm ci로 90개 패키지 설치, Vitest 3건 통과, tsc와 Vite 프로덕션 빌드 성공. Gradle Wrapper 9.7.0의 `--no-daemon --no-build-cache --max-workers=2 build --rerun-tasks`는 3분 36초에 성공했다. 실행 JAR의 정적 자산과 테스트 클래스 제외 검사도 통과했다.
- JUnit XML 8개에 기존 기동·재기동·HTTP 세션 공유 각 1건, 게스트 단위 4건·통합 18건·마이그레이션 2건, 정책 3건, CommunityTest 8건이 있다. 전체 백엔드 38건 통과, 실패·오류·건너뜀 각각 0건이다. Springdoc 기본 문서 활성화 경고가 있었다. 내부에서만 문서를 조회할 수 있고 외부 게이트웨이에서 접근을 차단한다.
- 동일한 새 복제본에서 `./scripts/up.ps1 -Project $project -Detached`와 `node scripts/loopback.mjs $project 8443`을 실행했다. 이전 산출물 복사나 SkipBuild 없이 npm ci·프로덕션 빌드·bootJar를 다시 수행했다. 새 비밀값과 빈 볼륨으로 DB·app-a·Caddy가 기동했다. 내부망 true, 세 컨테이너의 호스트 포트 게시 없음, 리스너 127.0.0.1 한 개를 확인했다.
- 실행 컨테이너의 JAR과 검사한 JAR의 해시가 일치했다. 프로젝트 CA로 검증한 HTTPS 클라이언트에서 초기 게스트 점수 0, app-a 응답, 동일 출처의 OFL 원문 일치를 확인했다. `node frontend/tests/smoke.mjs chrome`으로 Chrome 158의 쿠키·폰트·클릭·가입·승계·순위·일기·별도 초대 가입과 기존 로그인을 재검증했다. 명령과 브라우저 검사는 종료 코드 0이었다.
- 실험용 중계와 두 Compose 프로젝트, 별도의 복원 프로젝트, 해당 볼륨과 임시 인증 자료·프로필·덤프를 정리했다. 최초 실험의 JAR 정리 시 앞선 UI 버전의 해시와 달라 삭제를 보류했고 마지막 화면 수정 후의 독립 빌드 출력과 일치를 확인한 뒤에만 제거했다. 8443 리스너는 0개이고 원본 자료는 보존했다.

### 현재 상태와 다음 검증

구현 중이거나 착수하지 않은 승인 기능은 없다. 실제 검증 범위와 제한은 [측정 기록](measurements.md)을 따른다. 실제 BFCache 적중은 확인하지 못했고 RAM 여유에 따른 선택 사항인 3개 앱 비교는 수행하지 않았다. 추가 검증 시 보안 헤더를 유지한 채 다른 브라우저 버전에서 [뒤로 가기 절차](measurements.md#뒤로-가기-추가-대조)를 반복하거나 메모리 여유가 있는 격리 환경에서 부하 실험을 교차 순서로 수행한다. 공유 DB와 게이트웨이는 여전히 단일 장애점이며 덤프 이후 변경은 복원할 수 없다. 실제 서비스의 외부 공개와 Azure 배포는 범위에서 제외한다.
