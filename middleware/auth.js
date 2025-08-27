const {
  verifyAccessToken,
  verifyRefreshToken,
  generateAccessToken,
  getCookieOptions,
  COOKIE_EXPIRES,
} = require("../utils/jwt");
const User = require("../models/User");

// Middleware to verify access token
const authenticateToken = async (req, res, next) => {
  try {
    const accessToken = req.cookies.accessToken;

    if (!accessToken) {
      return res.status(401).json({ message: "Access token not found" });
    }

    const decoded = verifyAccessToken(accessToken);
    const user = await User.findById(decoded.userId).select(
      "-password -refreshTokens"
    );

    if (!user || !user.isActive) {
      return res.status(401).json({ message: "User not found or inactive" });
    }

    req.user = user;
    next();
  } catch (error) {
    // If access token is expired, try to refresh it
    if (error.message === "Invalid access token") {
      return handleTokenRefresh(req, res, next);
    }

    return res.status(401).json({ message: "Invalid access token" });
  }
};

// Handle automatic token refresh
const handleTokenRefresh = async (req, res, next) => {
  try {
    const refreshToken = req.cookies.refreshToken;

    if (!refreshToken) {
      return res.status(401).json({ message: "Refresh token not found" });
    }

    const decoded = verifyRefreshToken(refreshToken);
    const user = await User.findById(decoded.userId);

    if (!user || !user.isActive) {
      return res.status(401).json({ message: "User not found or inactive" });
    }

    // Check if refresh token exists in user's refresh token array
    const tokenExists = user.refreshTokens.some(
      (rt) => rt.token === refreshToken
    );
    if (!tokenExists) {
      return res.status(401).json({ message: "Invalid refresh token" });
    }

    // Generate new access token
    const newAccessToken = generateAccessToken(user._id);

    // Set new access token in cookie
    res.cookie(
      "accessToken",
      newAccessToken,
      getCookieOptions(COOKIE_EXPIRES.ACCESS_TOKEN)
    );

    // Add user to request object
    req.user = user;
    next();
  } catch (error) {
    return res.status(401).json({ message: "Invalid refresh token" });
  }
};

// Optional authentication (doesn't fail if no token)
const optionalAuth = async (req, res, next) => {
  try {
    const accessToken = req.cookies.accessToken;

    if (accessToken) {
      const decoded = verifyAccessToken(accessToken);
      const user = await User.findById(decoded.userId).select(
        "-password -refreshTokens"
      );

      if (user && user.isActive) {
        req.user = user;
      }
    }
  } catch (error) {
    // Silently fail for optional auth
  }

  next();
};

const isAdmin = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: "Authentication required" });
  }

  // Check if user has admin role
  if (req.user.role !== "admin") {
    return res.status(403).json({ message: "Admin access required" });
  }

  next();
};


module.exports = {
  authenticateToken,
  optionalAuth,
  isAdmin,
};
