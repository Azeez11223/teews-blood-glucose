const { readFileSync, readdirSync } = require("node:fs");
const path = require("node:path");
const pool = require("./db");

// The original schema is the baseline for both new and existing databases.
async function migrate(client) {
    const dir = path.join(__dirname, "migrations");
    const versions = ["001_schema.sql", ...readdirSync(dir).filter(f => f.endsWith(".sql")).sort()];
    await client.query("BEGIN");
    try {
        await client.query("SELECT pg_advisory_xact_lock(19382456)");
        await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
            version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
        const { rows } = await client.query("SELECT version FROM schema_migrations");
        for (const version of versions) {
            if (rows.some(row => row.version === version)) continue;
            const file = version === "001_schema.sql" ? path.join(__dirname, "schema.sql") : path.join(dir, version);
            await client.query(readFileSync(file, "utf8"));
            await client.query("INSERT INTO schema_migrations(version) VALUES ($1)", [version]);
        }
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    }
}

if (require.main === module) {
    pool.connect().then(async client => {
        try {
            await migrate(client);
            console.log("Database migrations up to date.");
        } finally {
            client.release();
        }
    }).catch(error => {
        console.error("Migration failed:", error.code || error.name, error.constraint || "");
        process.exitCode = 1;
    }).finally(() => pool.end());
}

module.exports = migrate;
