import { getAvailableTools, getDefaultTools } from "./tools";

const API_OPENAI_COMPATIBLE = "@ai-sdk/openai-compatible";
const API_OPENAI = "@ai-sdk/openai";

const DEFAULT_ENDPOINT = "https://api.kilo.ai/api/gateway";
const DEFAULT_PUBLIC_PROXY = "https://la-casita-de-facu.mooo.com:5174/";

export async function queryAI(chat, config, mcpRef, updateCurrent, abort) {
    if (config.model.api == API_OPENAI_COMPATIBLE) {
        return queryOpenAICompatEndpoint(chat, config, mcpRef, updateCurrent, abort);
    }
    else if (config.model.api == API_OPENAI) {
        return queryOpenAIEndpoint(chat, config, mcpRef, updateCurrent, abort);
    }

    console.error("No soportado:", config.model.api);
    throw new Error("Proveedor incompatible.");
}

async function queryOpenAIEndpoint(chat, config, mcpRef, updateCurrent, abort) {
    let tools = getAvailableTools(config, mcpRef).map(t => ({
        type: "function",
        name: t.name,
        description: t.description,
        parameters: t.parameters,
        strict: false
    }));

    chat = chat.map(msg => {
        let attachs = msg.attachments ? msg.attachments.map(att => {
            if (att.kind == "text")
                return {
                    type: "input_text",
                    text: `<attachment type="${att.type}">\n${att.data}\n</attachment>`
                };
            
            if (att.kind == "image")
                return {
                    type: "input_image",
                    image_url: {
                        url: att.data
                    }
                };
            
            if (att.kind == "audio" && ["audio/wav", "audio/mpeg"].includes(att.type)) {
                let format = att.type == "audio/wav" ? "wav" : "mp3";
                return {
                    type: "input_audio",
                    input_audio: {
                        data: att.data,
                        format
                    }
                };
            }

            return {
                type: "text",
                text: `<attachment type="${att.type}" invalid/>`
            }
        }) : null;
        
        if (msg.role == "assistant") {
            return [{
                role: msg.role,
                content: msg.message
            }, ...(msg.toolCalls?.map(c => ({
                type: "function_call",
                name: c.function.name,
                arguments: c.function.arguments,
                call_id: c.id
            })) ?? [])];
        }
        else if (msg.role == "tool") {
            let output = msg.message;
            if (msg.attachments) {
                output = [
                    {
                        type: "input_text",
                        text: msg.message
                    }, ...attachs
                ];
            }
            
            return {
                type: "function_call_output",
                call_id: msg.callId ?? "",
                output
            };
        }
        else {
            let content = msg.message;
            if (msg.attachments) {
                content = [
                    ...attachs, {
                        type: "input_text",
                        text: msg.message
                    }
                ];
            }
            
            return {
                role: msg.role,
                content
            }
        };
    }).flat();

    let opts = {
        model: config.model.id ?? "big-pickle",
        input: [
            {
                role: "system",
                content: "You are a helpful assistant."
            },
            ...chat
        ],
        tools,
        parallel_tool_calls: true,
        stream: true
    };

    let configProv = config.providers[config.model.provider];
    let auth = configProv?.key && configProv?.enabled ? {
        "Authorization": "Bearer " + configProv.key
    } : {};

    let res;
    try {
        res = await fetch(config.proxy + config.model.endpoint + "/responses", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...auth
            },
            body: JSON.stringify(opts),
            signal: abort
        });
    }
    catch (e) {
        e.proxy = true;
        throw e;
    }

    if (!res.ok) {
        let body = await res.json();
        throw new Error(body?.error?.message ?? body ?? res.statusText);
    }

    let events = res.body;
    let acumThink = "", acumMsg = "", acumTool = [];
    let thinkOrText = new Map();

    for await (const event of getStreamedEvents(events)) {
        let json = JSON.parse(event.content);
        
        if (json.error) {
            throw new Error(json.error.message ?? json.error);
        }
        
        if (event.type == "response.completed") {
            console.log(4, "COMPLETED");
            break;
        }

        let call;

        switch (json.type) {
            case "response.output_item.added":
                if (json.item.type == "function_call") {
                    acumTool.push({
                        type: "function",
                        id: json.item.call_id,
                        item_id: json.item.id,
                        function: {
                            name: json.item.name,
                            arguments: ""
                        }
                    });
                }
                break;
            case "response.output_item.done":
                if (json.item.type == "reasoning" && json.item.encrypted_content) {
                    acumThink += "<razonamiento cifrado>";
                }
                break;
            case "response.content_part.added":
                thinkOrText.set(json.item_id, json.part.type != "reasoning_text");
                break;
            case "response.content_part.done":
                break;
            case "response.output_text.delta":
                if (thinkOrText.get(json.item_id)) {
                    acumMsg += json.delta;
                }
                else {
                    acumThink += json.delta;
                }
                break;
            case "response.output_text.done":
                break;
            case "response.refusal.delta":
                acumMsg += json.delta;
                break;
            case "response.refusal.done":
                break;
            case "response.function_call_arguments.delta":
                call = acumTool.find(t => t.item_id == json.item_id);
                if (call != null) {
                    call.function.arguments += json.delta;
                }
                break;
            case "response.function_call_arguments.done":
                call = acumTool.find(t => t.item_id == json.item_id);
                if (call != null) {
                    call.function.arguments = json.arguments;
                }
                break;
        }
        
        //console.debug(4, json.choices, acumThink, "-", acumMsg, "-", acumTool.slice());
            
        updateCurrent(acumMsg, acumThink, acumTool);

        //console.debug(4, json.choices, acumThink, "-", acumMsg, "-", acumTool.slice());
    }

    for (let i = 0; i < acumTool.length; i++) {
        delete acumTool[i].item_id;
    }

    return {
        message: acumMsg,
        thinking: acumThink,
        toolCalls: acumTool,
        details: {}
    };
}

