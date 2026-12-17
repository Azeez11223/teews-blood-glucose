const bcrypt = require("bcrypt");
const { verifyGoogle } = require("../google");
const { check } = require("../lib");
const pool = require("../db");

module.exports = async function confirmIdentity(req, res, next) {
    const { password, credential } = req.body ?? {};
    const { rows } = await pool.query("SELECT password_hash, google_sub FROM users WHERE id=$1", [req.user.id]);
    if (rows[0].google_sub) {
        const identity = await verifyGoogle(credential);
        check(identity.sub === rows[0].google_sub, "Choose the Google account you used to sign in.", 403);
    } else {
        check(typeof password === "string" && Buffer.byteLength(password) <= 72 &&
            await bcrypt.compare(password, rows[0].password_hash), "Incorrect current password.", 403);
    }
    next();
};
