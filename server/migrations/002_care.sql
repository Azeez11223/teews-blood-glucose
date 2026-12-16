ALTER TABLE users
    DROP CONSTRAINT users_role_check,
    ALTER COLUMN role TYPE VARCHAR(16),
    ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN ('patient','doctor','admin','super_admin'));
CREATE INDEX users_role_active ON users(role, is_active);

CREATE TABLE doctor_profiles (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
    specialization VARCHAR(120),
    qualification VARCHAR(180),
    registration_number VARCHAR(80),
    experience_years SMALLINT CHECK (experience_years BETWEEN 0 AND 90),
    verification_status VARCHAR(12) NOT NULL DEFAULT 'pending'
        CHECK (verification_status IN ('pending','verified','rejected')),
    verified_by INTEGER REFERENCES users(id),
    verified_at TIMESTAMPTZ,
    review_note VARCHAR(500),
    submission INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (verification_status <> 'verified' OR
        (verified_at IS NOT NULL AND verified_by IS NOT NULL AND specialization IS NOT NULL
         AND qualification IS NOT NULL AND registration_number IS NOT NULL AND experience_years IS NOT NULL))
);
INSERT INTO doctor_profiles(user_id) SELECT id FROM users WHERE role='doctor';
CREATE UNIQUE INDEX verified_registration ON doctor_profiles(lower(registration_number))
    WHERE verification_status='verified';

-- Keep every grant as its own authorization period. Legacy grant times are unknown.
ALTER TABLE report_access DROP CONSTRAINT report_access_pkey,
    ADD COLUMN id SERIAL PRIMARY KEY,
    ADD COLUMN granted_at TIMESTAMPTZ,
    ADD COLUMN revoked_at TIMESTAMPTZ;
ALTER TABLE report_access ALTER COLUMN granted_at SET DEFAULT now();
ALTER TABLE report_access ADD UNIQUE(id, doctor_id, patient_id);
CREATE UNIQUE INDEX one_active_grant ON report_access(patient_id, doctor_id) WHERE revoked_at IS NULL;
CREATE INDEX doctor_grants ON report_access(doctor_id, patient_id) WHERE revoked_at IS NULL;

CREATE TABLE doctor_advice (
    id SERIAL PRIMARY KEY,
    doctor_id INTEGER NOT NULL REFERENCES users(id),
    patient_id INTEGER NOT NULL REFERENCES users(id),
    report_access_id INTEGER NOT NULL,
    reading_id INTEGER REFERENCES glucose_readings(id) ON DELETE SET NULL,
    title VARCHAR(140) NOT NULL,
    description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 5000),
    observation VARCHAR(2000),
    category TEXT NOT NULL CHECK (category IN ('General health','Diet and nutrition',
        'Physical activity','Lifestyle','Glucose monitoring','Follow-up consultation','Medication-related guidance')),
    priority TEXT NOT NULL CHECK (priority IN ('NORMAL','IMPORTANT','URGENT')),
    status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING','READ','ACKNOWLEDGED','COMPLETED','ARCHIVED')),
    follow_up_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY(report_access_id, doctor_id, patient_id)
        REFERENCES report_access(id, doctor_id, patient_id)
);
CREATE INDEX advice_patient ON doctor_advice(patient_id, updated_at DESC);
CREATE INDEX advice_grant ON doctor_advice(report_access_id, updated_at DESC);
CREATE INDEX advice_follow_up ON doctor_advice(patient_id, follow_up_date) WHERE follow_up_date IS NOT NULL;

CREATE TABLE advice_responses (
    id SERIAL PRIMARY KEY,
    advice_id INTEGER NOT NULL REFERENCES doctor_advice(id),
    sender_id INTEGER NOT NULL REFERENCES users(id),
    message VARCHAR(3000) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX responses_thread ON advice_responses(advice_id, id);

CREATE TABLE advice_revisions (
    id SERIAL PRIMARY KEY,
    advice_id INTEGER NOT NULL REFERENCES doctor_advice(id),
    previous_content JSONB NOT NULL,
    updated_by INTEGER NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX revisions_timeline ON advice_revisions(advice_id, id);

CREATE TABLE notifications (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    type TEXT NOT NULL,
    reference_id INTEGER,
    is_read BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    reminder_date DATE,
    UNIQUE(user_id, type, reference_id, reminder_date)
);
CREATE INDEX inbox ON notifications(user_id, id DESC);
CREATE INDEX unread ON notifications(user_id) WHERE NOT is_read;

CREATE TABLE audit_logs (
    id SERIAL PRIMARY KEY,
    actor_id INTEGER REFERENCES users(id),
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_events ON audit_logs(resource_type, id DESC);

CREATE TABLE system_settings (
    id SERIAL PRIMARY KEY,
    setting_key TEXT UNIQUE NOT NULL,
    setting_value INTEGER NOT NULL CHECK (setting_value BETWEEN 0 AND 30),
    updated_by INTEGER REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO system_settings(setting_key,setting_value) VALUES ('follow_up_days',3);