async function queryOpenAICompatEndpoint(chat, config, mcpRef, updateCurrent, abort) {
    let tools = getAvailableTools(config, mcpRef).map(t => ({
        type: "function",
        function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
            strict: true
        }
    }));

    let messages = chat.map(msg => {
        let message = msg.message, toolAttach = null;
        if (msg.attachments) {
            let attachs = msg.attachments.map(att => {
                if (att.kind == "text")
                    return {
                        type: "input_text",
                        text: `<attachment type="${att.type}">\n${att.data}\n</attachment>`
                    };
                
                if (att.kind == "image")
                    return {
                        type: "image_url",
                        image_url: {
                            url: att.data
                        }
                    };
                
                if (att.kind == "audio" && ["audio/wav", "audio/mpeg"].includes(att.type)) {
                    let format = att.type == "audio/wav" ? "wav" : "mp3";
                    return {
                        type: "input_audio",
                        input_audio: {
                            data: att.data,
                            format
                        }
                    };
                }

                return {
                    type: "input_text",
                    text: `<attachment type="${att.type}" invalid/>`
                }
            });

            if (msg.role == "user") {
                message = [
                    ...attachs,
                    {
                        type: "text",
                        text: msg.message
                    }
                ]
            }
            else if (msg.role == "tool") {
                toolAttach = attachs;
            }
        }
        
        let thinking = msg.thinking ? { reasoning_content: msg.thinking } : {};
        let toolCalls = msg.toolCalls ? { tool_calls: msg.toolCalls } : {};
        let callId = msg.callId ? { tool_call_id: msg.callId } : {};
        
        let msgObj = {
            role: msg.role,
            content: message,
            ...thinking,
            ...toolCalls,
            ...callId
        }

        if (!toolAttach)
            return msgObj;
        else 
            return [msgObj, {
                role: "user",
                content: toolAttach
            }];
    }).flat();

    let opts = {
        model: config.model.id ?? "big-pickle",
        messages: [
            {
                role: "system",
                content: "You are a helpful assistant."
            },
            ...messages
        ],
        tools,
        stream: true
    };

    let configProv = config.providers[config.model.provider];
    let auth = configProv?.key && configProv?.enabled ? {
        "Authorization": "Bearer " + configProv.key
    } : {};

    let res;
    try {
        res = await fetch(config.proxy + config.model.endpoint + "/chat/completions", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...auth
            },
            body: JSON.stringify(opts),
            signal: abort
        });
    }
    catch (e) {
        e.proxy = true;
        throw e;
    }

    if (!res.ok) {
        let body = await res.text();
        console.error(`${res.status} ${res.statusText}`, body);
        throw new Error(errorMessage(body));
    }

    let events = res.body;
    let acumThink = "", acumMsg = "", acumTool = [], details = {}, done = false;

    for await (const event of getStreamedEvents(events)) {
        if (event.content == "[DONE]") {
            console.log(4, "[DONE]");
            done = true;
            break;
        }

        let json = JSON.parse(event.content), choice;

        if (json.error) {
            throw new Error(errorMessage(event.content));
        }

        if ((choice = json.choices[0]) && choice.finish_reason == null) {
            if (choice.delta.reasoning_content)
                acumThink += choice.delta.reasoning_content;
            else if (choice.delta.reasoning)
                acumThink += choice.delta.reasoning;
            else if (choice.delta.content && choice.delta.content.length > 0)
                acumMsg += choice.delta.content;
            else if (choice.delta.tool_calls) {
                let tool_calls = choice.delta.tool_calls;

                for (let tool of tool_calls) {
                    let index = tool.index;
                    if (!acumTool[index])
                        acumTool[index] = {};
                    
                    apply(acumTool[index], tool);
                }

                function apply(target, source) {
                    for (let key in source) {
                        if (target[key] !== undefined) {
                            /* OpenCode's longcat provider passes null to string-kind param ends but
                            for type it's always "function" */
                            if (typeof target[key] == "string") {
                                if (typeof source[key] == "string" && key != "type")
                                    target[key] += source[key];
                            }
                            else if (typeof target[key] == "object" && target[key] !== null)
                                apply(target[key], source[key]);
                            else if (source[key] != null)
                                target[key] = source[key];
                        }
                        else target[key] = source[key];
                    }
                }
            }
            //console.debug(4, json.choices, acumThink, "-", acumMsg, "-", acumTool.slice());
            
            updateCurrent(acumMsg, acumThink, acumTool);
        }

        if (json.model && !details.model) {
            details.model = json.model;
        }

        if (json.usage) {
            details.totalTokens = json.usage.total_tokens;
            details.promptTokens = json.usage.prompt_tokens;
            details.answerTokens = json.usage.completion_tokens;
        }

        //console.debug(4, json.choices, acumThink, "-", acumMsg, "-", acumTool.slice());
    }

    if (!done && !abort.aborted) {
        throw new Error("Unexpected end of stream without [DONE] mark.");
    }

    return {
        message: acumMsg,
        thinking: acumThink,
        toolCalls: acumTool,
        details
    };
}

