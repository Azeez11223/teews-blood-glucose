const express = require("express");
const auth = require("../middleware/authMiddleware");
const { allow } = require("../middleware/permissions");
const { saveProfile, profileFields } = require("../profiles");
const { transaction, notifyReviewers, audit } = require("../lib");
const pool = require("../db");
const router = express.Router();

router.use(auth, allow("doctor"));
router.get("/", async (req, res) => {
    const { rows } = await pool.query("SELECT * FROM doctor_profiles WHERE user_id=$1", [req.user.id]);
    res.json({ profile: rows[0], doctorCode: req.user.doctor_code });
});

router.put("/", async (req, res) => {
    const details = profileFields(req.body);
    await transaction(async db => {
        await saveProfile(db, req.user.id, details);
        await audit(db, req.user.id, "verification.submitted", "verification", req.user.id);
        await notifyReviewers(db, req.user.id);
    });
    res.json({ message: "Profile submitted for review." });
});

module.exports = router;
