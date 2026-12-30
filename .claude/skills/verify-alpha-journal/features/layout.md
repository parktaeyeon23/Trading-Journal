# 화면 배치

폰(390px)과 PC(1280px)에서 모든 탭이 열리고 가로로 넘치지 않는다.

## Sub-features

- `overflow` 가로 넘침과 화면 오류 없음.
- `touch` 44px보다 낮은 버튼·입력 목록 (참고용, 실패로 치지 않음).

## How to get to it (user POV)

- 하단 탭(폰), 왼쪽 메뉴(PC), 설정 톱니바퀴

## Driving it with verify.mjs

Preconditions: 시드 150건.

- **모든 화면.** `verify.mjs layout`. 화면 8개 × 너비 2개의 PNG와 `small-targets.json`.

## Gotchas

- 외부 글꼴을 막으므로 글자 폭이 실제와 조금 다르다.
- 마켓 탭은 연결 전 화면만 본다.
