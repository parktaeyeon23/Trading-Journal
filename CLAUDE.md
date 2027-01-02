# ALPHA JOURNAL

단기 추세추종 트레이더 1명이 KR·US 현물 매매를 기록·복기하는 개인용 투자일지 PWA.
PRD와 단계별 프롬프트: "ALPHA JOURNAL — 장기 사용 투자일지 앱 PRD" 문서 (PRD 탭, Claude Code 프롬프트 탭).
디자인 기준: 화면 구성은 "ALPHA JOURNAL 디자인 시안" 캔버스, 룩앤필은 금융 인포그래픽 스타일 (1.9.0~, 캔버스 "Alpha Journal 인포그래픽 시안"의 A안 캘린더 + B안 분석): 결론을 제목으로 먼저 말하고 큰 숫자와 색 면적으로 보여준다. 값은 `src/ui/tokens.css`·`global.css`에 쓴다.

## 기술 스택

변경하려면 먼저 이유와 대안을 제시하고 승인받는다.

- 프론트: Vite + TypeScript + React, 상태관리 Zustand
- 로컬 저장: IndexedDB (idb)
- PWA: vite-plugin-pwa
- 테스트: Vitest (`npm test`)
- 배포: GitHub Pages (정적 빌드, 해시 라우팅 `#/calendar`)
- 백엔드: Google Apps Script 웹앱 + Google Sheets(데이터) + Google Drive(차트 이미지). GAS 코드는 `/gas`에서 clasp로 관리.

## 폴더 구조

```
/src
  /core      손익·R·사이징·등급 계산. 순수 함수만. React·IndexedDB import 금지
  /data      백엔드 어댑터 인터페이스, GAS 어댑터, IndexedDB 캐시, 동기화
  /features  calendar, market, trades, chartbook, calculator, analysis, notes
  /ui        공통 컴포넌트, 테마 토큰(tokens.css), 앱 셸, 라우팅
/gas         Apps Script 소스 (.js, clasp가 .gs로 올림), appsscript.json. 배포·API는 gas/README.md
/tests       core 단위 테스트 (/tests/core), GAS를 가짜 서비스로 돌리는 테스트 (/tests/gas)
```

## 도메인 용어

- 포지션: 한 종목의 진입부터 전량 청산까지. 상태 planned → open → review_pending → done
- 계획(Plan): 진입 전 thesis, 무효화 조건, 계획 진입가·손절가·수량, RPT%, 계산기 스냅샷
- 체결(Fill): 매수·매도 1건. 분할매수·분할매도는 여러 행
- 매수 직전 체크: 셋업별 매수 타이밍 항목. 계획과 첫 매수 화면에서 답하고, 복기·분석으로 이어진다. 필수와 가점이 있다
- 복기(Review): 청산 후 규칙 체크리스트, 실행 등급, 실수·감정 태그, 잘한 점·개선점
- 차트북: 포지션에 붙는 이미지 묶음. 슬롯 ①셋업 ②진입 ③청산(필수) ④사후 복기 + 자유 첨부
- R: 원 손절가 기준. 1R 금액 = 계획 리스크 금액, 없으면 1차 진입 수량 × |1차 평균가 − 원 손절가|
- RPT%: 계좌 대비 1회 리스크 (기본 1.25%)
- 피라미딩 단계: 같은 포지션의 1차·2차·3차 진입
- 셋업 등급 A+–C: 매수 전에 셋업별 짧은 목록에서 체크한 개수. 셋업이 얼마나 좋은지이고, 규칙을 지켰는지인 실행 등급과 다르다
- 실행 등급 A–D: 규칙 준수율로 자동 산출 (100% A, 80% 이상 B, 60% 이상 C, 미만 D, 무계획 진입은 최대 C)

## 불변 규칙

