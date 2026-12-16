
const pool = require("./db");
const bcrypt = require("bcrypt");
const { accountFields, audit, transaction } = require("./lib");

const userEmail = (process.env.DEMO_EMAIL || process.argv[2])?.trim().toLowerCase();
const userPassword = process.env.DEMO_PASSWORD || process.argv[3];

const seedData = async () => {
    try {
        if (!userEmail || !userPassword) {
            console.log("Set DEMO_EMAIL and DEMO_PASSWORD for a synthetic patient account.");
            return;
        }
        accountFields({ name: "Demo User", email: userEmail, password: userPassword });

        // Check whether the demo user already exists
        let userResult = await pool.query(
            "SELECT id, password_hash, role, is_active FROM users WHERE email = $1",
            [userEmail]
        );

        let userId;

        if (userResult.rows.length === 0) {
            const hashedPassword = await bcrypt.hash(userPassword, 10);

            userId = await transaction(async db => {
                const { rows } = await db.query(
                    `INSERT INTO users (name, email, password_hash)
                     VALUES ($1, $2, $3) RETURNING id`,
                    ["Demo User", userEmail, hashedPassword]
                );
                await audit(db, rows[0].id, "role.assigned.patient", "account", rows[0].id);
                return rows[0].id;
            });
            console.log("Demo user created successfully!");
        } else {
            if (userResult.rows[0].role !== "patient" || !userResult.rows[0].is_active) {
                throw new Error("Sample readings require an active patient account.");
            }
            if (!userResult.rows[0].password_hash || !await bcrypt.compare(userPassword, userResult.rows[0].password_hash)) {
                throw new Error("This email belongs to an existing account with a different password.");
            }
            userId = userResult.rows[0].id;
            console.log("Demo user already exists.");
        }

        // Sample glucose readings
        const readings = [
            { daysAgo: 0, slot: "Morning fasting", value: 110 },
            { daysAgo: 0, slot: "After breakfast", value: 145 },
            { daysAgo: 1, slot: "Morning fasting", value: 105 },
            { daysAgo: 2, slot: "After dinner", value: 130 }
        ];

        for (const reading of readings) {
            await pool.query(
                `INSERT INTO glucose_readings
                    (user_id, reading_date, slot, glucose_value, is_sample)
                 VALUES ($1, CURRENT_DATE - $2::INTEGER, $3, $4, true)
                 ON CONFLICT (user_id, reading_date, slot)
                 DO NOTHING`,
                [userId, reading.daysAgo, reading.slot, reading.value]
            );
        }

        console.log("Sample glucose readings inserted successfully!");

    } catch (error) {
        console.error("Seed error:", error.code || error.message);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
};

seedData();
