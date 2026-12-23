import { Tool } from "./dummy_tool";

export default class McpTool extends Tool {
    constructor(server, tool) {
        super();

        let serverName = server.name.replace(/[^A-Za-z0-9_-]/g, "-")
            .slice(0, Math.max(0, 64 - ("-" + tool.name).length));

        this.name = serverName + "-" + tool.name;
        this.toolName = tool.name;
        this.description = tool.description;
        this.parameters = tool.inputSchema;
        this.server = server;
        this.mcpHeaders = this.processXMcpHeaders(tool.inputSchema);
    }

    async execute(args, config, extra) {
        let name = this.toolName;
        let res = await this.server.requestWithElicitation(config, "tools/call", {
            name,
            arguments: args
        }, this.getXMcpHeadersForCall(args), extra.createElicitationForm, extra.abort.signal);

        let content = this.getMcpContent(res.content);

        if (res.isError)
            throw new Error(content);

        return content;
    }

    getCallSummary(args) {
        let argLine = Object.entries(args).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(", ");
        return `[${argLine}]`;
    }

    getMcpContent(content) {
        return content.map(part => {
            if (part.type == "text")
                return part.text;
            if (part.type == "resource_link")
                return "Resource link: " + JSON.stringify(part);
            if (part.type == "resource") {
                let res = structuredClone(part.resource);
                if (res.text && res.text.length > 32768)
                    res.text = res.text.slice(0, 32678) + "...\n\nText truncated to 32768 chars.";
                if (res.blob && res.blob.length > 2048)
                    res.blob = res.blob.slice(0, 2048) + "... Blob truncated to 2048 chars.";

                return "Resource: " + JSON.stringify(res);
            }
            
            return "<MCP content type not supported: " + part.type + ">";
        }).join("\n\n");
    }

    processXMcpHeaders(toolParams) {
        let props = toolParams.properties ?? {};
        let mcpHeaders = {};

        for (let [prop, def] of Object.entries(props)) {
            if (!def["x-mcp-header"]) continue;

            mcpHeaders[prop] = def["x-mcp-header"];
        }

        return mcpHeaders;
    }

    getXMcpHeadersForCall(args) {
        let headers = this.mcpHeaders;
        let httpHeaders = {};
        for (let key in headers) {
            if (args[key] == null) continue;
            httpHeaders["Mcp-Param-" + headers[key]] = this.server.base64Encode(args[key] + "");
        }

        return httpHeaders;
    }
}
