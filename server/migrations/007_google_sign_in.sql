-- A Google identity is identified by its immutable subject, not an email match.
ALTER TABLE users
    ADD COLUMN google_sub VARCHAR(255) UNIQUE,
    ALTER COLUMN password_hash DROP NOT NULL,
    ADD CONSTRAINT account_sign_in_method CHECK (
        (google_sub IS NULL AND password_hash IS NOT NULL) OR
        (google_sub IS NOT NULL AND password_hash IS NULL AND role IN ('patient','doctor'))
    );
