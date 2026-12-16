CREATE TABLE account_two_factor (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    encrypted_secret BYTEA NOT NULL,
    setup_expires_at TIMESTAMPTZ,
    enabled_at TIMESTAMPTZ,
    last_step INTEGER,
    recovery_hashes TEXT[] NOT NULL DEFAULT '{}',
    CHECK ((enabled_at IS NULL) = (setup_expires_at IS NOT NULL))
);
