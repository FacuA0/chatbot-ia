import CalculateNumbersTool from "./tools/calculate_numbers";
import WebRequestTool from "./tools/web_request";
import WebSearchTool from "./tools/web_search";
import ManageMcpServersTool from "./tools/manage_mcp_servers";
import ReadMcpResourcesTool from "./tools/read_mcp_resources";
import ReadTool from "./tools/read";
import WriteTool from "./tools/write";
import JsCodeTool from "./tools/js_code";
import McpTool from "./tools/mcp";
import { getStreamedEvents } from "./utils";

const defaultTools = [new CalculateNumbersTool(), new WebRequestTool(), new WebSearchTool(), new ManageMcpServersTool(), new ReadMcpResourcesTool(), new ReadTool(), new WriteTool(), new JsCodeTool()];

export function getTool(config, name, mcpRef) {
    let toolList = config ? getAvailableTools(config, mcpRef) : getAllTools(mcpRef);
    return toolList.find(tool => tool.name == name);
}

export function getAvailableTools(config, mcpRef) {
    let availableTools = defaultTools.filter(tool => config.tools[tool.name].enabled);
    return [...availableTools, ...mcpRef.current.getAllTools()];
}

export function getDefaultTools() {
    return defaultTools;
}

export function getAllTools(mcpRef) {
    return [...defaultTools, ...mcpRef.current.getAllTools()];
}

export function parseToolsForDisplay(calls, mcpRef) {
    return calls.map(tool => {
        let args, argsStr, result, isError;
        result = tool.result ? tool.result : "";
        isError = tool.isError ?? false;
        try {
            args = JSON.parse(tool.function.arguments);
            let toolObj = getTool(null, tool.function.name, mcpRef);
            if (toolObj) {
                argsStr = toolObj.getCallSummary(args);
            }
            else {
                argsStr = "[" + Object.entries(args).map(e => e.join("=")).join(", ") + "]";
            }
        }
        catch (err) {
            console.assert(err.message.startsWith("JSON.parse"), err);
            let calling = !tool.result ? "Llamando..." : "Inválido";
            argsStr = calling + " (" + tool?.function?.arguments + ")";
        }

        return {
            name: tool.function.name,
            args: argsStr,
            result,
            isError
        }
    });
}

export async function processToolCalls(config, mcpRef, calls, extra) {
    let promises = [];

    for (let call of calls) {
        if (call.type != "function") continue;

        let toolPromise = processToolCall(config, mcpRef, call, extra);

        promises.push({
            id: call.id,
            prom: toolPromise
        });
    }

    let toolResults = [];
    for (let promise of promises) {
        let res = await promise.prom;
        toolResults.push({
            id: promise.id,
            ...res
        });
    }

    return toolResults;
}

async function processToolCall(config, mcpRef, call, extra) {
    try {
        let args = parseToolCallArgs(call.function.arguments);
        let tool = getTool(config, call.function.name, mcpRef);
        if (tool == null)
            throw new Error("Tool name doesn't exist: " + call.function.name);

        let res = await tool.execute(args, config, extra);
        
        let msg = "", attachs = {};
        if (typeof res == "string")
            msg = res;
        else if (typeof res == "object" && res.msg && res.attachments) {
            msg = res.msg;
            attachs = { attachments: res.attachments };
        }
        else {
            console.error(call.function.name, "returned", res);
            throw new Error("Tool internally returned an invalid value.");
        }
        
        return {
            msg,
            isError: false,
            ...attachs
        };
    }
    catch (err) {
        console.error(err);
        return {
            msg: "Tool error: " + err.message,
            isError: true
        };
    }
}

function parseToolCallArgs(args) {
    try {
        return JSON.parse(args);
    }
    catch (err) {
        throw new Error("Malformed JSON arguments object.");
    }
}

export class McpServers {
    servers = [];
    listeners = [];
    static #instance = null;

