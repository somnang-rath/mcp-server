const express = require("express")
const cors = require("cors")
const helmet = require("helmet")
const rateLimit = require("express-rate-limit")
const { errorHandler } = require("./middleware/errorHandler")
const { tenantMiddleware } = require("./middleware/tenant")

// Routes
const authRoutes = require("./routes/authRoutes")
const aiRoutes = require("./routes/aiRoutes")
const pageRoutes = require("./routes/pageRoutes")
const tableRoutes = require("./routes/tableRoutes")

const app = express()

// Security middleware
app.use(helmet())
app.use(
  cors({
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
    credentials: true,
  }),
)

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limit each IP to 100 requests per windowMs
})
app.use("/api/", limiter)

// Body parsing
app.use(express.json({ limit: "10mb" }))
app.use(express.urlencoded({ extended: true }))

// Tenant identification (from subdomain or header)
app.use(tenantMiddleware)

// Routes
app.use("/api/auth", authRoutes)
app.use("/api/ai", aiRoutes)
app.use("/api/page", pageRoutes)
app.use("/api/dynamic", tableRoutes)

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() })
})

// Error handling
app.use(errorHandler)

module.exports = app
app.listen(process.env.PORT || 5000, () =>
  console.log(`Express server running on port ${process.env.PORT || 5000}`),
)
