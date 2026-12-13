# 검증 절차

실행 기록은 [진행 기록](progress.md)과 [측정 기록](measurements.md)에 있다. 사용자 데이터가 있는 프로젝트를 실험에 사용하지 않는다. 테스트용 접두사가 붙은 새 Compose 프로젝트, 합성 계정과 별도 브라우저 프로필만 사용한다. 같은 DB를 변경하는 실험은 순서대로 실행한다.

## 1. 소스와 회귀

```powershell
$env:JAVA_HOME = Join-Path $HOME '.jdks/ms-21.0.10'
$env:Path = "$env:JAVA_HOME/bin;$env:Path"
$env:JAVA_TOOL_OPTIONS = '-XX:ActiveProcessorCount=2 -XX:TieredStopAtLevel=1'
./scripts/verify.ps1
```

위 JDK 경로는 예시다. 새 작업 폴더와 깨끗한 checkout을 쓴다. verify는 npm 잠금 설치, Vitest와 프로덕션 빌드, JDK 21 Wrapper 전체 회귀와 실행 JAR 확인을 수행한다. 임시 출력 경로는 마지막에 출력된다. JUnit XML의 테스트·실패·오류·건너뜀 합계를 확인한다. App.test는 진입 화면, 게스트 로그인 이동, 점수 응답의 소유자와 버전 검사를 담당한다. 기존 Spring Session 테스트용 표식 경로는 src/test의 별도 애플리케이션에만 등록된다.

```powershell
Set-Location backend
$build = Join-Path $env:TEMP 'werewolf-backend-check'
./gradlew.bat "-PwerewolfBuildDir=$build" '-Pkotlin.compiler.execution.strategy=in-process' --no-daemon --no-build-cache --max-workers=2 test --tests werewolf.PolicyTest --tests werewolf.CommunityTest
Set-Location ..
```

CommunityTest의 가상 스레드 100개는 모두 준비한 뒤 같이 출발한다. 실제 DB 연결 동시성은 6개다. 이 테스트에만 풀 대기 60초를 허용하며 앱의 2.5초 한도와 구분한다. 점수·일기 중간 실패와 가입 충돌, 승계 전 경합, 101번째 일기와 첫 요청의 중복, 여러 시조와 재귀 집계, 250명 정리의 101번째 삭제 실패를 실제 PostgreSQL에서 검사한다.

## 2. HTTPS와 브라우저

일회용 프로젝트명은 사용한 적이 없는 이름으로 고른다. 아래 예시는 같은 터미널에서 설정하고 8443 포트가 비어 있어야 한다. 브라우저 프로필이 생성되는 디렉터리와 백업 경로는 Git에서 제외된다.

```powershell
$project = 'werewolf-test' + [guid]::NewGuid().ToString('N').Substring(0,8)
$env:WOLF_TEST_PROJECT=$project
$env:WOLF_TEST_PORT='8443'
./scripts/up.ps1 -Pair -Detached -Project $project
$bridge = Start-Process node -ArgumentList @('scripts/loopback.mjs',$project,'8443') -PassThru -WindowStyle Hidden
Set-Location frontend
npx.cmd playwright install firefox webkit
Set-Location ..
node tests/local/regression.mjs
node frontend/tests/smoke.mjs chrome
node frontend/tests/smoke.mjs msedge
node frontend/tests/smoke.mjs firefox
node frontend/tests/smoke.mjs webkit
node frontend/tests/state.mjs chrome
node frontend/tests/visibility.mjs
```

Chrome과 Edge는 설치된 정식 채널을 사용한다. Chromium의 복사 시험은 클립보드에 합성 링크를 쓸 수 있다. Playwright의 ignoreHTTPSErrors는 해당 컨텍스트에만 적용한다. 별도 Node HTTPS 클라이언트는 프로젝트의 root.crt만 지정해 서버를 검증한다. test 프로젝트에만 세션 속성 쓰기 거절 제약을 잠시 추가하고 제거한다. 다른 클라이언트가 없을 때 두 요청을 보내 서로 다른 인스턴스 헤더를 확인한다. 인증 제한은 DB 분 단위 카운터를 경계 직전으로 설정하므로 분 전환을 넘으면 동일 환경에서 다시 확인한다.

화면은 `.local/<프로젝트>/visual`에 저장한다. 네트워크 성공과 글리프 선택을 구분한다. Chromium의 CSS.getPlatformFontsForNode는 테스트에서 추가한 일반 문구 노드의 실제 선택 글꼴을 확인한다. BFCache는 pageshow.persisted가 true일 때만 적중으로 본다. 탭의 초기 상태가 실제 hidden일 때만 표시 전 보류를 확인한 것으로 본다. visibility.mjs는 Playwright의 포커스 에뮬레이션을 피하려고 설치된 Chrome을 새로운 프로필과 비공개 DevTools 파이프로 기동한다. Chrome 경로가 다르면 CHROME_PATH에 절대 경로를 지정한다. 프로젝트 CA로 검증한 서버의 공개 키만 신뢰 예외로 전달한다.

