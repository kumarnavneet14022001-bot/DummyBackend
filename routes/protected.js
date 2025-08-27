const express = require("express");
const { authenticateToken } = require("../middleware/auth");

const router = express.Router();

// Apply authentication middleware to all routes in this file
router.use(authenticateToken);

// Protected route example
router.get("/dashboard", (req, res) => {
  res.json({
    message: "Welcome to your dashboard!",
    user: {
      id: req.user._id,
      username: req.user.username,
      email: req.user.email,
    },
    timestamp: new Date().toISOString(),
  });
});

// Another protected route example
router.get("/profile", (req, res) => {
  res.json({
    message: "User profile data",
    user: {
      id: req.user._id,
      username: req.user.username,
      email: req.user.email,
      lastLogin: req.user.lastLogin,
      createdAt: req.user.createdAt,
      updatedAt: req.user.updatedAt,
    },
  });
});

// Example of a protected POST route
router.post("/update-profile", (req, res) => {
  // In a real application, you would validate and update the user's profile here
  res.json({
    message: "Profile update endpoint (implementation needed)",
    userId: req.user._id,
    receivedData: req.body,
  });
});

module.exports = router;
