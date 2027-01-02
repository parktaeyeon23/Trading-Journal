---
name: verify-alpha-journal
description: ALPHA JOURNAL 웹앱을 실제 빌드로 띄워 Chromium에서 사용자처럼 조작하고 증거를 남긴다. 화면·저장·동기화 구독·손익 계산을 바꾼 뒤, 또는 "실제로 되는지 확인"할 때 쓴다.
---

# ALPHA JOURNAL 화면 검증

단위 테스트(`npm test`)는 core·data·gas만 본다. 이 스킬은 화면을 본다.
기능별 조작법은 [features/README.md](features/README.md).

## Launch

```bash
npm ci                                   # 처음 한 번
npm i -g playwright && npx playwright install chromium   # Playwright가 없을 때만
node .claude/skills/verify-alpha-journal/scripts/verify.mjs all
```

드라이버가 빌드하고, 빈 포트에 `vite preview`를 띄우고, 끝나면 스스로 닫는다. 빌드를 건너뛰려면 `--no-build` (방금 빌드했을 때만).

## Doctor

```bash
node .claude/skills/verify-alpha-journal/scripts/verify.mjs doctor
```

앱이 빈 프로필에서 열리고 백엔드에 연결돼 있지 않은지 본다. 이상하면 이것부터.

## Drive

```bash
node .claude/skills/verify-alpha-journal/scripts/verify.mjs trade fees
```

이름: `trade` `checklist` `grade` `times` `delete` `fees` `calculator` `split` `account` `calendar` `holdings` `market` `analysis` `backup` `layout`. 종료 코드 0 통과, 1 실패, 2 실행 불가.
버튼·입력은 화면 글자와 aria-label로 찾는다. 문구를 바꾸면 드라이버도 함께 바꾼다.

## Evidence

`.verify/<실행 시각>/`: `report.json`(기대·실제 값), 화면 PNG, `<이름>-trace.zip`(`npx playwright show-trace`로 단계별 재생).

- 기대값은 손으로 계산하거나 시드 원본에서 따로 계산한다. `src/`를 import해서 만들지 않는다.
- 저장은 새로고침 뒤에 다시 읽어 확인한다.
- 실패를 통과로 만들려고 기대값을 고치지 않는다. 앱이 틀렸으면 실패로 보고한다.

## 안전

- 절대 실제 앱 주소나 백엔드가 연결된 프로필에서 돌리지 않는다. 시드 복원은 데이터를 통째로 바꾼다.
- 드라이버는 localhost 밖 요청을 모두 막고, 매번 새 프로필을 쓴다. `times`·`holdings`·`market`만 가짜 주소의 서버를 브라우저 안에서 흉내 낸다(`fakeServer`, 네트워크로 나가지 않음).

## Cleanup

서버와 브라우저는 드라이버가 닫는다. `.verify/`는 증거라 남는다 (git 제외). 필요 없으면 직접 지운다.

## 보지 않는 것

실제 GAS 동기화, Drive 업로드, 실제 시세(자동 차트와 평가손익은 지어낸 봉으로만 봄), 실제 마켓 서버(`market`은 지어낸 응답), 서비스 워커(오프라인·새 버전 배너), iPhone Safari. README의 "실사용 전 기기 점검"으로 확인한다.
