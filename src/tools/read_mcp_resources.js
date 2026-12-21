import { Tool } from "./dummy_tool";

export default class ReadMcpResourcesTool extends Tool {
    name = "read_mcp_resources";
    description = "List/read MCP resources provided by their respective servers.";
    parameters = {
        type: "object",
        properties: {
            action: {
                type: "string",
                enum: ["list", "read"],
                description: "The operation to do. You can `list` existing MCP resources provided by a specific server, or `read` its full contents."
            },
            server_url: {
                type: "string",
                description: "The specific MCP server's HTTP URL of which you'll list or read its resources."
            },
            resource_uri: {
                type: "string",
                description: "The URI of the resource you want to read. Parameter ignored when listing."
            }
        },
        required: ["action", "server_url"]
    };
    defaultEnabled = false;

    async execute(args, config, extra) {
        let mcp = extra.mcpRef.current;
        if (args.action == "list") {
            let server = mcp.getMcpServer(args.server_url);
            if (server == null)
                throw new Error(`There's no MCP server with url "${args.server_url}"`);
            
            if (!server.supportsResources)
                throw new Error(`MCP server "${args.server_url}" doesn't support resources.`);

            let result = await server.request(config, "resources/list", {}, {}, extra.abort.signal);
            if (result.resources.length == 0)
                return "No MCP resources available in server " + args.server_url;
            
            return JSON.stringify(result.resources);
        }
        else if (args.action == "read") {
            let server = mcp.getMcpServer(args.server_url);
            if (server == null)
                throw new Error(`There's no MCP server with url "${args.server_url}"`);
            
            if (!server.supportsResources)
                throw new Error(`MCP server "${args.server_url}" doesn't support resources.`);

            let result = await server.requestWithElicitation(config, "resources/read", {
                uri: args.resource_uri,
            }, {}, extra.createElicitationForm, extra.abort.signal);

            let res = result.contents.map(r => {
                r = structuredClone(r);
                if (r.text && r.text.length > 32768)
                    r.text = r.text.slice(0, 32678) + "...\n\nText truncated to 32768 chars.";
                if (r.blob && r.blob.length > 2048)
                    r.blob = r.blob.slice(0, 2048) + "... Blob truncated to 2048 chars.";

                return r;
            });

            return JSON.stringify(res);
        }
        else {
            throw new Error("Invalid action (must be list/read): " + args.action);
        }
    }

    getCallSummary(args) {
        return args.server_url + ", " + (args.action == "list" ? "list" : "read: " + args.resource_uri);
    }
}