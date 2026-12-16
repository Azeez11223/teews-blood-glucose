const { OAuth2Client } = require("google-auth-library");
const { check } = require("./lib");

const client = new OAuth2Client();

function clientId() {
    const value = process.env.GOOGLE_CLIENT_ID?.trim();
    return /^[\w-]+\.apps\.googleusercontent\.com$/.test(value) ? value : null;
}

async function verifyGoogle(credential) {
    const audience = clientId();
    check(audience, "Google sign-in is not configured.", 503);
    check(typeof credential === "string" && credential.length > 0 && credential.length <= 8192,
        "A Google sign-in credential is required.");
    let claims;
    try {
        const ticket = await client.verifyIdToken({ idToken: credential, audience });
        claims = ticket.getPayload();
    } catch {
        // Verification errors can contain the entire credential.
        check(false, "Could not verify Google sign-in. Please try again.", 403);
    }
    const now = Date.now() / 1000;
    check(claims?.exp > now && claims.iat >= now - 600 &&
        typeof claims.sub === "string" && claims.sub.length > 0 && claims.sub.length <= 255,
        "Google sign-in expired. Please try again.", 403);
    check(claims.email_verified === true && typeof claims.email === "string",
        "Choose a Google account with a verified email address.", 403);
    const email = claims.email.trim().toLowerCase();
    check(email.length <= 150 && !email.includes("\0") && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
        "Choose a Google account with a valid email address.", 403);
    return { sub: claims.sub, email, name: claims.name?.trim().slice(0, 100) || "" };
}

module.exports = { clientId, verifyGoogle };
