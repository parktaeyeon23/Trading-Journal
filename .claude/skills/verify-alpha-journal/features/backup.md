# 백업과 복원

JSON으로 내보내고 되돌린다.

## Sub-features

- `reject` 백업이 아닌 파일을 거부한다.
- `roundtrip` 복원한 뒤 내보내면 같은 기록이 나온다.

## How to get to it (user POV)

- 설정 → 데이터 백업

## Driving it with verify.mjs

Preconditions: 시드 150건.

- **왕복.** `verify.mjs backup`. 포지션·체결·계획·복기의 핵심 필드가 원본과 같다.

## Gotchas

- 복원은 확인 창이 두 번 뜬다. 드라이버가 모두 수락한다.
- CSV 내보내기는 아직 보지 않는다.