    static getInstance() {
        if (this.#instance == null)
            this.#instance = new McpServers();
        return this.#instance;
    }

    initializeMcp(config) {
        this.servers = config.mcp.map(url => new McpServer(config, () => this.serverChanged(), url));
        this.serverChanged();
    }

    cleanMcp(config) {
        this.servers.forEach(server => server.close(config));
        this.servers = [];
        this.serverChanged();
    }

    addMcpServer(config, url) {
        this.servers.push(new McpServer(config, () => this.serverChanged(), url));
        this.serverChanged();
    }

    getMcpServer(url) {
        return this.servers.find(s => s.url == url);
    }

    removeMcpServer(config, i) {
        this.servers.splice(i, 1)[0].close(config);
        this.serverChanged();
    }
    
    getMcpServersInfo() {
        return this.servers.map(s => s.getInfo());
    }

    getAllTools() {
        return this.servers.map(s => s.getTools()).flat();
    }

    addListener(func) {
        this.listeners.push(func);
    }

    removeListener(func) {
        let i = this.listeners.indexOf(func);
        if (i >= 0)
            this.listeners.splice(i, 1);
    }

    serverChanged() {
        this.listeners.forEach(listen => listen());
    }
}

async function parseMcpResponse(res, onReq) {
    let contentType = res.headers.get("Content-Type") ?? "";
    if (contentType.startsWith("application/json")) {
        return await res.json();
    }
    else if (contentType.startsWith("text/event-stream")) {
        for await (let event of getStreamedEvents(res.body)) {
            let json = JSON.parse(event.content);
            if (!json.id)
                continue;

            if (json.method) {
                onReq(json);
                continue;
            }
            
            return json;
        }
        throw new McpRequestError(res.status, "Stream closed without response");
    }
    else {
        throw new McpRequestError(res.status, "Invalid content type: " + contentType);
    }
}

class McpServer {
    static UNSUPPORTED_VERSION_ERROR = -32022;
    static MISSING_CAPABILITY_ERROR = -32021;
    static HEADER_MISMATCH_ERROR = -32020;
    
    static V_2026_07_28 = "2026-07-28";
    static V_2025_11_25 = "2025-11-25";
    static V_2025_06_18 = "2025-06-18";

    url = "";
    idCount = 1;
    tools = [];
    name = "";
    supportsResources = false;
    legacy = null;
    active = true;
    abortInit = null;
    onupdate = null;

    constructor(config, update, url) {
        this.url = url;
        this.onupdate = update;
        this.init(config);
    }

    async init(config) {
        this.abortInit = new AbortController();
        try {
            let res = await this.request(config, "server/discover", {}, {}, this.abortInit.signal);
            console.log(res);

            this.name = res._meta?.["io.modelcontextprotocol/serverInfo"]?.name;
            this.supportsResources = res.capabilities.resources != null;

            let toolRes = await this.request(config, "tools/list", {}, {}, this.abortInit.signal);
            let tools = this.validateTools(toolRes.tools);
            this.tools = tools.map(t => new McpTool(this, t));
            this.onupdate?.();
        }
        catch (error) {
            console.warn("Error while connecting to MCP server", this.url, error + "");
            if (error instanceof McpRequestError) {
                if (this.isLegacy(error)) {
                    this.legacy = new LegacyMcpServer(this, this.url);
                    try {
                        let data = await this.legacy.init(config, this.abortInit.signal);
                        let tools = this.validateTools(data.tools);
                        this.name = data.name;
                        this.supportsResources = data.supportsResources;
                        this.tools = tools.map(t => new McpTool(this, t));
                        this.abortInit = null;
                        this.onupdate?.();
                        return;
                    }
                    catch (e) {
                        if (e instanceof McpRequestError)
                            console.warn("Error while connecting to legacy MCP server", this.url, e + "");
                        else
                            console.error("Error while initializing legacy MCP server", this.url, e);
                        error = e;
                    }
                }
            }

            this.active = false;
            this.onupdate?.();
        }
        this.abortInit = null;
    }

    getTools() {
        return this.active ? this.tools : [];
    }

    close(config) {
        if (this.abortInit)
            this.abortInit.abort();

        if (this.legacy)
            this.legacy.close(config);
    }

    isLegacy(error) {
        let status = error.status;
        let code = error.err?.code;
        return (status == 400 || status == 200 && code != null) && code != McpServer.UNSUPPORTED_VERSION_ERROR &&
            code != McpServer.MISSING_CAPABILITY_ERROR && code != McpServer.HEADER_MISMATCH_ERROR;
    }

