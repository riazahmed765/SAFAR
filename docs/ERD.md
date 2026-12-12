# SAFAR database relationships

The Prisma schema is the source of truth. Later-phase tables are created now so IDs, relationships, money units and audit boundaries are agreed before feature code is added.

```mermaid
erDiagram
  User ||--o{ AuthSession : owns
  AuthSession ||--o{ RefreshToken : rotates
  User ||--o| DriverProfile : applies
  User ||--o{ Document : owns
  DriverProfile ||--o{ DriverDocument : submits
  Document ||--o{ DriverDocument : links
  DriverProfile ||--o| Vehicle : drives
  Vehicle ||--o{ VehicleDocument : has
  Document ||--o{ VehicleDocument : links
  DriverProfile ||--o{ DriverVerification : reviewed
  DriverProfile ||--o| DriverPresence : tracks
  User ||--o{ ProfileUpdateRequest : requests
  User ||--o{ AuditLog : acts
  User ||--o{ Ride : participates
  Ride ||--o{ RideOffer : receives
  User ||--o{ RideOffer : offers
  Ride ||--o{ Rating : receives
  User ||--o| Wallet : owns
  Wallet ||--o{ WalletTransaction : posts
  LedgerJournal ||--|{ WalletTransaction : balances
  Ride ||--o{ WalletTransaction : settles
  Wallet ||--o{ TopUp : funds
  Wallet ||--o{ Withdrawal : withdraws
  DriverProfile ||--o{ CommissionRateChange : overrides
  User ||--o{ CommissionRateChange : approves
  User ||--o{ PickDropPackage : participates
  PickDropPackage ||--o{ PackagePause : pauses
  PickDropPackage ||--o{ DailyTrip : schedules
  PickDropPackage ||--o{ Invoice : bills
```

`OtpChallenge` is linked by normalized phone before a User exists. `FareSetting` is keyed by service category; `CommissionPolicy` contains the global defaults. Monetary columns end in `Paise`; commission columns end in `Bps`. The additional integrity migration contains partial unique indexes and append-only history guards that Prisma cannot describe directly.
