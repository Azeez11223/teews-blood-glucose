-- Existing readings and new patient-entered readings are not seeded samples.
ALTER TABLE glucose_readings ADD COLUMN is_sample BOOLEAN NOT NULL DEFAULT false;