export async function generateFakeAnswer(text, updateCurrent, abort) {
    let res = 'Sí. Puedes hacerlo únicamente con los módulos nativos de Node (`http` y `https`).\n\nEste ejemplo:\n\n* Escucha en `localhost:5174`.\n* Siempre envía la petición a una URL fija.\n* **Ignora** el path y query que envíe el cliente.\n* Reenvía el método HTTP (`GET`, `POST`, etc.).\n* Reenvía el body completo del cliente.\n* Refleja el status, headers y body de la respuesta.\n* Maneja CORS (incluyendo `OPTIONS`).\n\n```js\nconst http = require("http");\nconst https = require("https");\n\nconst TARGET_URL = new URL("https://api.ejemplo.com/endpoint");\n\nconst server = http.createServer((req, res) => {\n    // CORS\n    res.setHeader("Access-Control-Allow-Origin", "*");\n    res.setHeader("Access-Control-Allow-Methods", "*");\n    res.setHeader("Access-Control-Allow-Headers", "*");\n\n    if (req.method === "OPTIONS") {\n        res.writeHead(204);\n        res.end();\n        return;\n    }\n\n    const client = TARGET_URL.protocol === "https:" ? https : http;\n\n    const proxyReq = client.request(\n        {\n            protocol: TARGET_URL.protocol,\n            hostname: TARGET_URL.hostname,\n            port: TARGET_URL.port || undefined,\n            method: req.method,\n            path: TARGET_URL.pathname + TARGET_URL.search,\n            headers: {\n                ...req.headers,\n                host: TARGET_URL.host,\n            },\n        },\n        (proxyRes) => {\n            // Reflejar status\n            res.statusCode = proxyRes.statusCode;\n            res.statusMessage = proxyRes.statusMessage;\n\n            // Reflejar cabeceras\n            for (const [key, value] of Object.entries(proxyRes.headers)) {\n                if (value !== undefined) {\n                    res.setHeader(key, value);\n                }\n            }\n\n            // Mantener CORS\n            res.setHeader("Access-Control-Allow-Origin", "*");\n\n            // Reflejar body\n            proxyRes.pipe(res);\n        }\n    );\n\n    proxyReq.on("error", (err) => {\n        console.error(err);\n        res.writeHead(502, {\n            "Content-Type": "text/plain",\n            "Access-Control-Allow-Origin": "*",\n        });\n        res.end("Bad Gateway");\n    });\n\n    // Pasar el body del cliente al servidor destino\n    req.pipe(proxyReq);\n});\n\nserver.listen(5174, () => {\n    console.log("Proxy escuchando en http://localhost:5174");\n});\n```\n\n### Si el servidor destino comprime respuestas (gzip/br)\n\nNo necesitas hacer nada: el proxy simplemente pasa los bytes tal cual, junto con los headers (`Content-Encoding`, `Content-Length`, etc.).\n\n### Si quieres ocultar completamente al cliente\n\nPuedes incluso eliminar headers que no quieras reenviar:\n\n```js\nconst headers = {\n    ...req.headers,\n    host: TARGET_URL.host,\n};\n\ndelete headers.origin;\ndelete headers.referer;\ndelete headers.cookie;\n```\n\ny usar:\n\n```js\nheaders\n```\n\nen lugar de `req.headers`.\n\nEste patrón (`req.pipe(proxyReq)` y `proxyRes.pipe(res)`) es el más eficiente, ya que hace streaming y evita cargar el body completo en memoria.\n';
    let finalThink = "The user said '" + text + "'. I should reply the same.";

    if (Math.random() < 0.5) {
        res = "¡Hola! ¿En qué puedo ayudarte hoy? 😊";
    }

    let textTokens = res
        .split("    ")
        .map(str => str.split(" ").map((t, i) => i == 0 ? t : (" " + t)))
        .flatMap((tl, i) => i == 0 ? tl : ["    ", ...tl])
        .filter(t => t != "");

    let thinkTokens = finalThink
        .split("    ")
        .map(str => str.split(" ").map((t, i) => i == 0 ? t : (" " + t)))
        .flatMap((tl, i) => i == 0 ? tl : ["    ", ...tl])
        .filter(t => t != "");

    // Thinking
    await wait(1600, abort);

    let thinkWaitTime = 100, textWaitTime = 20;
    
    let newAcum = "";
    for (let i = 0; i < thinkTokens.length && !abort.aborted; i++) {
        newAcum += thinkTokens[i];
        updateCurrent("", newAcum);
        await wait(thinkWaitTime, abort);
    }
    
    newAcum = "";
    for (let i = 0; i < textTokens.length && !abort.aborted; i++) {
        newAcum += textTokens[i];
        updateCurrent(newAcum, finalThink);
        await wait(textWaitTime, abort);
    }

    let toolCalls = [];
    if (Math.random() < 0.4) {
        toolCalls = [{
            "index": 0,
            "id": "call_70fc0a0807564d4e9fcaf36a",
            "type": "function",
            "function": {
                "name": "calculate_numbers",
                "arguments": "{\"number1\": 5, \"operator\": \"+\", \"number2\": 6}"
            }
        }];
    }

    let details = {
        model: "fake-model",
        promptTokens: thinkTokens.length - 8,
        answerTokens: textTokens.length,
        totalTokens: thinkTokens.length + textTokens.length
    }

    return {
        message: res,
        thinking: finalThink,
        toolCalls,
        details
    };
}