- 화면은 `src/data/repo.ts`의 `LocalRepo`(Zustand `useData`로 얻음)로만 읽고 쓴다. 데이터 네트워크는 `SyncEngine`만 쓴다. 예외: 실시간 시세는 `useData().getQuote` (실패하면 동기화된 MarketCache로 대체). 예외 2: 마켓 탭(`#/market`)은 별도 마켓 컨디션 GAS를 `src/data/marketCondition.ts`의 `mcdCall`로만 부른다. 마켓 판정·계좌 입력은 그 서버에 있고 저널 시트·IndexedDB에 저장하지 않는다. 접속 정보는 localStorage `mcd.cfg`(이 기기). 마지막 판정은 `mcd.latest`에 저장해 먼저 보여주고, MCD `status`의 `latest_at`이 저장된 `judged_at`과 다를 때만 `latest`를 받는다 (`needsLatest`). AI 판정은 '지금 판정'으로만 한다 (토큰 절약, AI 자동 예약 없음). 등급만 새 종가로 다시 계산하는 코드 판정도 '등급만 갱신'(`rule`)을 누를 때만 한다 (예약하지 않음, 사용자 결정 2027-01-02).
  - 앱 설정값(계좌 규모, 기본 RPT, 상한 등)은 Settings 엔티티, `src/data/settings.ts`로 읽고 쓴다.
  - 계좌 규모는 `src/data/accounts.ts`로만 바꾼다: 지금 값은 Settings `account_size_<시장>`, 바뀐 날짜 목록은 `account_history_<시장>`. 목록이 없으면 계획의 `calc_snapshot`에서 읽는다. %·최대 낙폭 %는 항상 그 날짜의 규모(`accountAt`, `src/core/account.ts`)로 나누고 지금 규모로 나누지 않는다.
  - 포지션을 바꾸는 쓰기(계획·체결·손절 이동·복기)는 `src/data/trades.ts` 함수로만 한다. 예외: 무상증자·분할 환산은 `src/data/splits.ts`. 상태(planned/open/review_pending/done)는 체결과 복기에서 자동으로 정해진다.
  - 트레이드 삭제는 `deleteTrades`로 포지션 행에만 삭제 표시한다. 딸린 체결·복기·차트 행은 지우지 않는다 (ChartImages를 지우면 GAS가 Drive 이미지를 휴지통으로 옮긴다). 복구는 `restoreTrades`. 트레이드를 읽을 때는 항상 살아 있는 포지션에서 시작한다.
  - 체결 정렬은 항상 `compareFills` (ts, 같으면 created_at). 기본 태그·규칙은 고정 id로 시드한다.
  - 기본 태그·규칙(`src/data/defaults.ts`)은 첫 동기화 전까지 임시 행이다: 옛 날짜(`SEED_AT`)로 넣고 outbox에 넣지 않는다 (`repo.seed`, 이 예외만 허용). 기기의 첫 동기화는 올리기 전에 먼저 받고(`onFirstPull`), `settleDefaults`가 새 계정이면 올리고 쓰던 계정이면 버린다. 이미 쓰는 계정에 기본 항목을 더할 때는 시드가 아니라 `upgradeSetups` 같은 한 번짜리 이관으로 한다.
  - 체결 추가·수정·삭제 뒤에는 `restage`로 피라미딩 단계를 시간순으로 다시 매기고, 시간순으로 보유보다 많이 파는 변경은 `FillOrderError`로 거부한다.
  - 손익 평균단가는 이동평균법 (`src/core/pnl.ts`). 시세 출처는 Yahoo, `gas/Quote.js`의 `fetchDailyBars_` 하나에만 의존.
  - 모든 쓰기는 IndexedDB + outbox에 같은 트랜잭션으로 들어가고, 삭제는 `deleted=true` 소프트 삭제.
  - 변경 알림(`repo.onChange`)은 출처를 함께 준다: `local`(이 기기 쓰기)만 동기화를 예약하고, 서버에서 받은 `server` 행은 다시 동기화하지 않는다. 주기 동기화는 앱이 화면에 보일 때만, 다시 보이면 바로 한 번.
  - 여러 화면이 쓰는 무거운 읽기는 `cachedRead`(`src/data/readCache.ts`)로 관련 엔티티가 바뀔 때만 다시 계산한다 (`loadAllTrades`, 캘린더·분석·주간 기반 데이터). 결과는 공유되므로 고치지 않는다.
  - MarketCache는 통째로 읽지 않고 `repo.listSymbol(심볼)`(symbol_date 색인)로 필요한 심볼만 읽는다.
  - 화면 읽기 `useRepoQuery(fn, deps, { on: [엔티티…] })`는 읽는 엔티티를 빠짐없이 적는다 (헬퍼가 읽는 것 포함, 공용 목록 `TRADE_ENTITIES`·`CALENDAR_BASE_ENTITIES`·`ANALYSIS_BASE_ENTITIES`·`WEEK_BASE_ENTITIES`). 빠지면 그 화면이 갱신되지 않는다.
  - 서버에서 되돌아온 같은 버전 행(같은 `updated_at`, 서버 도장 `synced_at`·`schema_version` 제외 내용 동일)은 다시 쓰지 않는다 (`sameRow`, `src/data/syncPlan.ts`).
  - 업로드 큐 변화는 `uploadsVersion`으로 따로 센다. 큐를 읽는 쿼리만 `useRepoQuery(..., { on: [], uploads: true })`.
  - 엔티티·필드 이름은 `gas/Config.js`와 `src/data/types.ts`가 같아야 한다 (서버는 모르는 필드를 거부). 필드 추가는 둘 다 고친다.
