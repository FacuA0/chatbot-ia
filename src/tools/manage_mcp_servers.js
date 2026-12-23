import { Tool } from "./dummy_tool";

export default class ManageMcpServersTool extends Tool {
    name = "manage_mcp_servers";
    description = "Manage the harness-configured MCP servers.";
    parameters = {
        type: "object",
        properties: {
            action: {
                type: "string",
                enum: ["add", "list", "remove"],
                description: "The operation to do. You can list existing MCP servers, or add/remove them by passing its URL as an argument."
            },
            url: {
                type: "string",
                description: "The specific MCP server's HTTP URL you're adding or removing. Ignored when listing."
            }
        },
        required: ["action"]
    };
    defaultEnabled = false;

    async execute(args, config, extra) {
        let mcp = extra.mcpRef.current;
        if (args.action == "list") {
            let servers = mcp.getMcpServersInfo();
            if (servers.length == 0)
                return "No MCP servers available.";

            return "MCP servers (- <name>: <url> ([in]active; [legacy])):\n" + servers.map(s => {
                let active = (s.active ? "in" : "") + "active";
                let legacy = s.legacy ? "; legacy" : "";
                return `- ${s.name}: ${s.url} (${active}${legacy})`;
            }).join("\n");
        }
        else if (args.action == "add") {
            try {
                new URL(args.url);
            }
            catch (e) {
                throw new Error("Invalid url argument: not an URL.");
            }
            
            mcp.addMcpServer(config, args.url);
            extra.setConfig({ ...config, mcp: [...config.mcp, args.url] });
            return "MCP server " + args.url + " added and initializing. When finished, you should have its tools directly available.";
        } 
        else if (args.action == "remove") {
            let servers = mcp.getMcpServersInfo();
            let i = servers.findIndex(s => s.url == args.url);

            if (i == -1)
                throw new Error("No MCP server found with url \"" + args.url + "\".");

            mcp.removeMcpServer(config, i);
            extra.setConfig({ ...config, mcp: config.mcp.filter(u => u != args.url) });
            return "MCP Server " + args.url + " removed.";
        }
        else {
            throw new Error("Invalid action (must be list/add/remove): " + args.action)
        }
    }

    getCallSummary(args) {
        return args.action == "list" ? "list" : args.action + ": " + args.url;
    }
}