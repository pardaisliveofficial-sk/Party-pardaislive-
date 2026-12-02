# Pardais Party — 100-Level Coin Progression

## Approved economy targets

Coin rate: 1,000 Coins = PKR 100 (10 Coins = PKR 1).
Level 100 target: 100,000,000 cumulative qualifying gift Coins = PKR 10,000,000 (PKR 1 Crore).

| Milestone | Cumulative Coins | PKR equivalent |
|---:|---:|---:|
| Level 10 | 600,000 | 60,000 |
| Level 20 | 2,000,000 | 200,000 |
| Level 30 | 6,000,000 | 600,000 |
| Level 50 | 20,000,000 | 2,000,000 |
| Level 70 | 44,000,000 | 4,400,000 |
| Level 90 | 76,000,000 | 7,600,000 |
| Level 100 | 100,000,000 | 10,000,000 |

## Per-level progression bands

- Levels 1–10: 600,000 Coins total. The existing app data model starts users at Level 1 for free, so the 600,000 Coins are distributed over the nine transitions from Level 1 to Level 10: six steps of 66,667 Coins and three steps of 66,666 Coins.
- Levels 11–20: 140,000 Coins per level.
- Levels 21–30: 400,000 Coins per level.
- Levels 31–50: 700,000 Coins per level.
- Levels 51–70: 1,200,000 Coins per level.
- Levels 71–90: 1,600,000 Coins per level.
- Levels 91–100: 2,400,000 Coins per level.

The backend and app fallback level tables use the same thresholds. Only eligible Live and Party gift spending increases level progress. Admin wallet credits, free bonuses and daily check-ins do not count. The user's current wallet balance is not used as level progress.

## Existing Firestore configuration

The backend reads `ppAdminConfig/levelConfig` when it exists. A previously saved admin level table takes precedence over code defaults. After deployment, open Super Admin → Levels, verify the table, and save the approved values if an older custom table is already stored in Firestore.
