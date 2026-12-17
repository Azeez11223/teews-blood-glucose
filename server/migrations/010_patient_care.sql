-- Pending requests are never grants. Only report_access authorizes medical reads.
CREATE TABLE connection_requests (
    id SERIAL PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES users(id),
    doctor_id INTEGER NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','approved','declined','cancelled','code')),
    resolved_at TIMESTAMPTZ,
    CHECK ((status='pending') = (resolved_at IS NULL)),
    CHECK (patient_id <> doctor_id)
);
CREATE UNIQUE INDEX pending_connection ON connection_requests(patient_id,doctor_id) WHERE status='pending';
CREATE INDEX incoming_connections ON connection_requests(doctor_id,id) WHERE status='pending';

CREATE TABLE patient_profiles (
    patient_id INTEGER PRIMARY KEY REFERENCES users(id),
    blood_group TEXT CHECK (blood_group IN ('A+','A-','B+','B-','AB+','AB-','O+','O-')),
    height_cm NUMERIC(4,1) CHECK (height_cm BETWEEN 20 AND 300),
    weight_kg NUMERIC(4,1) CHECK (weight_kg BETWEEN 0.1 AND 700),
    medical_conditions VARCHAR(2000)
);

CREATE TABLE consultation_reports (
    id SERIAL PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES users(id),
    title VARCHAR(120) NOT NULL,
    consultation_date DATE,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    file_type TEXT NOT NULL CHECK (file_type IN ('pdf','jpg','png')),
    content BYTEA NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 5242880)
);
CREATE INDEX consultation_owner ON consultation_reports(patient_id,id);