export async function getCatalog(config) {
    let res;
    try {
        res = await fetch(config.proxy + "https://models.dev/api.json");
    }
    catch (e) {
        e.proxy = true;
        throw e;
    }
    
    if (!res.ok)
        throw new Error(errorMessage((await res.text()).slice(0, 1024)));

    let json = await res.json();
    
    return Object.fromEntries(Object.values(json)
        .map(val => [val.id, {
            id: val.id,
            name: val.name,
            api: val.api,
            npm: val.npm,
            models: Object.fromEntries(Object.values(val.models)
                .filter(m => {
                    if (m.status == "deprecated")
                        return false;
    
                    let api = m.provider?.npm ?? val.npm;
                    return [API_OPENAI, API_OPENAI_COMPATIBLE].includes(api);
                })
                .map(m => [m.id, {
                    id: m.id,
                    name: m.name,
                    provider: m.provider,
                    cost: m.cost,
                    modalities: m.modalities
                }]))
        }])
        .filter(([, val]) => Object.entries(val.models).length > 0)
    );
}

export function getModels(config, catalog) {
    if (!catalog)
        return [];
    
    let fullProvs = Object.entries(config.providers)
        .filter(([_, opts]) => opts.enabled)
        .map(([id, opts]) => [catalog[id], opts]);
    
    let models = fullProvs.flatMap(([prov, opts]) => 
        Object.values(prov?.models ?? {})
            .filter(m => opts.key || m.cost?.input === 0 && m.cost?.output === 0)
            .map(m => ({
                provider: prov.id,
                id: m.id,
                name: m.name,
                api: m.provider?.npm ?? prov.npm ?? API_OPENAI_COMPATIBLE,
                endpoint: m.provider?.api ?? prov.api ?? DEFAULT_ENDPOINT,
                attachments: m.modalities?.input ?? ["text"]
            }))
    );
    
    console.log(models);
    
    return models;
}

