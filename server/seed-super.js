const bcrypt = require("bcrypt");
const pool = require("./db");
const { check, accountFields, transaction, audit } = require("./lib");

async function seedSuper(env) {
    const { name, email, password } = accountFields({
        name: env.SUPER_ADMIN_NAME,
        email: env.SUPER_ADMIN_EMAIL,
        password: env.SUPER_ADMIN_PASSWORD,
    }, true);
    const hash = await bcrypt.hash(password, 12);
    await transaction(async db => {
        await db.query("SELECT pg_advisory_xact_lock(19382457)");
        const existing = await db.query("SELECT 1 FROM users WHERE role='super_admin'");
        check(!existing.rowCount, "A Super Admin already exists.");
        const { rows } = await db.query(`INSERT INTO users(name,email,password_hash,role)
            VALUES($1,$2,$3,'super_admin') RETURNING id`, [name, email, hash]);
        await audit(db, rows[0].id, "role.assigned.super_admin", "account", rows[0].id);
    });
}

if (require.main === module) {
    seedSuper(process.env)
        .then(() => console.log("Initial Super Admin created. Remove the seed credentials."))
        .catch(error => {
            console.error(error.publicStatus ? error.message : "Cannot seed Super Admin. Check migrations and email uniqueness.");
            process.exitCode = 1;
        }).finally(() => pool.end());
}

module.exports = seedSuper;
