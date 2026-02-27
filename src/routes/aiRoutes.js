const express = require("express")
const { body, validationResult } = require("express-validator")
const { authMiddleware } = require("../middleware/auth")
const aiService = require("../services/aiService")
const auditService = require("../services/auditService")

const router = express.Router()

router.post(
  "/request",
  authMiddleware,
  [
    body("prompt").notEmpty().withMessage("Prompt is required"),
    body("context").optional().isObject(),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req)
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() })
      }

      const { prompt, context = {} } = req.body

      // Add user context
      const fullContext = {
        ...context,
        tenantId: req.tenantId,
        userId: req.user.id,
        userRole: req.user.role,
      }

      const result = await aiService.processRequest(prompt, fullContext)

      // Audit log
      await auditService.log({
        tenantId: req.tenantId,
        userId: req.user.id,
        action: "AI_REQUEST",
        entityType: "ai",
        newValue: { prompt, result: result.layout },
      })

      res.json({
        success: true,
        data: result,
      })
    } catch (error) {
      next(error)
    }
  },
)

router.get("/suggestions/:pageName", authMiddleware, async (req, res, next) => {
  try {
    const { pageName } = req.params

    // Get current page layout
    const [pages] = await req.db.execute(
      "SELECT layout FROM pages WHERE tenant_id = ? AND name = ?",
      [req.tenantId, pageName],
    )

    if (pages.length === 0) {
      return res.status(404).json({ error: "Page not found" })
    }

    const currentLayout = JSON.parse(pages[0].layout)

    // Generate improvement suggestions
    const suggestions = await aiService.generateSuggestions(currentLayout)

    res.json({
      success: true,
      data: suggestions,
    })
  } catch (error) {
    next(error)
  }
})

module.exports = router