export function getDefaultConfig() {
    let tools = {};
    for (let tool of getDefaultTools()) {
        tools[tool.name] = {
            enabled: tool.defaultEnabled
        };

        for (let conf in (tool.config ?? {})) {
            tools[tool.name][conf] = tool.config[conf].default;
        };
    }

    return {
        model: {
            provider: "kilo",
            id: "kilo-auto/free",
            name: "Auto Free",
            api: API_OPENAI_COMPATIBLE,
            endpoint: DEFAULT_ENDPOINT,
            attachments: ["text"]
        },
        providers: {
            kilo: {
                enabled: true
            }
        },
        tools,
        mcp: [],
        proxy: location.hostname == "localhost" ? "http://localhost:5174/" : DEFAULT_PUBLIC_PROXY
    };
}

export function getConfig() {
    let config = getDefaultConfig();
    let stored = localStorage.getItem("chatbot-ia.config");
    if (stored != null) {
        return mergeObjects(config, JSON.parse(stored));
    }

    localStorage.setItem("chatbot-ia.config", JSON.stringify(config));
    return config;
}

function mergeObjects(target, source) {
    let obj = Object.assign({}, target);

    for (let key in source) {
        if (typeof obj[key] != "object" || Array.isArray(obj[key]))
            obj[key] = source[key];
        else
            obj[key] = mergeObjects(obj[key], source[key]);
    }

    return obj;
}

export function saveConfig(config) {
    localStorage.setItem("chatbot-ia.config", JSON.stringify(config));
}

export async function checkProxy(config) {
    try {
        return (await fetch(config.proxy)).ok;
    }
    catch (e) {
        console.warn("Inaccessible proxy", e);
        return false;
    }
}
/*
export async function fetchProxy(config, url, options) {
    let newUrl;
    try {
        newUrl = new URL(config.proxy + url);
        if (newUrl.username || newUrl.password)
            throw new TypeError("URL contains embedded credentials.");
    }
    catch (e) {
        throw e;
    }

    if (options?.body != null) {
        if (typeof options.body != "string" &&
          !(options.body instanceof ArrayBuffer || 
            options.body instanceof Blob || 
            options.body instanceof DataView || 
            options.body instanceof File || 
            options.body instanceof FormData || 
            options.body instanceof Uint8Array || 
            options.body instanceof URLSearchParams || 
            options.body instanceof ReadableStream))
            throw new TypeError("Invalid body property");
    }

    try {
        return await fetch(newUrl.href, options);
    }
    catch (e) {
        if (e instanceof TypeError) {
            let url = new URL(config.proxy + url);
        }
    }
}*/

