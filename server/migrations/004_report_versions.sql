-- Rotate the cache namespace in the same transaction as the reading. This
-- also covers seeds, direct imports and writes made while Redis is offline.
ALTER TABLE users ADD COLUMN report_version UUID NOT NULL DEFAULT gen_random_uuid();

CREATE FUNCTION rotate_report_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'DELETE' THEN
        UPDATE users SET report_version=gen_random_uuid() WHERE id=NEW.user_id;
    END IF;
    IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND OLD.user_id <> NEW.user_id) THEN
        UPDATE users SET report_version=gen_random_uuid() WHERE id=OLD.user_id;
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER refresh_reports AFTER INSERT OR UPDATE OR DELETE ON glucose_readings
    FOR EACH ROW EXECUTE FUNCTION rotate_report_version();