- 차트 이미지는 `src/data/uploads.ts`의 `UploadQueue`로만 올린다 (기기에 먼저 저장 → 업로드 성공 시 ChartImages 행). TradingView 링크·삭제는 `src/data/charts.ts`·`repo.remove`. 복기 저장에는 ③ 청산 차트(대기 중 포함)가 필요하다.
  - 자동 차트: 창·지표는 `src/core/chartData.ts`(`planCharts`·`sma`·`ema`·`sessionVwap`), 그리기는 `src/features/chartbook/autoChart.ts`(Lightweight Charts, 동적 import), 봉은 GAS `getChartBars`(저장 안 함). 시간외 봉은 그날 시간외 체결이 있을 때만 받고(`extendedSessions`), VWAP은 항상 정규장만으로 계산한다. 빈 슬롯만 채우고 결과는 UploadQueue로. Lightweight Charts 저작권 표기·TradingView 링크는 차트북 화면에서 지우지 않는다.
  - 시각 보정: 후보 계산은 `src/core/fillTimes.ts`(적힌 봉에 체결가가 있으면 건드리지 않음), 저장은 `updateFillTimes`(여러 체결을 함께 검사)로만. 시각은 사용자가 고른 것만 바꾸고 가격·수량은 바꾸지 않는다. 증권사 API의 체결 조회에는 시각이 없어 이 방식을 쓴다.
- 캘린더 손익은 청산 체결 단위로 그 시장의 거래일(KR 서울, US 뉴욕 날짜)에 넣는다 (`src/core/calendar.ts`). 원화 환산은 체결일 USD/KRW(MarketCache `IDX:USDKRW`), 환율이 없으면 추측하지 않고 "환산 불가"로 센다.
  - 캘린더·분석 공용 필터(시장·셋업·태그·단위·기준일)는 `src/ui/filterStore.ts`.
  - 일간 노트 id `note-<날짜>`, 주간 리뷰 id `week-<월요일>` 고정 (`src/data/notes.ts`).
- 분석 지표는 `src/core/analysis.ts` (청산 완료 포지션만, 값 접근자로 통화·R 공용). 화면은 `buildAnaTrade`로 만든 AnaTrade만 쓴다.
  - MFE/MAE용 종목 일봉은 GAS `getBars`로 받아 MarketCache(`KR:042700|날짜`)에 저장·동기화 (`src/data/barBackfill.ts`).
  - 진입 근거 태그는 Tag family `reason`, 계획에서 `setReasonTags`로만 바꾼다. 복기 저장은 reason 태그를 건드리지 않는다.
  - 저장된 뷰는 Settings `saved_views`, 월말 대조는 Settings `recon_YYYY-MM`.
