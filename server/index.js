
const express = require("express");
const cors = require("cors");
const pool = require("./db");
const authRoutes = require("./routes/auth");
const readingRoutes = require("./routes/readings");
const reportRoutes = require("./routes/reports");
const sharingRoutes = require("./routes/sharing");
const auth = require("./middleware/authMiddleware");
const createReportCache = require("./report-cache");

const app = express();
// The bundled nginx proxy replaces X-Forwarded-For with the actual peer IP.
if (process.env.TRUST_PROXY_HOPS === "1") app.set("trust proxy", 1);

const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors({
    origin: process.env.CLIENT_ORIGIN || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
    exposedHeaders: ["Content-Disposition"],
}));
app.use(express.json({ limit: "64kb" }));
app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});
app.get("/api/session", auth, (req, res) => res.json({ user: req.user }));

// Authentication routes
app.use("/api/auth", authRoutes);
app.use("/api/auth/password-reset", require("./routes/password-reset"));
app.use("/api/security/2fa", require("./routes/security"));

//Glucose Reading routes
app.use("/api/readings", readingRoutes);

// Reports routes
app.use("/api/reports", reportRoutes);
app.use("/api/sharing", sharingRoutes);
app.use("/api/chats", require("./routes/chats"));
app.use("/api/advice", require("./routes/advice"));
app.use("/api/notifications", require("./routes/notifications"));
app.use("/api/doctor-profile", require("./routes/profile"));
app.use("/api/profile", require("./routes/contact"));
app.use("/api/profile/medical", require("./routes/medical"));
app.use("/api/admin", require("./routes/admin"));

// Test API
app.get("/", (req, res) => {
    res.send("Welcome to Sweety Blood Glucose Tracker API");
});

// Test PostgreSQL connection
app.get("/db-test", async (req, res) => {
    try {
        const result = await pool.query("SELECT NOW()");

        res.json({
            message: "PostgreSQL connected successfully!",
            time: result.rows[0].now
        });
    } catch (error) {
        console.error("Database connection error:", error.code);
        res.status(500).json({
            message: "Database connection failed"
        });
    }
});

app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.publicStatus) return res.status(error.publicStatus).json({ message: error.message });
    if (error.code === "23505") return res.status(409).json({ message: "That record already exists." });
    if (error.type === "entity.too.large") return res.status(413).json({ message: "Request too large." });
    if (error.type === "entity.parse.failed") {
        return res.status(400).json({ message: "Invalid JSON." });
    }
    console.error("Request failed:", error.code || error.name);
    res.status(500).json({ message: "Unable to complete your request. Please try again." });
});

if (require.main === module) {
    if (!process.env.JWT_SECRET) {
        throw new Error("Set JWT_SECRET in server/.env before starting the API.");
    }
    if (process.env.NODE_ENV === "production" && Buffer.byteLength(process.env.JWT_SECRET) < 32) {
        throw new Error("Set a random JWT_SECRET of at least 32 bytes in production.");
    }
    app.locals.mailer = require("./mail")();
    if (process.env.REDIS_URL) app.locals.reportCache = createReportCache(process.env.REDIS_URL);
    app.listen(PORT, (error) => {
        if (error) {
            console.error(error.code === "EADDRINUSE"
                ? `Port ${PORT} is in use. Run npm run dev from the project root to choose a free port.`
                : error.message);
            process.exitCode = 1;
            return;
        }
        console.log(`Sweety API: http://localhost:${PORT}/api`);
    });
}

module.exports = app;
