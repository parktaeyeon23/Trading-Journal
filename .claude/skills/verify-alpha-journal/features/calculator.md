# 사이징 계산기

계좌·RPT·진입가·손절가로 수량을 구하고 계획으로 보낸다.

## Sub-features

- `size` 수량, 리스크 금액, 피라미딩 분할.
- `wrong-side` 손절이 반대편이면 안내한다.
- `send` 같은 수량의 계획을 만든다.

## How to get to it (user POV)

- 계산기 탭

## Driving it with verify.mjs

Preconditions: 없음.

- **계산과 전송.** `verify.mjs calculator`. 계좌 1억, RPT 1.25%, 100,000/90,000 → `125주`, `₩1,250,000`, `62 / 38 / 25`. `트레이드로 보내기` → 계획에 `125주`.

## Gotchas

- 비중 상한 25%를 넘으면 수량이 상한으로 줄어든다. 이 검증은 상한 아래 값을 쓴다.
- 가격 불러오기는 백엔드가 필요해 검증하지 않는다.