- 주식 수 환산(무상증자·분할·병합): 계산은 `src/core/split.ts`, 쓰기는 `applySplit`·`undoSplit`. 권리락일(시장 날짜) 전 체결·계획·손절만 바꾸고 체결 금액(가격×수량)·수수료·`risk_amount`는 그대로 둔다. 바꾸기 전 값은 Settings `split_log`에 남기고, 환산 뒤 고친 것이 있으면 되돌리기를 거부한다.
  - 진입가가 그날 일봉 범위를 크게 벗어나면(`sameShareUnits`) 주식 수가 다른 봉으로 보고 MFE/MAE에 쓰지 않고 다시 받는다.
- 첫 익절 기준(3R, 1/3)과 계획 수량 초과 계산은 `src/core/target.ts`. 둘 다 안내만 하고 기록을 막지 않는다.
- 평가손익(보유 종목): 계산은 `src/core/holdings.ts`, 읽기·시세 받기는 `src/data/holdings.ts`. 저장하지 않고 MarketCache의 마지막 일봉으로 계산한다. 실현 손익 합계·목표·한도·분석에 섞지 않는다.
  - 봉은 그 거래일 마감(KR 15:50, US 16:20 현지) 뒤에 저장된 것만 "종가"다. 그 전 것은 "장중"과 받은 시각으로 적는다.
  - 진입일 봉이 `sameShareUnits`에 어긋나면 금액을 보여주지 않는다. 시세는 서버 예약(`refreshMarketSeries`·`refreshKrClose`)이 먼저 받고, 앱은 빠진 종가만 세션마다 한 번 묻는다 (`needsQuote`).
- 매수 직전 체크리스트: 계산은 `src/core/buyChecks.ts`, 항목·이관은 `src/data/setups.ts`. 항목은 Rules 행이고, 매수 직전·필수·순서는 Settings `rule_meta`(기본값은 코드, `readRuleMeta`로만 읽는다). 답은 계획의 `pre_condition.buy_check`에 `saveBuyCheck`로 저장하고 `at`은 첫 매수를 저장할 때 찍는다 (`at`이 없으면 복기·분석에 쓰지 않는다). 빠진 필수 항목은 경고만 한다. 가점은 복기 체크리스트와 등급에 넣지 않는다.
  - 계정 전체에 한 번만 하는 이관(`upgradeSetups`)은 동기화가 끝난 뒤(`onSynced`)에 돈다. 덜 받은 기기가 옛 행으로 새 행을 덮지 않게 하기 위해서다.
- 셋업 등급: 계산은 `src/core/setupGrade.ts`, 기본 항목은 `GRADE_RULES`(`src/data/defaults.ts`). 항목은 Rules 행이고 `rule_meta`의 `grade`가 표시, `must`가 ★다. 전부 A+, 하나 부족 A, 둘 부족 B, 그 아래 C, ★가 빠지면 최고 B. 하나도 체크하지 않으면 등급 없음.
  - 답과 등급은 계획의 `pre_condition.setup_check`에 저장하고 `at`은 첫 매수를 저장할 때 찍는다(`saveEntryChecks`). 그 뒤에는 바꾸지 않는다: 결과를 알고 매긴 등급은 분석을 망친다. `at`이 없거나 셋업이 바뀐 답은 분석에 쓰지 않는다 (`setupCheckFor`).
  - 복기 체크리스트와 실행 등급에 넣지 않는다 (`askedInReview`). 등급으로 수량을 바꾸거나 저장을 막지 않는다. 화면에는 항상 "셋업 A+"처럼 이름을 붙인다.
