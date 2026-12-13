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