    async request(config, method, params, headers, signal = undefined) {
        if (this.legacy) {
            return (await this.legacy.request(config, method, params, null, signal)).res;
        }

        try {
            let mcpName = params.name ?? params.uri;
            let res = await fetch(config.proxy + this.url, {
                method: "POST",
                headers: {
                    "Accept": "application/json, text/event-stream",
                    "Content-Type": "application/json",
                    "MCP-Protocol-Version": McpServer.V_2026_07_28,
                    "Mcp-Method": method,
                    ...(mcpName ? {"Mcp-Name": this.base64Encode(mcpName)} : {}),
                    ...headers
                },
                body: JSON.stringify({
                    jsonrpc: "2.0",
                    id: this.idCount,
                    method,
                    params: {
                        ...params,
                        _meta: {
                            "io.modelcontextprotocol/protocolVersion": McpServer.V_2026_07_28,
                            "io.modelcontextprotocol/clientInfo": {
                                name: "chatbot-ia",
                                version: "0.1"
                            },
                            "io.modelcontextprotocol/clientCapabilities": {
                                elicitation: {
                                    form: {}
                                }
                            }
                        }
                    }
                }),
                signal
            });

            this.idCount++;

            if (!res.ok) {
                let err = await res.text(), json;
                try {
                    json = JSON.parse(err);
                }
                catch (e) {
                    throw new McpRequestError(res.status, err);
                }
                throw new McpRequestError(res.status, json);
            }

            let json = await parseMcpResponse(res, _ => {});
            if (!json.result) {
                throw new McpRequestError(res.status, json);
            }

            return json.result;
        }
        catch (e) {
            if (!e.toString().includes("AbortError"))
                console.error("McpServer request", e);
            throw e;
        }
    }

    async requestWithElicitation(config, method, params, headers, onElicit, signal = undefined) {
        if (this.legacy) {
            return this.legacy.requestWithElicitation(config, method, params, onElicit, signal);
        }

        let resultType, inputResponses = {}, requestState = {};
        let res;

        do {
            res = await this.request(config, method, {
                ...params,
                ...inputResponses,
                ...requestState
            }, headers, signal);

            resultType = res.resultType;
            if (resultType == "input_required") {
                inputResponses = null;
                
                if (!res.inputRequests && res.requestState == null)
                    throw new Error("Invalid MCP elicitation request from server: no inputRequests nor requestState present");

                if (res.inputRequests) {
                    let requests = {};
                    for (let [formKey, req] of Object.entries(res.inputRequests)) {
                        if (req.method != "elicitation/create") continue;
                        if (req.params.mode == "url") continue;

                        requests[formKey] = {
                            mode: req.params.mode,
                            message: req.params.message,
                            schema: req.params.requestedSchema,
                        };
                    }
    
                    let resp = await onElicit(this.name, this.url, requests);
    
                    inputResponses = {};
                    for (let formKey of Object.keys(requests)) {
                        let content = resp.action == "accept" ? {content: resp.content[formKey]} : {};
                        inputResponses[formKey] = {
                            action: resp.action,
                            ...content
                        }
                    }
                }
                
                inputResponses = inputResponses ? {inputResponses} : {};
                requestState = res.requestState ? {requestState: res.requestState} : {};
            }
        }
        while (resultType == "input_required");

        return res;
    }

    validateTools(tools) {
        let filteredTools = [];

        for (let tool of tools) {
            let mcpHeaders = [];
            let props = tool.inputSchema.properties ?? {};

            function evaluateProps(props) {
                let skip = false;
    
                for (let def of Object.values(props)) {
                    if (!def["x-mcp-header"]) continue;
    
                    if (def.type != "string" && def.type != "integer" && def.type != "boolean")
                        skip = true;
    
                    let header = def["x-mcp-header"];
                    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(header))
                        skip = true;
                    if (mcpHeaders.find(h => h.toLowerCase() == header.toLowerCase()))
                        skip = true;

                    if (def.type == "object")
                        if (evaluateProps(def.properties ?? {}))
                            skip = true;
    
                    if (skip) break;
    
                    mcpHeaders.push(header);
                }

                return skip;
            }
            
            if (evaluateProps(props)) {
                console.warn("Tool", tool.name, "discarded due to invalid x-mcp-header.");
                continue;
            }

            filteredTools.push(tool);
        }

        return filteredTools;
    }

    base64Encode(text) {
        let convert = false;
        let codes = [...text].map(c => c.codePointAt(0));

        if (codes.findIndex(c => c < 0x20 && c != 0x09 || c > 0x7E) > -1)
            convert = true;
        if (text.startsWith(" ") || text.endsWith(" "))
            convert = true;
        if (text.startsWith("=?base64?") && text.endsWith("?="))
            convert = true;

        if (!convert) 
            return text;

        let bytes = Array.from(new TextEncoder().encode(text));
        return "=?base64?" + btoa(String.fromCodePoint(...bytes)) + "?=";
    }

