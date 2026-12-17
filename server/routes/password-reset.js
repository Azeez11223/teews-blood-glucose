const express = require("express");
const { createHash, createHmac, randomBytes, randomInt } = require("node:crypto");
const bcrypt = require("bcrypt");
const { rateLimit } = require("express-rate-limit");
const pool = require("../db");
const { audit, check, emailAddress, transaction, validatePassword } = require("../lib");

const router = express.Router();
const eligible = `u.is_active AND u.role IN ('patient','doctor')
    AND u.password_hash IS NOT NULL AND u.google_sub IS NULL`;
const current = `${eligible} AND r.user_id=u.id AND r.session_version=u.session_version
    AND r.expires_at > clock_timestamp()`;
const hash = value => createHash("sha256").update(value).digest();
// A database dump alone must not allow enumeration of the six-digit code.
const codeHash = (email, code) => createHmac("sha256", process.env.JWT_SECRET)
    .update(`password-reset:${email}:${code}`).digest();

const limits = {
    windowMs: 15 * 60 * 1000, standardHeaders: "draft-7", legacyHeaders: false,
    message: { message: "Too many password reset attempts. Please try again later." },
};
router.use(rateLimit({ ...limits, limit: 40 }));

async function deliver(mailer, email, code, userId, digest) {
    try {
        await mailer.sendMail({
            to: { address: email },
            subject: "Reset your Sweety password",
            text: `Your Sweety password reset code is ${code}.\n\nIt expires in 10 minutes. ` +
                "Do not share it with anyone. If you didn't request a password reset, ignore this email.",
        });
    } catch {
        // Never log transport errors: they can include recipients, credentials or message content.
        console.error("Password reset email delivery failed. Check SMTP settings.");
        await pool.query("DELETE FROM password_resets WHERE user_id=$1 AND code_hash=$2", [userId, digest]);
    }
}

function readEmail(req, res, next) {
    req.resetEmail = emailAddress(req.body?.email);
    next();
}
const perAddress = rateLimit({ ...limits, limit: 4, keyGenerator: req => hash(req.resetEmail).toString("hex") });
router.post("/request", rateLimit({ ...limits, limit: 15 }), readEmail, perAddress, async (req, res) => {
    const mailer = req.app.locals.mailer;
    check(mailer, "Password reset email is not configured. Please contact support.", 503);
    const email = req.resetEmail;
    const code = randomInt(1000000).toString().padStart(6, "0");
    const digest = codeHash(email, code);
    const { rows } = await pool.query(`
        INSERT INTO password_resets(user_id,session_version,code_hash,expires_at)
        SELECT u.id,u.session_version,$2,now()+interval '10 minutes'
        FROM users u WHERE u.email=$1 AND ${eligible}
        ON CONFLICT (user_id) DO UPDATE SET session_version=EXCLUDED.session_version,
            requested_at=now(), expires_at=EXCLUDED.expires_at, attempts=0,
            code_hash=EXCLUDED.code_hash, token_hash=NULL
        WHERE password_resets.requested_at <= now()-interval '1 minute'
        RETURNING user_id`, [email, digest]);

    // Neither the response nor its latency should depend on SMTP delivery.
    res.status(202).json({ message: "If this email belongs to an eligible account, a reset code will be sent." });
    if (rows.length) await deliver(mailer, email, code, rows[0].user_id, digest);
});

router.post("/verify", async (req, res) => {
    const email = emailAddress(req.body?.email);
    const code = req.body?.code;
    check(typeof code === "string" && /^\d{6}$/.test(code), "Enter the six-digit code from your email.");
    const token = randomBytes(32).toString("hex");
    // A single UPDATE counts failures and consumes a matching code atomically.
    const { rows } = await pool.query(`
        UPDATE password_resets r SET attempts=attempts+1,
            code_hash=CASE WHEN code_hash=$2 THEN NULL ELSE code_hash END,
            token_hash=CASE WHEN code_hash=$2 THEN $3::bytea END,
            expires_at=CASE WHEN code_hash=$2 THEN now()+interval '5 minutes' ELSE expires_at END
        FROM users u WHERE u.email=$1 AND ${current} AND attempts<5 AND code_hash IS NOT NULL
        RETURNING token_hash IS NOT NULL AS verified`, [email, codeHash(email, code), hash(token)]);
    check(rows[0]?.verified, "Invalid or expired code. Try again or request a new code.");
    res.json({ resetToken: token });
});

router.post("/complete", async (req, res) => {
    const { resetToken, password, confirmPassword } = req.body ?? {};
    const invalid = "Reset expired or already used. Request a new code.";
    check(typeof resetToken === "string" && /^[a-f0-9]{64}$/.test(resetToken), invalid);
    validatePassword(password);
    check(password === confirmPassword, "Passwords do not match.");
    await transaction(async db => {
        const { rows } = await db.query(`
            SELECT u.id FROM users u JOIN password_resets r ON r.user_id=u.id
            WHERE r.token_hash=$1 AND ${current} FOR UPDATE OF u,r`, [hash(resetToken)]);
        check(rows.length, invalid);
        const { id } = rows[0];
        const passwordHash = await bcrypt.hash(password, 10);
        await db.query("UPDATE users SET password_hash=$1, session_version=session_version+1 WHERE id=$2",
            [passwordHash, id]);
        await db.query("DELETE FROM password_resets WHERE user_id=$1", [id]);
        // A pending setup belongs to the old session. Keep enrolled authenticators intact.
        await db.query("DELETE FROM account_two_factor WHERE user_id=$1 AND enabled_at IS NULL", [id]);
        await audit(db, id, "account.password_reset", "account", id);
    });
    res.json({ message: "Password reset. Sign in with your new password." });
});

module.exports = router;
