
const jwt = require("jsonwebtoken");
const pool = require("../db");
const { patientCode } = require("../lib");

const authMiddleware = async (req, res, next) => {
    let decoded;
    try {
        // Get token from request header
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            return res.status(401).json({
                message: "Access denied. Please login first."
            });
        }

        const token = authHeader.split(" ")[1];

        // Verify token
        decoded = jwt.verify(
            token,
            process.env.JWT_SECRET,
            { algorithms: ["HS256"] }
        );

    } catch (error) {
        return res.status(401).json({
            message: "Invalid or expired token"
        });
    }

    // Resolve permissions from the account, never from a browser-selected role.
    const { rows } = await pool.query(
        `SELECT u.id, u.name, u.email, u.phone, u.google_sub IS NOT NULL AS google,
                u.role, u.doctor_code, u.report_version, p.verification_status
         FROM users u LEFT JOIN doctor_profiles p ON p.user_id=u.id
         WHERE u.id=$1 AND u.is_active AND u.session_version=$2`,
        [decoded.id, decoded.sv ?? 0]
    );
    if (!rows.length) return res.status(401).json({ message: "Session no longer active." });
    const { report_version, ...user } = rows[0];
    if (user.role === "patient") user.patient_code = patientCode(user.id);
    req.user = user;
    req.sessionVersion = decoded.sv ?? 0;
    req.recentRecovery = decoded.recovered === true && Date.now() / 1000 - decoded.iat < 300;
    req.reportVersion = report_version;
    next();
};

module.exports = authMiddleware;
