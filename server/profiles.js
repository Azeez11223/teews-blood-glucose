const { check, text, integer } = require("./lib");

function profileFields(body) {
    return [
        text(body?.specialization, "Specialization", 120),
        text(body.qualification, "Qualification", 180),
        text(body.registration_number, "Medical registration number", 80),
        integer(body.experience_years, 0, 90),
    ];
}

async function saveProfile(db, userId, fields) {
    const result = await db.query(
        `UPDATE doctor_profiles SET specialization=$2, qualification=$3, registration_number=$4,
         experience_years=$5, submission=submission+1, verification_status='pending',
         review_note=NULL, verified_at=NULL, verified_by=NULL
         WHERE user_id=$1 AND verification_status <> 'verified'`, [userId, ...fields]);
    check(result.rowCount, "Approved profiles cannot be changed without a new review.", 409);
}

module.exports = { profileFields, saveProfile };
