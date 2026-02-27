const jwt = require("jsonwebtoken")
const mysql = require("mysql2/promise")

const authMiddleware = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "")

    if (!token) {
      return res.status(401).json({ error: "Authentication required" })
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET)

    // Get user from database
    const [users] = await req.db.execute(
      "SELECT id, tenant_id, email, role FROM users WHERE id = ? AND is_active = true",
      [decoded.userId],
    )

    if (users.length === 0) {
      return res.status(401).json({ error: "User not found" })
    }

    req.user = users[0]
    req.tenantId = users[0].tenant_id

    next()
  } catch (error) {
    if (error.name === "JsonWebTokenError") {
      return res.status(401).json({ error: "Invalid token" })
    }
    if (error.name === "TokenExpiredError") {
      return res.status(401).json({ error: "Token expired" })
    }
    next(error)
  }
}

const rbacMiddleware = (allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "Authentication required" })
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: "Insufficient permissions" })
    }

    next()
  }
}

module.exports = { authMiddleware, rbacMiddleware }
