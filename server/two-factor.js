const { createCipheriv, createDecipheriv, createHash, randomBytes } = require("node:crypto");
const { TOTP } = require("otpauth");
const jwt = require("jsonwebtoken");
const { check, transaction, audit } = require("./lib");

function sessionToken(id, sv, recovered = false) {
    return jwt.sign({ id, sv, recovered }, process.env.JWT_SECRET, { expiresIn: "1d" });
}

function key() {
    check(/^[0-9a-f]{64}$/i.test(process.env.TWO_FACTOR_KEY || ""),
        "Two-factor authentication needs a server encryption key.", 503);
    return Buffer.from(process.env.TWO_FACTOR_KEY, "hex");
}

function encrypt(userId, secret) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key(), iv);
    cipher.setAAD(Buffer.from(`totp:${userId}`));
    const body = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

function decrypt({ user_id, encrypted_secret: data }) {
    const cipher = createDecipheriv("aes-256-gcm", key(), data.subarray(0, 12));
    cipher.setAAD(Buffer.from(`totp:${user_id}`));
    cipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString("utf8");
}

function recoveryHash(code) {
    return createHash("sha256").update(code).digest("hex");
}

function recoverySet() {
    const raw = Array.from({ length: 8 }, () => randomBytes(10).toString("hex"));
    return {
        codes: raw.map(code => code.toUpperCase().match(/.{4}/g).join("-")),
        hashes: raw.map(recoveryHash),
    };
}

// Serialize setup, session changes and code consumption for the same account.
function withFactor(id, version, work) {
    return transaction(async db => {
        const user = await db.query(`SELECT id FROM users
            WHERE id=$1 AND is_active AND session_version=$2 FOR UPDATE`, [id, version]);
        check(user.rowCount, "Session expired. Sign in again.", 401);
        const { rows } = await db.query(`SELECT *, setup_expires_at > now() AS pending
            FROM account_two_factor WHERE user_id=$1`, [id]);
        return work(db, rows[0]);
    });
}

async function consumeCode(db, factor, input) {
    const code = typeof input === "string" ? input.trim().toLowerCase().replaceAll("-", "") : "";
    const invalid = "Invalid or already used code. Try a new code.";
    if (factor.enabled_at && /^[a-f0-9]{20}$/.test(code)) {
        const hash = recoveryHash(code);
        check(factor.recovery_hashes.includes(hash), invalid, 400);
        await db.query(`UPDATE account_two_factor SET recovery_hashes=array_remove(recovery_hashes,$2)
            WHERE user_id=$1`, [factor.user_id, hash]);
        await audit(db, factor.user_id, "two_factor.recovery_used", "account", factor.user_id);
        return true;
    }
    check(/^\d{6}$/.test(code), invalid);
    const otp = new TOTP({ secret: decrypt(factor) });
    const timestamp = Date.now();
    const delta = otp.validate({ token: code, timestamp, window: 1 });
    const step = otp.counter({ timestamp }) + delta;
    check(delta !== null && step > (factor.last_step ?? -1), invalid);
    await db.query("UPDATE account_two_factor SET last_step=$2 WHERE user_id=$1", [factor.user_id, step]);
    return false;
}

module.exports = { sessionToken, encrypt, recoverySet, withFactor, consumeCode };
