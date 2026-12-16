-- A grant fixes both participants. Re-sharing creates a different thread.
CREATE TABLE chat_messages (
    id SERIAL PRIMARY KEY,
    access_id INTEGER NOT NULL REFERENCES report_access(id),
    sender_role TEXT NOT NULL CHECK (sender_role IN ('patient', 'doctor')),
    message VARCHAR(3000) NOT NULL CHECK (length(trim(message)) > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_read BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX chat_thread ON chat_messages(access_id, id DESC);
CREATE INDEX chat_unread ON chat_messages(access_id, sender_role) WHERE NOT is_read;
