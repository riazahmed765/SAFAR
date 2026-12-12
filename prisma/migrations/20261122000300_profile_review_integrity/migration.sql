CREATE FUNCTION protect_profile_request_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN
  RAISE EXCEPTION 'Profile history is append-only' USING ERRCODE = '42501';
 END IF;
 IF OLD.status <> 'PENDING' OR NEW.status = 'PENDING' OR NEW.id <> OLD.id
  OR NEW."userId" <> OLD."userId" OR NEW.fields <> OLD.fields
  OR NEW."oldValuesEncrypted" <> OLD."oldValuesEncrypted"
  OR NEW."newValuesEncrypted" <> OLD."newValuesEncrypted"
  OR NEW."createdAt" <> OLD."createdAt"
  OR NEW."reviewedById" IS NULL OR NEW."reviewedAt" IS NULL THEN
  RAISE EXCEPTION 'Only a final review may update a pending request' USING ERRCODE = '42501';
 END IF;
 IF NEW.status = 'REJECTED' AND length(trim(coalesce(NEW."reviewNote",''))) < 3 THEN
  RAISE EXCEPTION 'Rejection requires a note' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER profile_request_history BEFORE UPDATE OR DELETE ON profile_update_requests FOR EACH ROW EXECUTE FUNCTION protect_profile_request_history();
CREATE UNIQUE INDEX one_pending_profile_request ON profile_update_requests("userId") WHERE status='PENDING';
CREATE TRIGGER documents_immutable BEFORE UPDATE OR DELETE ON documents FOR EACH ROW EXECUTE FUNCTION reject_history_mutation();
