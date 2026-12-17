const express = require("express");
const { rateLimit } = require("express-rate-limit");
const auth = require("../middleware/authMiddleware");
const confirmIdentity = require("../middleware/confirmIdentity");
const { allow } = require("../middleware/permissions");
const { emailAddress } = require("../lib");
const { updateContact } = require("../profiles");

const router = express.Router();
router.patch("/", auth, allow("patient", "doctor"), rateLimit({
    windowMs: 5 * 60 * 1000, limit: 6, skipSuccessfulRequests: true,
    keyGenerator: req => String(req.user.id),
    standardHeaders: "draft-7", legacyHeaders: false,
    message: { message: "Too many attempts. Try again in 5 minutes." },
}), (req, res, next) => {
    if (req.body?.email !== undefined && emailAddress(req.body.email) !== req.user.email) {
        return confirmIdentity(req, res, next);
    }
    next();
}, async (req, res) => {
    res.json(await updateContact(req, req.user.id));
});

module.exports = router;
