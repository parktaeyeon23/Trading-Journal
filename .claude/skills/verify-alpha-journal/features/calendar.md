# 캘린더

청산 손익을 날짜별로 보여주고 월 합계를 낸다.

## Sub-features

- `month-total` 월 실현손익.
- `story` 한 줄 결론과 근거.
- `day` 날짜 상세의 트레이드 목록.
- `views` 주·월·연 보기.

## How to get to it (user POV)

- 캘린더 탭 (첫 화면)

## Driving it with verify.mjs

Preconditions: 드라이버가 시드 150건을 설정 → `JSON에서 복원`으로 넣는다.

- **월 합계.** `verify.mjs calendar`. KR 필터로 최근 3개월 합계가 시드 체결에서 따로 계산한 값과 원 단위까지 같다. 12월 제목은 `하루가 12월을 뒤집었다`.

## Gotchas

- 시드의 수수료는 0이다. 수수료는 `fees`가 본다.
- US 합계와 환율 환산은 아직 대조하지 않는다.
