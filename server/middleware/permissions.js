const { check, integer, transaction } = require("../lib");

const allow = (...roles) => (req, res, next) => {
    check(roles.includes(req.user.role), "This account does not have permission.", 403);
    next();
};

function verifiedDoctor(req, res, next) {
    if (req.user.role === "doctor") {
        check(req.user.verification_status === "verified", "Doctor approval is required.", 403);
    }
    next();
}

// Keep aggregates, patient lists and individual permission checks in sync.
const grantTables = `FROM report_access a
         JOIN users p ON p.id=a.patient_id AND p.role='patient'
         JOIN users d ON d.id=a.doctor_id AND d.role='doctor'
         JOIN doctor_profiles dp ON dp.user_id=d.id`;
const grantActive = `a.revoked_at IS NULL AND p.is_active AND d.is_active
         AND dp.verification_status='verified'`;
const activeGrants = `${grantTables} WHERE ${grantActive}`;

// Hold a shared lock until the read or write commits. Revocation takes the same
// grant's write lock, so a new request cannot slip past a committed revocation.
async function grantFor(db, patientId, doctorId, grantId = null) {
    const { rows } = await db.query(
        `SELECT a.id, p.report_version ${activeGrants} AND a.patient_id=$1 AND a.doctor_id=$2
           AND ($3::int IS NULL OR a.id=$3) FOR SHARE OF a, p, d, dp`,
        [patientId, doctorId, grantId]
    );
    check(rows.length, "No active sharing permission for this patient.", 403);
    return rows[0];
}

function withPatient(req, work) {
    return transaction(async db => {
        if (req.user.role === "patient") {
            check(req.query.patientId === undefined, "Patients can only view their own records.", 403);
            return work(db, req.user.id, null, req.reportVersion);
        }
        check(req.user.role === "doctor" && req.query.patientId !== undefined, "Select an assigned patient.", 403);
        const patientId = integer(req.query.patientId);
        const grant = await grantFor(db, patientId, req.user.id);
        return work(db, patientId, grant.id, grant.report_version);
    });
}

module.exports = { allow, verifiedDoctor, grantTables, grantActive, activeGrants, grantFor, withPatient };
