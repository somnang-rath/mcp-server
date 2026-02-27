const OpenAI = require("openai")
const MCPClient = require("../mcp/client")

class AIService {
  constructor() {
    this.openai = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
    })
    this.mcpClient = new MCPClient()
  }

  async processRequest(userPrompt, context) {
    try {
      // Analyze intent and generate JSON layout
      const layout = await this.generateLayoutFromPrompt(userPrompt, context)

      // Determine required MCP tools
      const tools = this.determineRequiredTools(layout)

      // Execute tools sequentially
      const results = []
      for (const tool of tools) {
        const result = await this.mcpClient.callTool(tool.name, {
          ...tool.arguments,
          tenantId: context.tenantId,
          userId: context.userId,
        })
        results.push(result)
      }

      return {
        layout,
        results,
        success: true,
      }
    } catch (error) {
      console.error("AI Service Error:", error)
      throw error
    }
  }

  async generateLayoutFromPrompt(prompt, context) {
    const completion = await this.openai.chat.completions.create({
      model: "gpt-4",
      messages: [
        {
          role: "system",
          content: `You are an AI page builder that converts natural language into JSON layout schemas.
                    Generate layouts with components like navbar, sidebar, table, form, etc.
                    Include validation rules, data sources, and actions.
                    Return only valid JSON.`,
        },
        {
          role: "user",
          content: `Context: ${JSON.stringify(context)}
                    User Request: ${prompt}
                    
                    Generate a JSON layout schema with appropriate components.`,
        },
      ],
      temperature: 0.7,
      response_format: { type: "json_object" },
    })

    return JSON.parse(completion.choices[0].message.content)
  }

  determineRequiredTools(layout) {
    const tools = []

    // Check for page creation/update
    if (layout.page) {
      tools.push({
        name: "save_page",
        arguments: {
          name: layout.page.name,
          layout: layout.page.layout,
        },
      })
    }

    // Check for dynamic tables
    if (layout.tables) {
      layout.tables.forEach((table) => {
        tools.push({
          name: "create_dynamic_table",
          arguments: {
            tableName: table.name,
            schema: table.schema,
          },
        })
      })
    }

    // Check for initial data
    if (layout.initialData) {
      layout.initialData.forEach((item) => {
        tools.push({
          name: "insert_record",
          arguments: {
            tableName: item.table,
            data: item.data,
          },
        })
      })
    }

    return tools
  }
}

module.exports = new AIService()
