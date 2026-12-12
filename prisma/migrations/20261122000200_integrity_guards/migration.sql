-- Database backstops for the workflows introduced over the next phases.
ALTER TABLE users ADD CONSTRAINT users_pk_phone CHECK (phone ~ '^\+923[0-9]{9}$');
ALTER TABLE users ADD CONSTRAINT users_nonempty_roles CHECK (cardinality(roles) > 0);
ALTER TABLE otp_challenges ADD CONSTRAINT otp_nonnegative_attempts CHECK (attempts >= 0);
CREATE UNIQUE INDEX otp_one_live_challenge ON otp_challenges(phone)
  WHERE "consumedAt" IS NULL AND "invalidatedAt" IS NULL;

ALTER TABLE driver_profiles ADD CONSTRAINT driver_rejection_details CHECK (
  status <> 'REJECTED' OR (
    "rejectedAt" IS NOT NULL AND "canReapplyAt" IS NOT NULL
    AND "canReapplyAt" >= "rejectedAt" + interval '24 hours'
    AND length(trim(coalesce("rejectionReason", ''))) > 0
  )
);
ALTER TABLE driver_profiles ADD CONSTRAINT driver_commission_bounds CHECK ("commissionOverrideBps" BETWEEN 0 AND 10000);
ALTER TABLE commission_policies ADD CONSTRAINT commission_bounds CHECK ("rideRateBps" BETWEEN 0 AND 10000 AND "packageRateBps" BETWEEN 0 AND 10000);
ALTER TABLE commission_policies ADD CONSTRAINT package_price_bounds CHECK ("packageMinMonthlyPaise" >= 0 AND "packageMaxMonthlyPaise" >= "packageMinMonthlyPaise");
ALTER TABLE commission_rate_changes ADD CONSTRAINT rate_change_bounds CHECK ("oldRateBps" BETWEEN 0 AND 10000 AND "newRateBps" BETWEEN 0 AND 10000 AND length(trim(reason)) > 0);
ALTER TABLE fare_settings ADD CONSTRAINT fare_positive CHECK ("basePaise" >= 0 AND "perKmPaise" >= 0 AND "perMinutePaise" >= 0 AND "minimumPaise" > 0);
ALTER TABLE fare_settings ADD CONSTRAINT fare_search_bounds CHECK ("initialRadiusMeters" > 0 AND "expandedRadiusMeters" >= "initialRadiusMeters" AND "expandAfterSeconds" > 0 AND "offerTimeoutSeconds" > 0);
ALTER TABLE documents ADD CONSTRAINT document_size_positive CHECK ("sizeBytes" > 0);

ALTER TABLE rides ADD CONSTRAINT ride_different_participants CHECK ("passengerId" <> "driverId");
ALTER TABLE rides ADD CONSTRAINT ride_valid_locations CHECK (
  "pickupLatitude" BETWEEN -90 AND 90 AND "dropoffLatitude" BETWEEN -90 AND 90
  AND "pickupLongitude" BETWEEN -180 AND 180 AND "dropoffLongitude" BETWEEN -180 AND 180
);
ALTER TABLE rides ADD CONSTRAINT ride_positive_amounts CHECK ("offeredFarePaise" > 0 AND "suggestedFarePaise" > 0 AND "distanceMeters" >= 0 AND "durationSeconds" >= 0);
ALTER TABLE rides ADD CONSTRAINT ride_commission_bounds CHECK ("commissionRateBps" BETWEEN 0 AND 10000);
ALTER TABLE rides ADD CONSTRAINT accepted_ride_has_snapshot CHECK (
  status NOT IN ('ACCEPTED', 'ARRIVED', 'STARTED', 'COMPLETED') OR
  ("driverId" IS NOT NULL AND "acceptedFarePaise" > 0 AND "acceptedFarePaise" IS NOT NULL AND "commissionRateBps" IS NOT NULL AND "acceptedAt" IS NOT NULL)
);
CREATE UNIQUE INDEX one_active_ride_per_passenger ON rides("passengerId") WHERE status IN ('SEARCHING', 'ACCEPTED', 'ARRIVED', 'STARTED');
CREATE UNIQUE INDEX one_active_ride_per_driver ON rides("driverId") WHERE status IN ('ACCEPTED', 'ARRIVED', 'STARTED');
CREATE UNIQUE INDEX one_accepted_offer_per_ride ON ride_offers("rideId") WHERE status = 'ACCEPTED';
ALTER TABLE ride_offers ADD CONSTRAINT positive_offer CHECK ("farePaise" > 0 AND "distanceMeters" >= 0 AND "etaSeconds" >= 0);
ALTER TABLE ratings ADD CONSTRAINT valid_rating CHECK (score BETWEEN 1 AND 5 AND "authorId" <> "recipientId");
ALTER TABLE wallet_transactions ADD CONSTRAINT ledger_positive_amount CHECK ("amountPaise" > 0);
ALTER TABLE top_ups ADD CONSTRAINT topup_positive CHECK ("amountPaise" > 0);
ALTER TABLE withdrawals ADD CONSTRAINT withdrawal_positive CHECK ("amountPaise" > 0);
ALTER TABLE pick_drop_packages ADD CONSTRAINT valid_package_schedule CHECK (cardinality("daysOfWeek") > 0 AND "daysOfWeek" <@ ARRAY[1,2,3,4,5,6,7] AND "monthlyPricePaise" > 0 AND "commissionRateBps" BETWEEN 0 AND 10000);
ALTER TABLE package_pauses ADD CONSTRAINT valid_pause_dates CHECK ("endsOn" >= "startsOn");
ALTER TABLE invoices ADD CONSTRAINT valid_invoice CHECK ("periodEnd" > "periodStart" AND "amountPaise" >= 0 AND "commissionPaise" >= 0 AND "commissionRateBps" BETWEEN 0 AND 10000);

CREATE FUNCTION reject_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'History records are append-only' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER audit_logs_immutable BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_history_mutation();
CREATE TRIGGER commission_history_immutable BEFORE UPDATE OR DELETE ON commission_rate_changes FOR EACH ROW EXECUTE FUNCTION reject_history_mutation();
CREATE TRIGGER driver_reviews_immutable BEFORE UPDATE OR DELETE ON driver_verifications FOR EACH ROW EXECUTE FUNCTION reject_history_mutation();
CREATE TRIGGER ledger_immutable BEFORE UPDATE OR DELETE ON wallet_transactions FOR EACH ROW EXECUTE FUNCTION reject_history_mutation();
