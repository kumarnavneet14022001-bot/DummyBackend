const express = require("express");
const mongoose = require("mongoose");
const cookieParser = require("cookie-parser");
const cors = require("cors");
require("dotenv").config();

const authRoutes = require("./routes/auth");
const protectedRoutes = require("./routes/protected");
const serviceRoutes = require("./routes/service");

const app = express();

// CORS configuration - SINGLE configuration only
app.use(
  cors({
    origin:
      process.env.NODE_ENV === "production"
        ? "your-frontend-domain.com"
        : "http://localhost:3000", // Changed from 5000 to 3000
    credentials: true,
  })
);

// Middleware
app.use(express.json());
app.use(cookieParser());

// Connect to MongoDB
mongoose
  .connect(process.env.MONGODB_URI)
  .then(() => console.log("Connected to MongoDB"))
  .catch((err) => console.error("MongoDB connection error:", err));

// Routes
app.use("/api/auth", authRoutes);
app.use("/api/protected", protectedRoutes);
app.use("/api/service", serviceRoutes);

// Basic route
app.get("/", (req, res) => {
  res.json({ message: "Node.js Authentication API with JWT" });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ message: "Something went wrong!" });
});

const PORT = process.env.PORT || 3000; // Changed back to 3000 for backend
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
