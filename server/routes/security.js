const express = require("express");
const bcrypt = require("bcrypt");
const { rateLimit } = require("express-rate-limit");
const { TOTP } = require("otpauth");
const QRCode = require("qrcode");
const auth = require("../middleware/authMiddleware");
const { verifyGoogle } = require("../google");
const { sessionToken, encrypt, recoverySet, withFactor, consumeCode } = require("../two-factor");
const { check, audit } = require("../lib");
const pool = require("../db");

const router = express.Router();
router.use(auth);

router.get("/", async (req, res) => {
    const { rows } = await pool.query(`SELECT u.google_sub IS NOT NULL AS google,
        f.enabled_at IS NOT NULL AS enabled, COALESCE(cardinality(f.recovery_hashes),0) AS remaining
        FROM users u LEFT JOIN account_two_factor f ON f.user_id=u.id WHERE u.id=$1`, [req.user.id]);
    res.json({ ...rows[0], recentRecovery: req.recentRecovery });
});

router.use(rateLimit({
    windowMs: 5 * 60 * 1000, limit: 6, skipSuccessfulRequests: true,
    keyGenerator: req => String(req.user.id),
    standardHeaders: "draft-7", legacyHeaders: false,
    message: { message: "Too many attempts. Try again in 5 minutes." },
}));

async function confirmIdentity(req, res, next) {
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
}

router.post("/setup", confirmIdentity, async (req, res) => {
    const { id, email } = req.user;
    const otp = new TOTP({ issuer: "Sweety", label: email });
    const secret = otp.secret.base32;
    const qr = await QRCode.toDataURL(otp.toString(), { width: 280 });
    await withFactor(id, req.sessionVersion, async (db, factor) => {
        check(!factor?.enabled_at, "Two-factor authentication is already enabled.", 409);
        await db.query(`INSERT INTO account_two_factor(user_id, encrypted_secret, setup_expires_at)
            VALUES ($1,$2,now()+interval '10 minutes')
            ON CONFLICT (user_id) DO UPDATE SET encrypted_secret=EXCLUDED.encrypted_secret,
                setup_expires_at=EXCLUDED.setup_expires_at`, [id, encrypt(id, secret)]);
    });
    res.json({ secret, qr });
});

// Rotate sessions on security changes. Only this browser receives the replacement token.
async function change(req, action) {
    const { id } = req.user;
    return withFactor(id, req.sessionVersion, async (db, factor) => {
        if (action === "enable") {
            check(factor?.pending, "Setup expired or already completed. Start again.", 409);
        } else {
            check(factor?.enabled_at, "Two-factor authentication is not enabled.", 409);
        }
        // A just-used recovery code also lets a user with a lost phone reset their factor.
        if (!(action === "disable" && req.recentRecovery)) {
            await consumeCode(db, factor, req.body?.code);
        }
        let recoveryCodes;
        if (action === "disable") {
            await db.query("DELETE FROM account_two_factor WHERE user_id=$1", [id]);
        } else {
            const { codes, hashes } = recoverySet();
            recoveryCodes = codes;
            await db.query(`UPDATE account_two_factor SET enabled_at=COALESCE(enabled_at,now()),
                setup_expires_at=NULL, recovery_hashes=$2 WHERE user_id=$1`, [id, hashes]);
        }
        const { rows } = await db.query(`UPDATE users SET session_version=session_version+1
            WHERE id=$1 RETURNING session_version`, [id]);
        await audit(db, id, `two_factor.${action}`, "account", id);
        return { token: sessionToken(id, rows[0].session_version), recoveryCodes };
    });
}

router.post("/enable", async (req, res) => res.json(await change(req, "enable")));
router.post("/disable", confirmIdentity, async (req, res) => res.json(await change(req, "disable")));
router.post("/regenerate", confirmIdentity, async (req, res) => res.json(await change(req, "regenerate")));

module.exports = router;
