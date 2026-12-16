const { Queue, Worker } = require("bullmq");
const Redis = require("ioredis");
const pool = require("./db");

// One set-based insert. Using the patient as reference makes the existing
// (user_id, type, reference_id, reminder_date) constraint deduplicate retries.
async function sendReadingReminders(db) {
    const { rowCount } = await db.query(`
        INSERT INTO notifications (user_id, type, reference_id, title, message, reminder_date)
        SELECT u.id, 'daily_readings', u.id, 'Daily reading reminder',
               'Review your reading log for ' || to_char(CURRENT_DATE, 'DD Mon YYYY') || '.',
               CURRENT_DATE
        FROM users u
        WHERE u.role='patient' AND u.is_active
          AND (SELECT count(*) FROM glucose_readings r
               WHERE r.user_id=u.id AND r.reading_date=CURRENT_DATE) < 4
        ON CONFLICT DO NOTHING`);
    return rowCount;
}

async function startWorker({ url, db = pool, name = "sweety-reminders", pattern = "0 20 * * *" }) {
    if (!url) throw new Error("Missing REDIS_URL");
    const { rows } = await db.query("SELECT current_setting('TimeZone') AS zone");
    const tz = rows[0].zone;
    const connection = new Redis(url, { maxRetriesPerRequest: null });
    const onError = error => console.error("Reminder queue error:", error.code || error.name);
    connection.on("error", onError);
    const queue = new Queue(name, {
        connection,
        defaultJobOptions: {
            attempts: 3, backoff: { type: "exponential", delay: 5000 },
            removeOnComplete: 30, removeOnFail: 30,
        },
    });
    queue.on("error", onError);
    let worker;
    async function close() {
        await worker?.close();
        await queue.close();
        connection.disconnect();
    }
    try {
        await queue.upsertJobScheduler("daily-readings", { pattern, tz });
        worker = new Worker(name, () => sendReadingReminders(db), { connection });
        worker.on("error", onError);
        worker.on("failed", (_job, error) => onError(error));
        worker.on("completed", (_job, count) => console.log(`Daily reminders created: ${count}`));
        await worker.waitUntilReady();
        return { queue, worker, close, tz };
    } catch (error) {
        await close();
        throw error;
    }
}

if (require.main === module) {
    const pattern = process.env.REMINDER_CRON || "0 20 * * *";
    startWorker({ url: process.env.REDIS_URL, pattern }).then(({ close, tz }) => {
        console.log(`Daily reading reminders scheduled: ${pattern} (${tz})`);
        async function shutdown() {
            await close();
            await pool.end();
        }
        process.once("SIGINT", shutdown);
        process.once("SIGTERM", shutdown);
    }).catch(error => {
        console.error("Cannot start reminders. Check REDIS_URL, PostgreSQL and REMINDER_CRON.", error.code || error.name);
        process.exitCode = 1;
        return pool.end();
    });
}

module.exports = { startWorker, sendReadingReminders };