    getInfo() {
        return {
            name: this.name,
            url: this.url,
            active: this.active,
            legacy: this.legacy != null,
            tools: [...this.getTools()]
        };
    }
}

class LegacyMcpServer {
    static MCP_INVALID_PARAMS = -32602;
    
    url = "";
    idCount = 1;
    mcpVersion = McpServer.V_2025_11_25;
    sessionId = null;
    server = null;
    requestListener = null;
    sseSignal = null;
    
    constructor(server, url) {
        this.server = server;
        this.url = url;
    }

    async init(config, signal) {
        let res = await this.request(config, "initialize", {
            protocolVersion: McpServer.V_2025_11_25,
            clientInfo: {
                name: "chatbot-ia",
                version: "0.1"
            },
            capabilities: {
                elicitation: {
                    form: {}
                }
            }
        }, null, signal);
        console.log(res);

        // TODO: support a few more versions
        if (![McpServer.V_2025_11_25, McpServer.V_2025_06_18].includes(res.res.protocolVersion))
            throw new Error("Incompatible version");

        let name = res.res.serverInfo?.name;
        let supportsResources = res.res.capabilities.resources != null;

        if (res.res.protocolVersion != McpServer.V_2025_11_25) {
            this.mcpVersion = res.res.protocolVersion;
        }

        if (res.headers.has("MCP-Session-Id")) {
            this.sessionId = res.headers.get("MCP-Session-Id");
        }

        await this.notify(config, "notifications/initialized", null, signal);

        this.sseSignal = new AbortController();
        this.requestGetSse();

        let toolRes = (await this.request(config, "tools/list", null, null, signal)).res;
        return {
            name,
            tools: toolRes.tools,
            supportsResources
        };
    }
    
    async request(config, method, params, onReq, signal = undefined) {
        try {
            let sessionHead = this.sessionId ? {"MCP-Session-Id": this.sessionId} : {};
            let res = await fetch(config.proxy + this.url, {
                method: "POST",
                headers: {
                    "Accept": "application/json, text/event-stream",
                    "Content-Type": "application/json",
                    "MCP-Protocol-Version": this.mcpVersion,
                    ...sessionHead
                },
                body: JSON.stringify({
                    jsonrpc: "2.0",
                    id: this.idCount,
                    method,
                    ...(params != null ? {params} : {})
                }),
                signal
            });

            this.idCount++;

            if (!res.ok) {
                let err = await res.text(), json;
                try {
                    json = JSON.parse(err);
                }
                catch (e) {
                    throw new McpRequestError(res.status, err);
                }
                throw new McpRequestError(res.status, json);
            }

            let json = await parseMcpResponse(res, onReq);
            if (!json.result) {
                throw new McpRequestError(res.status, json);
            }

            return {
                headers: res.headers,
                res: json.result
            };
        }
        catch (e) {
            if (!e.toString().includes("AbortError"))
                console.error("LegacyMcpServer request", e);
            throw e;
        }
    }
    
    async requestWithElicitation(config, method, params, onElicit, signal = undefined) {
        let res;

        async function onRequest(req) {
            if (req.method != "elicitation/create") {
                this.reply(config, req.id, null, {
                    code: MCP_INVALID_PARAMS,
                    message: "Unsupported method"
                });
                return;
            }
            if (req.params.mode == "url") {
                this.reply(config, req.id, null, {
                    code: MCP_INVALID_PARAMS,
                    message: "Unsupported elicitation method"
                });
                return;
            }
            
            let request = {
                elicitation: {
                    mode: req.params.mode,
                    message: req.params.message,
                    schema: req.params.requestedSchema
                }
            };

            if (this.mcpVersion == McpServer.V_2025_06_18) {
                let props = request.elicitation.schema.properties;
                for (let prop in props) {
                    if (props[prop].enumNames) {
                        props[prop].oneOf = props[prop].enum.map((e, i) => ({
                            const: e,
                            title: props[prop].enumNames[i]
                        }));
                    }
                }
            }

            let resp = await onElicit(this.server.name, this.url, request);

            let content = resp.action == "accept" ? {content: resp.content.elicitation} : {};
            this.reply(config, req.id, {
                action: resp.action,
                ...content
            });
        }

        this.requestListener = onRequest;
        res = await this.request(config, method, params, onRequest.bind(this), signal);
        this.requestListener = null;
        
        return res.res;
    }

