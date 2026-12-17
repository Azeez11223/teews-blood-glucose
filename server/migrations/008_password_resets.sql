-- At most one reset per account. A verified code becomes a one-use reset grant.
CREATE TABLE password_resets (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    session_version INTEGER NOT NULL,
    requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
    code_hash BYTEA,
    token_hash BYTEA UNIQUE,
    CHECK ((code_hash IS NULL) <> (token_hash IS NULL))
);
