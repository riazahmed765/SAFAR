ALTER TABLE commission_rate_changes ADD COLUMN "oldOverrideBps" integer, ADD COLUMN "newOverrideBps" integer;
ALTER TABLE ledger_journals ADD COLUMN "requestHash" varchar(64) NOT NULL DEFAULT 'legacy';
ALTER TABLE top_ups ADD COLUMN "requestHash" varchar(64) NOT NULL DEFAULT 'legacy';
ALTER TABLE withdrawals ADD COLUMN "requestHash" varchar(64) NOT NULL DEFAULT 'legacy';
ALTER TABLE wallet_transactions ADD COLUMN sequence bigserial;
CREATE UNIQUE INDEX wallet_transaction_sequence ON wallet_transactions(sequence);
CREATE INDEX wallet_sequence ON wallet_transactions("walletId",sequence);
ALTER TABLE wallets ADD CONSTRAINT wallet_owner_kind CHECK ((kind='USER' AND "userId" IS NOT NULL AND "systemKey" IS NULL) OR (kind<>'USER' AND "userId" IS NULL AND "systemKey" IS NOT NULL));
ALTER TABLE wallets ADD CONSTRAINT wallet_currency CHECK (currency='PKR');
ALTER TABLE commission_policies ADD CONSTRAINT minimum_balance_positive CHECK ("minimumDriverBalancePaise">=0);
CREATE TRIGGER journal_immutable BEFORE UPDATE OR DELETE ON ledger_journals FOR EACH ROW EXECUTE FUNCTION reject_history_mutation();
CREATE FUNCTION validate_wallet_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE wid uuid; posted numeric; cached bigint;
BEGIN
 wid:=NEW.id;
 SELECT COALESCE(SUM(CASE WHEN direction='CREDIT' THEN "amountPaise" ELSE -"amountPaise" END),0) INTO posted FROM wallet_transactions WHERE "walletId"=wid;
 SELECT "balancePaise" INTO cached FROM wallets WHERE id=wid;
 IF cached<>posted THEN RAISE EXCEPTION 'Wallet balance requires balanced ledger postings' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER wallet_balance_consistent AFTER INSERT OR UPDATE ON wallets DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_wallet_ledger();
CREATE FUNCTION validate_journal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE total numeric; entries integer;
BEGIN
 SELECT COALESCE(SUM(CASE WHEN direction='CREDIT' THEN "amountPaise" ELSE -"amountPaise" END),0),COUNT(*) INTO total,entries FROM wallet_transactions WHERE "journalId"=NEW.id;
 IF total<>0 OR entries<2 THEN RAISE EXCEPTION 'Journal must contain balanced debit and credit entries' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER journal_balanced AFTER INSERT ON ledger_journals DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_journal();
CREATE FUNCTION validate_posting() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE running numeric; cached bigint; posted numeric; journal_total numeric;
BEGIN
 SELECT COALESCE(SUM(CASE WHEN direction='CREDIT' THEN "amountPaise" ELSE -"amountPaise" END),0) INTO running FROM wallet_transactions WHERE "walletId"=NEW."walletId" AND sequence<=NEW.sequence;
 IF running<>NEW."balanceAfterPaise" OR NEW.status<>'SUCCEEDED' THEN RAISE EXCEPTION 'Invalid committed ledger posting' USING ERRCODE='23514'; END IF;
 SELECT "balancePaise" INTO cached FROM wallets WHERE id=NEW."walletId";
 SELECT COALESCE(SUM(CASE WHEN direction='CREDIT' THEN "amountPaise" ELSE -"amountPaise" END),0) INTO posted FROM wallet_transactions WHERE "walletId"=NEW."walletId";
 IF posted<>cached THEN RAISE EXCEPTION 'Ledger and wallet disagree' USING ERRCODE='23514'; END IF;
 SELECT COALESCE(SUM(CASE WHEN direction='CREDIT' THEN "amountPaise" ELSE -"amountPaise" END),0) INTO journal_total FROM wallet_transactions WHERE "journalId"=NEW."journalId";
 IF journal_total<>0 THEN RAISE EXCEPTION 'Journal does not balance' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER posting_consistent AFTER INSERT ON wallet_transactions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_posting();