    async reply(config, id, result, error) {
        try {
            let sessionHead = this.sessionId ? { "MCP-Session-Id": this.sessionId } : {};
            let body = result ? {result} : {error};
            let res = await fetch(config.proxy + this.url, {
                method: "POST",
                headers: {
                    "Accept": "application/json, text/event-stream",
                    "Content-Type": "application/json",
                    "MCP-Protocol-Version": this.mcpVersion,
                    ...sessionHead
                },
                body: JSON.stringify({
                    jsonrpc: "2.0",
                    id,
                    ...body
                })
            });

            if (!res.ok) {
                let err = await res.text(), json;
                try {
                    json = JSON.parse(err);
                }
                catch (e) {
                    throw new McpRequestError(res.status, err);
                }
                throw new McpRequestError(res.status, json);
            }
        }
        catch (e) {
            console.error("LegacyMcpServer reply", e);
            throw e;
        }
    }
    
    async notify(config, method, params, signal = undefined) {
        try {
            let sessionHead = this.sessionId ? {"MCP-Session-Id": this.sessionId} : {};
            let res = await fetch(config.proxy + this.url, {
                method: "POST",
                headers: {
                    "Accept": "application/json, text/event-stream",
                    "Content-Type": "application/json",
                    "MCP-Protocol-Version": this.mcpVersion,
                    ...sessionHead
                },
                body: JSON.stringify({
                    jsonrpc: "2.0",
                    method,
                    ...(params != null ? {params} : {})
                }),
                signal
            });

            if (!res.ok) {
                let err = await res.text(), json;
                try {
                    json = JSON.parse(err);
                }
                catch (e) {
                    throw new McpRequestError(res.status, err);
                }
                throw new McpRequestError(res.status, json);
            }
        }
        catch (e) {
            if (!e.toString().includes("AbortError"))
                console.error("McpServer notify", e);
            throw e;
        }
    }
    
    async deleteSession(config) {
        try {
            let sessionHead = this.sessionId ? {"MCP-Session-Id": this.sessionId} : {};
            await fetch(config.proxy + this.url, {
                method: "DELETE",
                headers: {
                    "Accept": "application/json, text/event-stream",
                    "MCP-Protocol-Version": this.mcpVersion,
                    ...sessionHead
                },
            });
        }
        catch (e) {
            console.warn("Not able to delete MCP session", e);
        }
    }

    async requestGetSse() {
        let reattempts = 3;
        while (!this.sseSignal.signal.aborted) {
            let sessionHead = this.sessionId ? { "MCP-Session-Id": this.sessionId } : {};
            let res = await fetch(config.proxy + this.url, {
                headers: {
                    "Accept": "text/event-stream",
                    "MCP-Protocol-Version": this.mcpVersion,
                    ...sessionHead
                },
                signal: this.sseSignal.signal
            });
    
            if (!res.ok) {
                if (res.status == 405) {
                    console.warn("Legacy server", this.url, "doesn't offer GET SSE streaming.");
                    this.sseSignal.abort();
                    continue;
                }
                else {
                    console.error(res.status, await res.text());
                    if (reattempts > 0)
                        reattempts--;
                    else
                        this.sseSignal.abort();
                    continue;
                }
            }
    
            try {
                for await (let event of getStreamedEvents(res.body)) {
                    let json = JSON.parse(event.content);
                    console.debug(json);
                    if (json.id == null || json.method == null)
                        continue;
    
                    if (!this.requestListener) {
                        this.reply(config, json.id, null, {
                            code: MCP_INVALID_PARAMS,
                            message: "Invalid/unsupported method"
                        });
                        continue;
                    }
    
                    await this.requestListener(json);
                }
            }
            catch (e) {
                console.error("GET SSE error", e);
            }
        }
    }
    
    close(config) {
        if (this.sessionId)
            this.deleteSession(config);

        this.sseSignal.abort();
    }
}

class McpRequestError extends Error {
    constructor(status, body) {
        super(McpRequestError.getMessage(body));
        this.status = status;

        if (typeof body == "object") {
            if (body.error)
                this.err = body.error;
            else 
                this.body = JSON.stringify(body);
        }
        else if (typeof body == "string")
            this.body = body;
    }

    static getMessage(body) {
        if (typeof body == "object")
            return body.error?.message ?? JSON.stringify(body);
        else
            return body;
    }
}