## 3. 장애와 복원

```powershell
node tests/local/restore.mjs
./scripts/experiment.ps1 -Project $project -Mode normal
./scripts/experiment.ps1 -Project $project -Mode db
./scripts/experiment.ps1 -Project $project -Mode cleanup
./scripts/experiment.ps1 -Project $project -Mode pair
```

복원 리허설은 테스트 DB를 덤프하고 별도 이름·새 볼륨 및 18443 루프백에서 검증한 뒤 그 복원 프로젝트만 정리한다. 업무 행 대조에는 정렬한 스냅숏의 체크섬을 사용해 계정 자료를 출력하지 않는다. 원본 스냅숏의 별도 쓰기와 동시에 실행하지 않는다.

normal은 앱 한 개의 중지·일시 정지·재편입, 테스트 DB의 활동 테이블 잠금으로 풀 대기 유도, 공유 DB 중지와 재기동을 실행한다. db는 두 앱의 readiness에만 DB를 넣어 다시 비교한다. cleanup은 cron을 10초로 단축한다. 250개 합성 종료 행을 만들고 첫 배치의 잠금 소유 JVM을 중단해 승계 보존과 후속 실행을 확인한다. 마지막 pair는 기본 정책으로 복구한다. 중간 종료되면 해당 실험 전용 프로젝트의 상태와 테스트 제약·트리거를 확인하고 새 일회용 환경으로 다시 시작한다.

## 4. 부하와 관측

```powershell
# k6 실행 파일이 PATH 밖이면 현재 터미널의 K6_PATH에 절대 경로를 지정한다.
node tests/load/run.mjs mix 1 10
./scripts/experiment.ps1 -Project $project -Mode single
./scripts/experiment.ps1 -Project $project -Mode load
./scripts/experiment.ps1 -Project $project -Mode pair
./scripts/experiment.ps1 -Project $project -Mode load
./scripts/experiment.ps1 -Project $project -Mode fault
./scripts/experiment.ps1 -Project $project -Mode monitor
```

스크립트가 먼저 테스트 CA로 연결을 확인한다. k6는 이 고정 루프백 주소에서만 테스트 CA 예외를 적용하고 리디렉션과 사용 통계를 끈다. mix는 독립 게스트 진입·클릭·중복, 가입과 별도 게스트에서의 로그인 뒤 상태·회원 클릭·동일 클릭·게시판·일기를 반복한다. hot은 같은 게스트 쿠키를 공유한다. 실제 쿠키는 메모리에만 전달한다. 모든 반복 사이에는 150ms 쉰다. 1명 예열 이후 2명으로 mix 25초, hot 20초를 두 번씩 실행한다. fault는 두 앱 중 하나를 부하 도중 중단하고 다시 시작한다.

요청당 처리 시간을 집계한다. 이미 승인된 클릭의 중복 응답은 정상 성공이다. 별도로 applied=false를 검증하고 모든 소유권의 점수·클릭·일기 건수를 대조한다. Docker와 SQL을 간헐적으로 샘플링하므로 CPU·메모리·잠금은 표본 최댓값이다. 짧은 잠금은 관측되지 않을 수 있다. 결과를 외부 서비스 처리량으로 일반화하지 않는다.

### 해시 계산 비용만 분리해서 측정

부하가 없는 시점에 로컬 실행용으로 검사한 JAR의 라이브러리와 JDK 21을 사용한다. 테스트의 Argon2id 매개변수는 Credentials.kt와 같아야 한다. 스레드 할당 바이트는 호출 중 할당한 양이고 최대로 동시에 사용한 실제 메모리와는 다르다. HTTP에서 관찰한 인증 응답 시간은 부하 표에 따로 있다.

```powershell
$work = Join-Path ([IO.Path]::GetTempPath()) ('wolf-hash-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $work
$src = (Resolve-Path tests/load/HashCost.java).Path
$jar = (Resolve-Path .local/app.jar).Path
Push-Location $work
try {
    jar xf $jar BOOT-INF/lib
    java -Xmx310m '-XX:ActiveProcessorCount=2' '-XX:TieredStopAtLevel=1' -cp 'BOOT-INF/lib/*' $src
} finally { Pop-Location }
```

## 5. 종료

아래 볼륨 삭제는 이번에 생성한 일회용 실험 데이터 전용이다. 개인 개발 프로젝트는 [일반 종료](operations.md)를 따른다. 중계가 남지 않았는지, 해당 프로젝트에 컨테이너가 없는지 확인한다.

```powershell
if (!$bridge.HasExited) { $bridge.Kill() }
if ($project -notmatch '^werewolf-test[a-z0-9]+$') { throw 'test project only' }
docker compose -p $project --env-file ".local/$project/runtime.env" --profile pair --profile monitor down --volumes
docker ps -a --filter "label=com.docker.compose.project=$project"
```
