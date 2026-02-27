// src/mcp/client.js
const { McpClient } = require("@modelcontextprotocol/sdk/client/mcp.js")

const client = new McpClient({
  name: "saas-mcp-client",
  version: "1.0.0",
  serverUrl: "http://localhost:3000", // MCP server URL
})

module.exports = client