- 마켓 컨디션 화면 계산(서킷브레이커 남은 횟수·등급 순서·층 막대)은 `src/core/marketCondition.ts`. 한도 표 `MCD_LIMITS`는 마켓 컨디션 서버 `Core.gs`의 LIMITS와 같아야 한다. 등급 색은 `--grade-*` 토큰(손익 색 쓰지 않기).
  - 점수와 등급은 서버 코드(`ruleJudge`)가 지수 종가·거래량과 다른 자산(채권·환율·원자재·가상화폐, `assetScore`)으로 정한다. AI는 해설과 한 단계 하향만 한다. 등급은 20거래일 안에 크게 밀릴 위험을 뜻하고 방향 예측이 아니다 (`riskText`의 비율로 말한다). 등급이 높을수록 돌파 매매 성적이 좋다는 근거는 시험에서 나오지 않았다.
  - 판단 기준은 시장에서 통상 쓰는 기준선으로 정한다 (사용자 결정. 과거 성과로 거르지 않는다). 기준선은 서버 `ASSET_LINES`·`RULE_LINES`에만 두고, 앱은 서버가 보낸 기준 문장을 그대로 보여준다. 기준이나 비중을 바꾸면 과거 비율표 `RULE_ODDS`도 다시 계산한다.
- 목표·손실 한도는 R 단위, 청산 실현분만 센다 (`src/core/goals.ts`, Settings `goal_monthly_r`·`loss_limit_daily_r`·`loss_limit_weekly_r`). 계산은 App에서 한 번 하고 `RiskContext`로 나눠 쓴다. 한도 도달은 경고만 하고 기록을 막지 않는다.
- R은 항상 원 손절가 기준. 손절 이동 후에도 바뀌지 않는다.
- 손익·R·MFE/MAE는 저장하지 않고 체결과 시세 캐시에서 계산한다.
- `/src/core`는 순수 함수, 모든 함수에 Vitest 테스트.
- 매매내역 자동 수집(SMS·API·CSV)은 범위 밖. 체결은 수동 입력.
- 추세추종 콕핏 앱과의 연동은 범위 밖.
- 손익 색은 KR 관례: 수익·상승 빨강 `--profit`, 손실·하락 파랑 `--loss` (US 종목도 동일).
- 라이트 테마 기본. 색은 `src/ui/tokens.css`의 CSS 변수만 쓴다 (컴포넌트에 hex 직접 쓰지 않기).
  - `--brand`(먹색)는 버튼·선택 상태·메뉴 바탕, `--gold`(노랑)는 현재 탭·제목 강조·오늘·결과를 떠받친 한 건 표시 전용. 둘 다 손익에 쓰지 않는다.
  - 모서리는 각지게(`--radius*` 0), 그림자는 떠 있는 것(시트·배너)에만. 버튼·세그먼트는 2px 먹색 테두리, 선택은 먹색 채움. 카드는 흰 바탕에 위쪽 먹색 줄.
- 화면 제목 문장은 `src/core/story.ts`의 고정 규칙으로만 만든다 (모델 호출 없음). 숫자가 보여주는 것만 말하고, 맞는 규칙이 없거나 환산이 빠진 청산이 있으면 평범한 결과 문장으로 둔다. 표시는 `src/ui/StoryHead.tsx`.
- 분석의 점 그래프는 `StripPlot.tsx`, 배치 계산은 `src/core/strip.ts`. 점은 트레이드 1건, 가로 위치는 정확한 값.
- 글꼴: 본문 IBM Plex Sans KR, 제목 Noto Sans KR 900 (`--font-display`), 큰 숫자 Barlow Condensed (`--font-figure`), 표·작은 숫자 JetBrains Mono (`.num` 클래스). 통화 기호와 R 단위 항상 함께 표기. 숫자 포맷은 `src/core/format.ts`.
- 터치 영역 최소 44px. 900px 미만은 하단 탭, 이상은 왼쪽 사이드바.

## 작업 방식

- 코드 작성 전 계획을 보여주고 승인받는다. 선택지가 있으면 2개 안을 제시하고 기다린다.
- 각 작업 끝에 "건드리지 말 것" 목록 회귀 확인 결과를 보고한다.
- GAS 변경 시 변경된 .gs 파일 목록과 배포 절차(새 버전 배포 필요 여부)를 정리한다.
- 시트에 쓰기 전 백업이 필요한 작업(이관·스키마 변경)은 백업 함수 실행을 먼저 안내한다.