export function newChat() {
    let chats = getChats();

    let maxId = -1;
    for (let chat of chats) {
        maxId = Math.max(maxId, chat.id);
    }

    let chat = {
        id: maxId + 1,
        title: "Chat #" + (maxId + 2)
    };

    chats.unshift(chat);
    localStorage.setItem("chatbot-ia.chats", JSON.stringify(chats));

    return chat;
}

export function getChats() {
    migrateChats(); // Temporary

    let chats = JSON.parse(localStorage.getItem("chatbot-ia.chats") ?? "[]");
    return chats;
}

export function renameChat(chat, newName) {
    let chats = getChats();

    chat.title = newName;

    chats.splice(chats.findIndex(ch => ch.id == chat.id), 1, chat);
    localStorage.setItem("chatbot-ia.chats", JSON.stringify(chats));
}

export function deleteChat(chat) {
    let chats = getChats();

    chats.splice(chats.findIndex(ch => ch.id == chat.id), 1);
    localStorage.setItem("chatbot-ia.chats", JSON.stringify(chats));

    let dbRef = {};
    deleteMessages(dbRef, chat, 0, 2147483647)
        .catch(err => console.error("Error al eliminar mensajes de chat borrado:", err))
        .finally(() => closeDB(dbRef));
}

function migrateChats() {
    let oldChats = localStorage.getItem("chats");
    if (oldChats) {
        localStorage.setItem("chatbot-ia.chats", oldChats);
        localStorage.removeItem("chats");
    }
}

function openDB(db) {
    return new Promise((res, rej) => {
        if (db != null) {
            res(db);
            return;
        }

        let dbRequest = indexedDB.open("ChatbotDB", 2);
        dbRequest.onerror = () => {
            rej(dbRequest.error);
        };
        dbRequest.onupgradeneeded = evt => {
            let db = dbRequest.result;
            let tx = dbRequest.transaction;
  
            if (evt.oldVersion < 1) {
                let store = db.createObjectStore("messages", {
                    keyPath: "id",
                    autoIncrement: true
                });
    
                store.createIndex("chatMsgIdx", "chatIdx", {unique: true});
            }

            // Migration, temporary
            if (evt.oldVersion < 2) {
                let store = tx.objectStore("messages");

                let curRequest = store.openCursor();
                curRequest.onsuccess = () => {
                    let cursor = curRequest.result;
                    if (!cursor) return;

                    let msg = cursor.value;
                    
                    if (msg.message.extra?.tool_calls) {
                        msg.message.toolCalls = msg.message.extra.tool_calls;
                        for (let call of msg.message.toolCalls)
                            delete call.result; // Leftover key from a bug
                    }
                    if (msg.message.extra?.tool_call_id)
                        msg.message.callId = msg.message.extra.tool_call_id;
                    if (msg.message.role == "tool")
                        msg.message.isError = msg.message.message.startsWith("Tool error: ");

                    delete msg.message.extra;
                    delete msg.message.idx;

                    cursor.update(msg);
                    cursor.continue();
                };
            }
        };
        dbRequest.onsuccess = evt => {
            res(evt.target.result);
        }
    });
}

export async function getChatMessages(chat) {
    return new Promise(async (resolve, reject) => {
        let lowerBound = chat.id.toString().padStart(10, "0");
        let upperBound = (chat.id + 1).toString().padStart(10, "0");

        try {
            let db = await openDB();
            let req = db.transaction(["messages"])
                .objectStore("messages")
                .index("chatMsgIdx")
                .getAll(IDBKeyRange.bound(lowerBound, upperBound, false, true));
            
            req.onsuccess = () => {
                db.close();
                resolve(req.result.map(dbMsg => dbMsg.message));
            };
    
            req.onerror = reject;
            db.onerror = reject;
        }
        catch (err) {
            reject(err);
        }
    });
}

export function storeNewMessage(dbRef, chat, message, msgIdx) {
    let msgsObj = {
        chatId: chat.id,
        chatIdx: chat.id.toString().padStart(10, "0") + "-" + msgIdx.toString().padStart(10, "0"),
        message: message
    };

    return new Promise(async (resolve, reject) => {
        try {
            let db = await openDB(dbRef.current);
            dbRef.current = db;

            let req = db.transaction(["messages"], "readwrite")
                .objectStore("messages")
                .add(msgsObj);
            
            req.onsuccess = () => {
                db.onerror = null;
                resolve();
            };
    
            req.onerror = reject;
            db.onerror = reject;
        }
        catch (err) {
            reject(err);
        }
    });
}

