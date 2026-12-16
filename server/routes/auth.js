const express = require("express");
const { randomBytes } = require("node:crypto");
const bcrypt = require("bcrypt");
const { sessionToken, withFactor, consumeCode } = require("../two-factor");
const pool = require("../db");
const { rateLimit } = require("express-rate-limit");
const { accountFields, transaction, audit, notifyReviewers, check, text } = require("../lib");
const { clientId, verifyGoogle } = require("../google");
const { profileFields, saveProfile } = require("../profiles");

const router = express.Router();

const loginLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 15, skipSuccessfulRequests: true,
    standardHeaders: "draft-7", legacyHeaders: false,
    message: { message: "Too many failed sign-ins. Try again in 15 minutes." },
});

async function createAccount({ name, email, role, hash = null, googleSub = null, details }) {
    check(["patient", "doctor"].includes(role), "Choose Patient or Doctor.");
    const code = role === "doctor" ? randomBytes(6).toString("hex").toUpperCase() : null;
    return transaction(async db => {
        const { rows } = await db.query(
            `INSERT INTO users (name, email, password_hash, role, doctor_code, google_sub)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (email) DO NOTHING RETURNING id, name, email, role`,
            [name, email, hash, role, code, googleSub]
        );
        check(rows.length, "Email already registered.", 409);
        const { id } = rows[0];
        if (role === "doctor") {
            await db.query("INSERT INTO doctor_profiles(user_id) VALUES($1)", [id]);
            if (details) await saveProfile(db, id, details);
            await notifyReviewers(db, id);
        }
        await audit(db, id, `role.assigned.${role}`, "account", id);
        return rows[0];
    });
}

router.post("/register", async (req, res) => {
    const { role = "patient", profile } = req.body ?? {};
    const { name, email, password } = accountFields(req.body);
    const details = role === "doctor" && profile ? profileFields(profile) : null;
    const hash = await bcrypt.hash(password, 10);
    const user = await createAccount({ name, email, role, hash, details });
    res.status(201).json({ message: "Registration successful", user });
});

const codeLimit = rateLimit({
    windowMs: 5 * 60 * 1000, limit: 6, skipSuccessfulRequests: true,
    keyGenerator: req => String(req.account.id),
    standardHeaders: "draft-7", legacyHeaders: false,
    message: { message: "Too many code attempts. Try again in 5 minutes." },
});

const accountQuery = `SELECT id, name, email, password_hash, role, is_active, session_version,
    EXISTS(SELECT 1 FROM account_two_factor WHERE user_id=users.id AND enabled_at IS NOT NULL) AS two_factor
    FROM users`;

async function verifyPassword(req, res, next) {
    const { email, password } = req.body ?? {};
    const address = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (!address || address.includes("\0") || address.length > 150 ||
        typeof password !== "string" || !password || Buffer.byteLength(password) > 72) {
        return res.status(400).json({ message: "Please enter your email and password." });
    }

    const { rows } = await pool.query(`${accountQuery} WHERE email=$1`, [address]);
    const account = rows[0];
    if (!account?.password_hash || !(await bcrypt.compare(password, account.password_hash))) {
        return res.status(401).json({ message: "Invalid email or password." });
    }
    req.account = account;
    next();
}

router.get("/google/config", (req, res) => res.json({ clientId: clientId() }));

async function googleAccount(req, res, next) {
    const { credential, role, name } = req.body ?? {};
    const identity = await verifyGoogle(credential);
    const find = async () => (await pool.query(`${accountQuery} WHERE google_sub=$1`, [identity.sub])).rows[0];
    let account = await find();
    if (!account) {
        // Never link or grant access to an existing account based on email alone.
        const existing = await pool.query("SELECT 1 FROM users WHERE email=$1", [identity.email]);
        check(!existing.rowCount, "This email is already registered. Use your original sign-in method.", 409);
        if (role === undefined) {
            return res.json({ needsRegistration: true, name: identity.name, email: identity.email });
        }
        await createAccount({
            name: text(name ?? identity.name, "Name", 100), email: identity.email, googleSub: identity.sub, role,
        });
        account = await find();
    }
    req.account = account;
    next();
}

async function signIn(req, res) {
    const { id, name, email, role, session_version, two_factor } = req.account;
    check(req.account.is_active, "This account is inactive.", 403);
    if (two_factor && req.body.code === undefined) return res.json({ requiresTwoFactor: true });
    const recovered = two_factor && await withFactor(id, session_version, (db, factor) => {
        check(factor?.enabled_at, "Sign in again.", 401);
        return consumeCode(db, factor, req.body.code);
    });
    res.json({ token: sessionToken(id, session_version, recovered), user: { id, name, email, role } });
}

router.post("/login", loginLimit, verifyPassword, codeLimit, signIn);
router.post("/google", loginLimit, googleAccount, codeLimit, signIn);

module.exports = router;
