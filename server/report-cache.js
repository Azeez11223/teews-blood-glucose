const Redis = require("ioredis");
const { once } = require("node:events");

const ttlSeconds = 300;
const key = version => `sweety:reports:v1:${version}`;

function createReportCache(url) {
    // Report requests must never queue behind an unavailable Redis server.
    const redis = new Redis(url, {
        enableOfflineQueue: false,
        maxRetriesPerRequest: 0,
        connectTimeout: 1500,
        commandTimeout: 400,
        retryStrategy: attempt => Math.min(attempt * 500, 15000),
    });
    let unavailable = false;
    redis.on("error", () => {
        if (!unavailable) console.warn("Report cache unavailable; using PostgreSQL.");
        unavailable = true;
    });
    redis.on("ready", () => { unavailable = false; });

    return {
        async ready() {
            if (redis.status !== "ready") await once(redis, "ready", { signal: AbortSignal.timeout(5000) });
        },
        async get(version, range) {
            if (redis.status !== "ready") return undefined;
            try {
                const json = await redis.hget(key(version), range);
                if (json === null) return null;
                const report = JSON.parse(json);
                return report.summary && Array.isArray(report.readings) ? report : null;
            } catch {
                return undefined;
            }
        },
        async put(version, range, report) {
            const bucket = key(version);
            // A fixed expiry also bounds the lifetime of late writes after invalidation.
            await redis.multi()
                .hset(bucket, range, JSON.stringify(report))
                .expire(bucket, ttlSeconds, "NX")
                .exec().catch(() => {});
        },
        async clear(version) {
            // Even if this fails, PostgreSQL has already rotated the version.
            await redis.unlink(key(version)).catch(() => {});
        },
        close() { redis.disconnect(); },
    };
}

module.exports = createReportCache;