export function deleteMessages(dbRef, chat, firstMsg, lastMsg) {
    let chatPart = chat.id.toString().padStart(10, "0");
    let lowerChatIdx = chatPart + "-" + firstMsg.toString().padStart(10, "0");
    let upperChatIdx = chatPart + "-" + lastMsg.toString().padStart(10, "0");

    return new Promise(async (resolve, reject) => {
        try {
            let db = await openDB(dbRef.current);
            dbRef.current = db;

            let store = db.transaction(["messages"], "readwrite")
                .objectStore("messages");

            let req = store.index("chatMsgIdx")
                .getAllKeys(IDBKeyRange.bound(lowerChatIdx, upperChatIdx));
            
            req.onsuccess = () => {
                let proms = [];
                for (let key of req.result) {
                    let req2 = store.delete(key);
                    proms.push(new Promise((res, rej) => {
                        req2.onsuccess = res;
                        req2.onerror = rej;
                    }));
                }

                Promise.all(proms)
                    .then(() => db.onerror = null)
                    .then(resolve)
                    .catch(reject);
            };

            req.onerror = reject;
            db.onerror = reject;
        }
        catch (err) {
            reject(err);
        }
    });
}

export function closeDB(dbRef) {
    dbRef.current?.close?.();
    dbRef.current = null;
}

export async function readFile(path) {
    if (!navigator.storage?.getDirectory)
        throw new Error("No virtual file system available: the browser doesn't support OPFS.");

    if (!path.startsWith("/"))
        throw new Error("Path must start with /");
    
    let root = await navigator.storage.getDirectory();
    let parts = path.split("/").slice(1);
    let current = root, i = 0;

    try { 
        for (; i < parts.length - 1; i++) {
            current = await current.getDirectoryHandle(parts[i]);
        }
    }
    catch (e) {
        let step = parts.slice(0, i + 1).join("/");
        if (e.name == "NotFoundError")
            throw new Error("Intermediate directory doesn't exist: /" + step);
        if (e.name == "TypeMismatchError")
            throw new Error("Intermediate step is actually a file: /" + step);
        throw new Error(`Error while traversing path at step "/${step}": ${e.message}`);
    }

    try {
        if (parts[parts.length - 1] == "")
            throw new DOMException("", "TypeMismatchError");
        
        let file = await current.getFileHandle(parts[parts.length - 1]);
        let f = await file.getFile(), data;

        if (f.type.startsWith("text/") || f.type.endsWith("json") || f.type.endsWith("xml"))
            data = await f.text();
        else
            data = new Uint8Array(await f.arrayBuffer());

        return {
            name: f.name,
            type: f.type,
            size: f.size,
            data
        }
    }
    catch (e) {
        if (e.name == "TypeMismatchError") {
            try {
                let dir = current;
                if (parts[parts.length - 1] != "")
                    dir = await current.getDirectoryHandle(parts[parts.length - 1]);
                let data = [];
                
                for await (let entry of dir.entries()) {
                    data.push(entry);
                }
    
                return {
                    name: dir.name,
                    type: "inode/directory",
                    size: 0,
                    data
                };
            }
            catch (e2) {
                e = e2;
            }
        }
        
        if (e.name == "NotFoundError") {
            throw new Error("File or directory not found.");
        }
        else if (e instanceof TypeError) {
            throw new Error("Invalid name in path.");
        }
        else {
            throw new Error("Unknown error while reading: " + e.message);
        }
    }
}

