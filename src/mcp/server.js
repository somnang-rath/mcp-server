const { Server } = require("@modelcontextprotocol/sdk/server/index.js")
const {
  StdioServerTransport,
} = require("@modelcontextprotocol/sdk/server/stdio.js")
const {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} = require("@modelcontextprotocol/sdk/types.js")
const mysql = require("mysql2/promise")
const { v4: uuidv4 } = require("uuid")

class MCPServer {
  constructor(pool) {
    this.pool = pool
    this.server = new Server(
      {
        name: "saas-mcp-server",
        version: "1.0.0",
      },
      {
        capabilities: {
          tools: {},
        },
      },
    )

    this.setupHandlers()
  }

  setupHandlers() {
    // List available tools
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: "save_page",
          description: "Save or update a page layout",
          inputSchema: {
            type: "object",
            properties: {
              tenantId: { type: "number" },
              name: { type: "string" },
              layout: { type: "object" },
              userId: { type: "number" },
              version: { type: "number" },
            },
            required: ["tenantId", "name", "layout"],
          },
        },
        {
          name: "read_page",
          description: "Read a page by name",
          inputSchema: {
            type: "object",
            properties: {
              tenantId: { type: "number" },
              name: { type: "string" },
              version: { type: "number" },
            },
            required: ["tenantId", "name"],
          },
        },
        {
          name: "create_dynamic_table",
          description: "Create a dynamic table with schema",
          inputSchema: {
            type: "object",
            properties: {
              tenantId: { type: "number" },
              tableName: { type: "string" },
              schema: { type: "object" },
              userId: { type: "number" },
            },
            required: ["tenantId", "tableName", "schema"],
          },
        },
        {
          name: "insert_record",
          description: "Insert record into dynamic table",
          inputSchema: {
            type: "object",
            properties: {
              tenantId: { type: "number" },
              tableName: { type: "string" },
              data: { type: "object" },
              userId: { type: "number" },
            },
            required: ["tenantId", "tableName", "data"],
          },
        },
        {
          name: "update_record",
          description: "Update record in dynamic table",
          inputSchema: {
            type: "object",
            properties: {
              tenantId: { type: "number" },
              tableName: { type: "string" },
              id: { type: "number" },
              data: { type: "object" },
              userId: { type: "number" },
            },
            required: ["tenantId", "tableName", "id", "data"],
          },
        },
        {
          name: "delete_record",
          description: "Delete record from dynamic table",
          inputSchema: {
            type: "object",
            properties: {
              tenantId: { type: "number" },
              tableName: { type: "string" },
              id: { type: "number" },
              userId: { type: "number" },
            },
            required: ["tenantId", "tableName", "id"],
          },
        },
      ],
    }))

    // Handle tool calls
    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params

      try {
        let result
        switch (name) {
          case "save_page":
            result = await this.savePage(args)
            break
          case "read_page":
            result = await this.readPage(args)
            break
          case "create_dynamic_table":
            result = await this.createDynamicTable(args)
            break
          case "insert_record":
            result = await this.insertRecord(args)
            break
          case "update_record":
            result = await this.updateRecord(args)
            break
          case "delete_record":
            result = await this.deleteRecord(args)
            break
          default:
            throw new Error(`Unknown tool: ${name}`)
        }

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
            },
          ],
        }
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: `Error: ${error.message}`,
            },
          ],
          isError: true,
        }
      }
    })
  }

  // MCP Tool Handlers
  async savePage({ tenantId, name, layout, userId, version = 1 }) {
    const connection = await this.pool.getConnection()
    try {
      await connection.beginTransaction()

      // Check if page exists
      const [existing] = await connection.execute(
        "SELECT id, version FROM pages WHERE tenant_id = ? AND name = ?",
        [tenantId, name],
      )

      let pageId
      if (existing.length > 0) {
        // Update existing page
        pageId = existing[0].id
        const newVersion = existing[0].version + 1

        // Save current version to history
        await connection.execute(
          `INSERT INTO page_versions (page_id, tenant_id, layout, version, created_by)
                     VALUES (?, ?, ?, ?, ?)`,
          [
            pageId,
            tenantId,
            JSON.stringify(layout),
            existing[0].version,
            userId,
          ],
        )

        // Update page
        await connection.execute(
          `UPDATE pages SET layout = ?, version = ?, updated_by = ?, updated_at = NOW()
                     WHERE id = ?`,
          [JSON.stringify(layout), newVersion, userId, pageId],
        )
      } else {
        // Create new page
        const [result] = await connection.execute(
          `INSERT INTO pages (tenant_id, name, layout, version, created_by, updated_by)
                     VALUES (?, ?, ?, ?, ?, ?)`,
          [tenantId, name, JSON.stringify(layout), version, userId, userId],
        )
        pageId = result.insertId
      }

      await connection.commit()

      // Audit log
      await this.createAuditLog(connection, {
        tenantId,
        userId,
        action: existing.length > 0 ? "PAGE_UPDATED" : "PAGE_CREATED",
        entityType: "page",
        entityId: pageId,
        newValue: layout,
      })

      return {
        success: true,
        pageId,
        version: existing.length > 0 ? existing[0].version + 1 : version,
      }
    } catch (error) {
      await connection.rollback()
      throw error
    } finally {
      connection.release()
    }
  }

  async readPage({ tenantId, name, version }) {
    let query = "SELECT * FROM pages WHERE tenant_id = ? AND name = ?"
    const params = [tenantId, name]

    if (version) {
      // Get specific version from history
      const [page] = await this.pool.execute(
        "SELECT id FROM pages WHERE tenant_id = ? AND name = ?",
        [tenantId, name],
      )

      if (page.length === 0) {
        throw new Error("Page not found")
      }

      const [versionData] = await this.pool.execute(
        "SELECT layout, version, created_at FROM page_versions WHERE page_id = ? AND version = ?",
        [page[0].id, version],
      )

      if (versionData.length === 0) {
        throw new Error("Version not found")
      }

      return {
        name,
        version: versionData[0].version,
        layout: JSON.parse(versionData[0].layout),
        createdAt: versionData[0].created_at,
        fromHistory: true,
      }
    } else {
      // Get latest version
      const [pages] = await this.pool.execute(query, params)
      if (pages.length === 0) {
        throw new Error("Page not found")
      }

      return {
        name: pages[0].name,
        version: pages[0].version,
        layout: JSON.parse(pages[0].layout),
        createdAt: pages[0].created_at,
        updatedAt: pages[0].updated_at,
      }
    }
  }

  async createDynamicTable({ tenantId, tableName, schema, userId }) {
    const connection = await this.pool.getConnection()
    try {
      // Validate table name (prevent SQL injection)
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(tableName)) {
        throw new Error("Invalid table name")
      }

      // Create the actual table
      const columns = this.generateCreateTableSQL(schema)
      const createTableSQL = `CREATE TABLE IF NOT EXISTS dyn_${tenantId}_${tableName} (
                id INT PRIMARY KEY AUTO_INCREMENT,
                ${columns},
                created_by INT,
                updated_by INT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_created_at (created_at)
            )`

      await connection.execute(createTableSQL)

      // Store metadata
      const [result] = await connection.execute(
        `INSERT INTO dynamic_tables (tenant_id, table_name, schema_definition, created_by)
                 VALUES (?, ?, ?, ?)`,
        [tenantId, tableName, JSON.stringify(schema), userId],
      )

      await this.createAuditLog(connection, {
        tenantId,
        userId,
        action: "TABLE_CREATED",
        entityType: "dynamic_table",
        entityId: result.insertId,
        newValue: { tableName, schema },
      })

      return {
        success: true,
        tableId: result.insertId,
        tableName: `dyn_${tenantId}_${tableName}`,
      }
    } catch (error) {
      throw error
    } finally {
      connection.release()
    }
  }

  async insertRecord({ tenantId, tableName, data, userId }) {
    const connection = await this.pool.getConnection()
    try {
      // Validate table exists
      const [metadata] = await connection.execute(
        "SELECT * FROM dynamic_tables WHERE tenant_id = ? AND table_name = ?",
        [tenantId, tableName],
      )

      if (metadata.length === 0) {
        throw new Error("Table not found")
      }

      const actualTableName = `dyn_${tenantId}_${tableName}`
      const columns = Object.keys(data)
      const values = Object.values(data)
      const placeholders = columns.map(() => "?").join(", ")

      // Add metadata fields
      columns.push("created_by", "updated_by")
      values.push(userId, userId)

      const insertSQL = `INSERT INTO ${actualTableName} (${columns.join(", ")}) 
                               VALUES (${placeholders}, ?, ?)`

      const [result] = await connection.execute(insertSQL, values)

      await this.createAuditLog(connection, {
        tenantId,
        userId,
        action: "RECORD_INSERTED",
        entityType: tableName,
        entityId: result.insertId,
        newValue: data,
      })

      return { success: true, recordId: result.insertId }
    } catch (error) {
      throw error
    } finally {
      connection.release()
    }
  }

  async updateRecord({ tenantId, tableName, id, data, userId }) {
    const connection = await this.pool.getConnection()
    try {
      const actualTableName = `dyn_${tenantId}_${tableName}`

      // Get old value for audit
      const [oldRecord] = await connection.execute(
        `SELECT * FROM ${actualTableName} WHERE id = ?`,
        [id],
      )

      if (oldRecord.length === 0) {
        throw new Error("Record not found")
      }

      const setClause = Object.keys(data)
        .map((key) => `${key} = ?`)
        .join(", ")
      const values = [...Object.values(data), userId, id]

      const updateSQL = `UPDATE ${actualTableName} 
                               SET ${setClause}, updated_by = ?, updated_at = NOW() 
                               WHERE id = ?`

      await connection.execute(updateSQL, values)

      await this.createAuditLog(connection, {
        tenantId,
        userId,
        action: "RECORD_UPDATED",
        entityType: tableName,
        entityId: id,
        oldValue: oldRecord[0],
        newValue: data,
      })

      return { success: true }
    } catch (error) {
      throw error
    } finally {
      connection.release()
    }
  }

  async deleteRecord({ tenantId, tableName, id, userId }) {
    const connection = await this.pool.getConnection()
    try {
      const actualTableName = `dyn_${tenantId}_${tableName}`

      // Get old value for audit
      const [oldRecord] = await connection.execute(
        `SELECT * FROM ${actualTableName} WHERE id = ?`,
        [id],
      )

      if (oldRecord.length === 0) {
        throw new Error("Record not found")
      }

      await connection.execute(`DELETE FROM ${actualTableName} WHERE id = ?`, [
        id,
      ])

      await this.createAuditLog(connection, {
        tenantId,
        userId,
        action: "RECORD_DELETED",
        entityType: tableName,
        entityId: id,
        oldValue: oldRecord[0],
      })

      return { success: true }
    } catch (error) {
      throw error
    } finally {
      connection.release()
    }
  }

  async createAuditLog(
    connection,
    { tenantId, userId, action, entityType, entityId, oldValue, newValue },
  ) {
    await connection.execute(
      `INSERT INTO audit_logs (tenant_id, user_id, action, entity_type, entity_id, old_value, new_value)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        userId,
        action,
        entityType,
        entityId,
        oldValue ? JSON.stringify(oldValue) : null,
        newValue ? JSON.stringify(newValue) : null,
      ],
    )
  }

  generateCreateTableSQL(schema) {
    return schema.fields
      .map((field) => {
        let sql = `${field.name} ${field.type}`
        if (field.length) sql += `(${field.length})`
        if (!field.nullable) sql += " NOT NULL"
        if (field.default !== undefined) sql += ` DEFAULT ${field.default}`
        return sql
      })
      .join(",\n        ")
  }

  async start() {
    const transport = new StdioServerTransport()
    await this.server.connect(transport)
    console.error("MCP Server running on stdio")
  }
}

module.exports = MCPServer
