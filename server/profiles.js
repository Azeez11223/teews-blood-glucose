const { check, text, integer, emailAddress, transaction, audit, notify, notifyReviewers } = require("./lib");
const { sessionToken } = require("./two-factor");

function phoneNumber(value) {
    if (value == null || value === "") return null;
    check(typeof value === "string" && value.length <= 32, "Enter a valid phone number.");
    const phone = value.replace(/[ ().-]/g, "");
    check(/^\+?\d{7,15}$/.test(phone), "Enter 7–15 digits, optionally starting with +.");
    return phone;
}

async function updateContact(req, id) {
    const self = req.user.id === id;
    const body = req.body ?? {};
    const fields = ["name", "email", "phone"];
    const allowed = self ? [...fields, "password", "credential"] : fields;
    check(fields.some(key => Object.hasOwn(body, key)) && Object.keys(body).every(key => allowed.includes(key)),
        "Only name, email and phone can be updated.");
    return transaction(async db => {
        const { rows: [user] } = await db.query(
            `SELECT id,name,email,phone,role,session_version FROM users
             WHERE id=$1 AND role IN ('patient','doctor') FOR UPDATE`, [id]);
        check(user, "Patient or doctor not found.", 404);
        if (self) check(user.session_version === req.sessionVersion, "Session no longer active.", 401);
        const name = body.name === undefined ? user.name : text(body.name, "Name", 100);
        const email = body.email === undefined ? user.email : emailAddress(body.email);
        const phone = body.phone === undefined ? user.phone : phoneNumber(body.phone);
        const changedEmail = email !== user.email;
        const review = user.role === "doctor" && name !== user.name;
        const { rows: [updated] } = await db.query(
            `UPDATE users SET name=$2,email=$3,phone=$4,session_version=session_version+$5
             WHERE id=$1 RETURNING id,name,email,role,session_version`, [id, name, email, phone, changedEmail ? 1 : 0]);
        if (changedEmail) {
            await db.query("DELETE FROM password_resets WHERE user_id=$1", [id]);
            await db.query("DELETE FROM account_two_factor WHERE user_id=$1 AND enabled_at IS NULL", [id]);
        }
        if (review) {
            // The approved name is part of the public doctor identity.
            await db.query(`UPDATE doctor_profiles SET verification_status='pending', submission=submission+1,
                verified_by=NULL, verified_at=NULL, review_note=NULL WHERE user_id=$1`, [id]);
            await notifyReviewers(db, id);
        }
        await audit(db, req.user.id, self ? "profile.updated" : "profile.admin_updated", "account", id);
        if (!self) await notify(db, id, "account", id, "Your profile was updated",
            "A Super Admin changed your profile. Review your contact details in My profile.");
        const { session_version, ...account } = updated;
        return {
            message: review ? "Profile saved. Doctor approval is pending." : "Profile updated.",
            ...(self ? { user: account } : {}),
            ...(self && changedEmail ? { token: sessionToken(id, session_version) } : {}),
        };
    });
}

function profileFields(body) {
    return [
        text(body?.specialization, "Specialization", 120),
        text(body.qualification, "Qualification", 180),
        text(body.registration_number, "Medical registration number", 80),
        integer(body.experience_years, 0, 90),
    ];
}

async function saveProfile(db, userId, fields, administrativeEdit = false) {
    const result = await db.query(
        `UPDATE doctor_profiles SET specialization=$2, qualification=$3, registration_number=$4,
         experience_years=$5, submission=submission+1, verification_status='pending',
         review_note=NULL, verified_at=NULL, verified_by=NULL
         WHERE user_id=$1 AND ($6::boolean OR verification_status <> 'verified')`, [userId, ...fields, administrativeEdit]);
    check(result.rowCount, "Approved profiles cannot be changed without a new review.", 409);
}

module.exports = { profileFields, saveProfile, updateContact };