export async function writeFile(path, content, createDirs = true) {
    if (!navigator.storage?.getDirectory)
        throw new Error("No virtual file system available: the browser doesn't support OPFS.");

    if (!path.startsWith("/"))
        throw new Error("Path must start with /");
    
    let root = await navigator.storage.getDirectory();
    let parts = path.split("/").slice(1);
    let current = root, i = 0;
    
    try {
        for (; i < parts.length - 1; i++) {
            current = await current.getDirectoryHandle(parts[i], {create: createDirs});
        }
    }
    catch (e) {
        let step = parts.slice(0, i + 1).join("/");
        if (e.name == "NotFoundError")
            throw new Error("Intermediate directory doesn't exist (pass createDirs = true for creating them): /" + step);
        if (e.name == "TypeMismatchError")
            throw new Error("Intermediate step is actually a file: /" + step);
        throw new Error(`Error while traversing path at step "/${step}": ${e.message}`);
    }

    let f;
    try {
        if (parts[parts.length - 1] == "")
            throw new DOMException("", "TypeMismatchError");
        
        let file = await current.getFileHandle(parts[parts.length - 1], {create: true});
        f = await file.createWritable();

        await f.write(content);
        await f.close();
        f = null;
    }
    catch (e) {
        if (e.name == "TypeMismatchError") {
            throw new Error("Invalid file path: it's a directory.");
        }
        else if (e instanceof TypeError) {
            throw new Error("Invalid name in path.");
        }
        if (e.name == "QuotaExceededError") {
            throw new Error("Browser quota exceeded.");
        }
        else {
            throw new Error("Unknown error while writing: " + e.message);
        }
    }
    finally {
        if (f) 
            await f.abort().catch(() => {});
    }
}

export async function* getStreamedEvents(events) {
    let decoder = new TextDecoder();
    let textPart = "";

    try {
        for await (const chunk of events) {
            textPart += decoder.decode(chunk.buffer, {stream: true});
    
            //console.debug(1, textPart);
    
            while (textPart.indexOf("\n\n") > -1) {
                let partLines = textPart.substring(0, textPart.indexOf("\n\n")).split("\n");
                //console.debug(2, partLines);
                let i = 0, type, content;
                if (partLines[0].startsWith("event: ")) {
                    type = partLines[i].substring(7);
                    i++;
                }
                if (partLines[i].startsWith("data: ")) {
                    content = partLines[i].substring(6);
                    for (i++; i < partLines.length; i++) {
                        if (!partLines[i].startsWith("data: "))
                            break;
                        content += "\n" + partLines[i].substring(6);
                    }
    
                    //console.debug(3, content);
                }

                // CONTENIDO

                if (content || type) {
                    yield {
                        type,
                        content
                    };
                }
    
                textPart = textPart.substring(textPart.indexOf("\n\n") + 2);
            }
        }
    }
    catch (err) {
        if (err.toString().includes("AbortError")) {
            return;
        }
        else throw err;
    }
}

function errorMessage(body) {
    try {
        let json = JSON.parse(body);

        if (typeof json.error == "object") {
            let parts = [], err = json.error;
            if (err.message)
                parts.push(err.message);
            if (err.metadata?.raw) {
                try {
                    let meta = JSON.parse(err.metadata.raw);
                    if (meta.error?.message)
                        parts.push(meta.error.message);
                    else
                        parts.push(err.metadata.raw);
                }
                catch (_) {
                    parts.push(err.metadata.raw);
                }
            }

            if (parts.length > 0)
                return parts.join(": ");

            return JSON.stringify(err);
        }

        let parts = [];
        if (typeof json.error == "string")
            parts.push(json.error);
        if (typeof json.message == "string")
            parts.push(json.message);

        if (parts.length > 0)
            return parts.join(": ");

        return JSON.stringify(json);
    }
    catch (error) {
        console.error(body);
        return body.slice(0, 256);
    }
}

export function calculateSize(bytes) {
    if (bytes == 0) return "0 B";

    let log = Math.log10(bytes);
    let ind = Math.floor(log / 3);
    let size = (bytes / Math.pow(10, ind * 3)).toFixed(2 - Math.floor(log) % 3);

    let units = [" B", " KB", " MB", " GB", " TB", " PB", " EB"];
    return size + units[ind];
}

export function setVariedInterval(func, signal, cleanup, start, ...times) {
    setTimeout(async () => {
        if (signal?.aborted)
            return;

        for (let time of times) {
            let int = setInterval(func, time[0]);
            await wait(time[1], signal);
            clearInterval(int);

            if (signal?.aborted)
                break;
        }

        cleanup?.();
    }, start);
}

function wait(ms, abort) {
    return new Promise(res => {
        abort?.addEventListener?.("abort", res);
        setTimeout(() => {
            abort?.removeEventListener?.("abort", res);
            res();
        }, ms);
    });
}