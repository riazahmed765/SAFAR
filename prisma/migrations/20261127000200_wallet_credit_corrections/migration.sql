CREATE TABLE wallet_credit_corrections (
 id UUID PRIMARY KEY,
 "entryId" UUID NOT NULL REFERENCES wallet_transactions(id) ON DELETE RESTRICT,
 "journalId" UUID NOT NULL UNIQUE REFERENCES ledger_journals(id) ON DELETE RESTRICT,
 "previousAmountPaise" BIGINT NOT NULL CHECK ("previousAmountPaise" >= 0),
 "correctedAmountPaise" BIGINT NOT NULL CHECK ("correctedAmountPaise" >= 0 AND "correctedAmountPaise" <= 100000000000),
 reason TEXT NOT NULL CHECK (length(trim(reason)) >= 3),
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK ("previousAmountPaise" <> "correctedAmountPaise")
);
CREATE INDEX wallet_credit_correction_entry ON wallet_credit_corrections("entryId", "createdAt");
CREATE TRIGGER wallet_credit_correction_immutable BEFORE UPDATE OR DELETE ON wallet_credit_corrections
 FOR EACH ROW EXECUTE FUNCTION reject_history_mutation();
