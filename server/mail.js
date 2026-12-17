const nodemailer = require("nodemailer");

function createMailer(env = process.env) {
    const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASS: pass, SMTP_FROM: from } = env;
    const port = Number(env.SMTP_PORT || 587);
    if (!host || !user || !pass || !Number.isInteger(port) || port < 1 || port > 65535) return null;
    return nodemailer.createTransport({
        host, port, secure: port === 465, requireTLS: true,
        auth: { user, pass },
        connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 30000,
        disableFileAccess: true, disableUrlAccess: true,
    }, { from: from || user });
}

module.exports = createMailer;
