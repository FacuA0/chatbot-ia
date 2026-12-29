import Tool from "./dummy_tool";
import {readFile, writeFile} from "../utils";

export default class JsCodeTool extends Tool {
    name = "js_code";
    description = "Execute JavaScript code in a semi-isolated environment that includes standard Web built-ins, a limited fetch(url) without options, and file manipulation in the virtual file system. You have no access to the DOM, user-facing or device info APIs.\n\n" +
        "All standard JavaScript-specific (non-Web-related) built-ins are included (like Math, JSON, typed arrays, etc.). Extra functions included are:\n" +
        "- readFile(path): async, reads the whole content of a file given an absolute path (starting with /) and returns its contents either as a string (if text content) or as Uint8Array (if binary content).\n" +
        "- writeFile(path, contents, createDirs): async, writes the contents passed (both string and Uint8Array are allowed) into the file identified by its absolute path, replacing whatever it had before. By default it creates any intermediate missing directory to the file target. To avoid that, pass createDirs (boolean) as false (instead it will throw an error if some dir is missing).\n" +
        "- statFile(path): async, returns an object with the name, type and size of the file denoted by the absolute path given.\n\n" +
        "Additional Web API objects include Console, atob/btoa, Streams API, Compression/Decompression, File/Blob/FileReader, TextEncoder/Decoder, URL, set/clearTimeout and set/clearInterval, structuredClone, among others. The code's execution is limited to a 20-second timeout.";
    parameters = {
        type: "object",
        properties: {
            code: {
                type: "string",
                description: "The JavaScript code to run. It must be in the same format as a string provided to new AsyncFunction(). It returns whatever final value returned that function along with its console log. Accepts awaits."
            }
        },
        required: ["code"]
    };
    config = null;
    defaultEnabled = false;

    async execute(args, config, extra) {
        if (typeof args.code != "string")
            throw new Error("Invalid `code` (must be a string)");

        console.log("Args", args);

        let logs = [], logsSkipped = 0, consCount = new Map();
        let consoleObj = {
            assert(condition, ...val) {
                if (!condition) {
                    this.error("Assertion failed:", ...val);
                }
            },
            error(...val) {
                this.log("ERROR:", ...val);
            },
            log(...val) {
                if (logs.length == 1000) {
                    logs.splice(500, 1);
                    logsSkipped++;
                }
                
                logs.push(val.join(" ") + "\n");
            },
            debug(...val) {
                this.log("DEBUG:", ...val);
            },
            info(...val) {
                this.log("INFO:", ...val);
            },
            warn(...val) {
                this.log("WARN:", ...val);
            },
            clear() {
                logs.length = 0;
            },
            count(label) {
                label = (label ?? "default") + "";

                let num = (consCount.get(label) ?? 0) + 1;
                this.log(label + ":", num);
                consCount.set(label, num);
            },
            countReset(label) {
                consCount.delete((label ?? "default") + "");
            }
        }

        let nonce = Math.random();

        function addFunctions() {
            window.console = {
                async assert(condition, ...val) {
                    return await callFunction("console_assert", { condition, val });
                },
                async error(...val) {
                    return await callFunction("console_error", { val });
                },
                async log(...val) {
                    return await callFunction("console_log", { val });
                },
                async debug(...val) {
                    return await callFunction("console_debug", { val });
                },
                async info(...val) {
                    return await callFunction("console_info", { val });
                },
                async warn(...val) {
                    return await callFunction("console_warn", { val });
                },
                async clear() {
                    return await callFunction("console_clear", {});
                },
                async count(label) {
                    return await callFunction("console_count", { label });
                },
                async countReset(label) {
                    return await callFunction("console_countReset", { label });
                }
            };
            
            window.readFile = async function(path) {
                return await callFunction("file_read", {path});
            };
    
            window.writeFile = async function(path, contents, createDirs) {
                return await callFunction("file_write", {path, contents, createDirs});
            };
    
            window.statFile = async function(path) {
                return await callFunction("file_stat", {path});
            };
            
            window.fetch = async function(url) {
                let res = await callFunction("fetch", {url});
                return new Response(res.body.size > 0 ? res.body : null, {status: res.status});
            };
            
            window.callNotification = function(name, data) {
                parent.postMessage({
                    type: name,
                    nonce,
                    data
                }, "*");
            }
            
            window.callFunction = async function(name, args) {
                let id = _eventId++;
                
                return new Promise((res, rej) => {
                    function listen(e) {
                        if (e.data.id !== id || e.source != parent || e.data?.nonce !== nonce)
                            return;
    
                        if (e.data?.type == "return")
                            res(e.data?.data);
                        else if (e.data?.type == "error")
                            rej(e.data?.data);
                        else {
                            callNotification("console_error_priv", ["Invalid format received from parent:", e.data]);
                            rej(new Error("Unexpected return format"));
                        }
                        
                        window.removeEventListener("message", listen);
                    }
                    
                    window.addEventListener("message", listen);
                    parent.postMessage({
                        type: name,
                        nonce,
                        id,
                        args
                    }, "*");
                });
            }
        }
        /*
        let global = {
            ...apis,
            readFile: read,
            writeFile: write,
            statFile: stat,
            fetch: innerFetch,
            console: consoleObj
        };*/

        function removeObjects() {
            let apis = {
                CompressionStream, DecompressionStream,
                TextDecoder, TextDecoderStream, TextEncoder, TextEncoderStream,
                Headers, Request, Response,
                File, Blob, FileReader,
                ReadableStream, ReadableStreamDefaultReader, ReadableStreamDefaultController,
                WritableStream, WritableStreamDefaultWriter, WritableStreamDefaultController,
                TransformStream, TransformStreamDefaultController,
                ByteLengthQueuingStrategy, CountQueuingStrategy,
                ReadableStreamBYOBReader, ReadableByteStreamController, ReadableStreamBYOBRequest,
                URL, URLSearchParams, URLPattern: window.URLPattern,
                atob, btoa, setTimeout, setInterval, clearTimeout, clearInterval, requestIdleCallback,
                structuredClone,
                JSON, Math, Object, Array, Function, Symbol, String, RegExp, Boolean, Number, BigInt, Date,
                Temporal: window.Temporal, isFinite, isNaN, parseFloat, parseInt, decodeURI, decodeURIComponent,
                encodeURI, encodeURIComponent, Reflect, Proxy,
                Map, Set, WeakMap, WeakSet, DataView, Atomics, WeakRef, FinalizationRegistry,
                Iterator, AsyncIterator: window.AsyncIterator, Promise, Generator: window.Generator,
                AsyncGenerator: window.AsyncGenerator, DisposableStack, AsyncDisposableStack,
                Error, AggregateError, RangeError, ReferenceError, SuppressedError, SyntaxError, TypeError, URIError,
                Uint8Array, Uint8ClampedArray, Uint16Array, Uint32Array, BigUint64Array,
                Int8Array, Int16Array, Int32Array, BigInt64Array,
                Float16Array: window.Float16Array, Float32Array, Float64Array, ArrayBuffer
            };
            
            for (let [win, desc] of Object.entries(Object.getOwnPropertyDescriptors(window))) {
                if (apis[win] != null || !desc.configurable)
                    continue;
                
                if (!["window", "self", "frames", "globalThis", "parent", "removeObjects", "addFunctions"].includes(win)) {
                    Object.defineProperty(window, win, {
                        value: undefined
                    });
                }
            }
        }

        function logsToText() {
            if (logsSkipped > 0) {
                let p1 = logs.slice(0, 500).join("");
                let p2 = logs.slice(500).join("");
                return `${p1}... ${logsSkipped} logs skipped ...\n${p2}`;
            }
            return logs.join("");
        }

        function logHeader() {
            let count = logs.length + logsSkipped;
            let total = logsSkipped > 0 ? " total" : "";
            let entries = logs.length == 1 ? " entry" : " entries";
            let skipped = logsSkipped > 0 ? `, ${logsSkipped} skipped` : "";
            return `${count}${total}${entries}${skipped}`;
        }

        let jsCode = args.code;

        let ret;
        try {
            ret = await new Promise((res, rej) => {
                let iframe = document.createElement("iframe");

                iframe.sandbox = "allow-scripts";
                iframe.srcdoc = `<!DOCTYPE html><script>${removeObjects}\nremoveObjects();\n\nlet _eventId = 1, nonce = ${nonce};\n${addFunctions}\naddFunctions();\n\ncallFunction("get_code", {}).then(code => {console.log('Received code: ', code.slice(0, 500)); let Af = (async function() {}).constructor; return new Af(code)();}).then(res => callNotification("return", res)).catch(err => callNotification("error", err));</script>`;
                iframe.style.display = "none";
    
                async function listener(e) {
                    console.log(e);
                    if (e.source !== iframe.contentWindow || e.data?.nonce !== nonce)
                        return;

                    if (e.origin != "null") {
                        cleanup();
                        rej(new Error("iframe navigated away from its default origin"));
                    }

                    try {
                        let type = e.data?.type ?? "";
                        let args = e.data?.args ?? {};
                        
                        if (type == "get_code") {
                            replyReturn(jsCode);
                        }
                        else if (type == "file_read") {
                            let path = args?.path;
                            if (typeof path != "string") {
                                replyThrow(new Error("Invalid `path` arg (must be a string)"));
                                return;
                            }
                            
                            let file = await readFile(path);
                            let data = file.type == "inode/directory" ?
                                file.data.map(([name, handle]) => [name, handle.kind]) : file.data;
                            
                            replyReturn(data);
                        }
                        else if (type == "file_write") {
                            let {path, contents, createDirs} = args ?? {};
                            if (typeof path != "string") {
                                replyThrow(new Error("Invalid `path` arg (must be a string)"));
                                return;
                            }
                            if (typeof contents != "string" && !(contents instanceof Uint8Array)) {
                                replyThrow(new Error("Invalid `contents` arg (must be a string or Uint8Array)"));
                                return;
                            }
                            if (createDirs != null && typeof createDirs != "boolean") {
                                replyThrow(new Error("Invalid `createDirs` arg (must be a boolean)"));
                                return;
                            }
                            
                            await writeFile(path, contents, createDirs);
                            replyReturn();
                        }
                        else if (type == "file_stat") {
                            let path = args?.path;
                            if (typeof path != "string") {
                                replyThrow(new Error("Invalid `path` arg (must be a string)"));
                                return;
                            }
                            
                            let file = await readFile(path);
                            replyReturn({
                                name: file.name,
                                type: file.type,
                                size: file.size
                            });
                        }
                        else if (type == "fetch") {
                            let url = args?.url;
                            if (typeof url != "string") {
                                replyThrow(new Error("Invalid `url` arg (must be a string)"));
                                return;
                            }

                            try {
                                let u = new URL(url);
                                if (u.protocol != "http:" && u.protocol != "https:")
                                    throw new Error("Only http: and https: schemes are accepted")
                            }
                            catch (err2) {
                                replyThrow(new Error("Invalid `url` arg: " + err2));
                                return;
                            }

                            try {
                                let res = await fetch(config.proxy + url, {signal: extra.abort.signal});
                                replyReturn({
                                    status: res.status,
                                    body: await res.blob()
                                });
                            }
                            catch (err2) {
                                replyThrow(err2);
                            }
                        }
                        else if (type == "console_assert") {
                            let {condition, val} = args;
                            if (!Array.isArray(val)) {
                                replyThrow(new Error("Invalid `val` arg (must be an array)"));
                                return;
                            }
                            
                            consoleObj.assert(condition, ...val);
                            replyReturn();
                        }
                        else if (type == "console_error") {
                            if (!Array.isArray(args.val)) {
                                replyThrow(new Error("Invalid `val` arg (must be an array)"));
                                return;
                            }
                            
                            consoleObj.error(...args.val);
                            replyReturn();
                        }
                        else if (type == "console_log") {
                            if (!Array.isArray(args.val)) {
                                replyThrow(new Error("Invalid `val` arg (must be an array)"));
                                return;
                            }
                            
                            consoleObj.log(...args.val);
                            replyReturn();
                        }
                        else if (type == "console_debug") {
                            if (!Array.isArray(args.val)) {
                                replyThrow(new Error("Invalid `val` arg (must be an array)"));
                                return;
                            }
                            
                            consoleObj.debug(...args.val);
                            replyReturn();
                        }
                        else if (type == "console_info") {
                            if (!Array.isArray(args.val)) {
                                replyThrow(new Error("Invalid `val` arg (must be an array)"));
                                return;
                            }
                            
                            consoleObj.info(...args.val);
                            replyReturn();
                        }
                        else if (type == "console_warn") {
                            if (!Array.isArray(args.val)) {
                                replyThrow(new Error("Invalid `val` arg (must be an array)"));
                                return;
                            }
                            
                            consoleObj.warn(...args.val);
                            replyReturn();
                        }
                        else if (type == "console_clear") {
                            consoleObj.clear();
                            replyReturn();
                        }
                        else if (type == "console_count") {
                            let label = args.label;
                            consoleObj.count(label);
                            replyReturn();
                        }
                        else if (type == "console_countReset") {
                            let label = args.label;
                            consoleObj.countReset(label);
                            replyReturn();
                        }
                        else if (type == "console_error_priv") {
                            if (!Array.isArray(args.val)) {
                                replyThrow(new Error("Invalid `val` arg (must be an array)"));
                                return;
                            }
                            
                            console.error(...args.val);
                            replyReturn();
                        }
                        else if (type == "return") {
                            cleanup();
                            res(e.data.data);
                        }
                        else if (type == "error") {
                            cleanup();
                            rej(e.data.data);
                        }
                        else {
                            replyThrow(new Error("Invalid type argument"));
                        }
                    }
                    catch (err) {
                        //console.error("JS call processing error:", err);
                        replyThrow(err);
                    }

                    function replyReturn(val) {
                        iframe.contentWindow?.postMessage({
                            type: "return",
                            nonce,
                            id: e.data?.id,
                            data: val
                        }, "*");
                        console.log("parent return", val, "for", e.data?.id);
                    }

                    function replyThrow(err) {
                        iframe.contentWindow?.postMessage({
                            type: "error",
                            nonce,
                            id: e.data?.id,
                            data: err
                        }, "*");
                        console.log("parent throw", err, "for", e.data?.id);
                    }
                }
                
                window.addEventListener("message", listener);
                document.body.appendChild(iframe);

                let abortFunc = () => {
                    cleanup();
                    rej(new Error("Operation aborted during execution."));
                };

                extra.abort.signal.addEventListener("abort", abortFunc);

                let timeout = setTimeout(() => {
                    cleanup();
                    rej(new Error("Timeout reached."));
                }, 20000);

                function cleanup() {
                    window.removeEventListener("message", listener);
                    iframe.remove();
                    
                    extra.abort.signal.removeEventListener("abort", abortFunc);
                    clearTimeout(timeout);
                }
            });
        }
        catch (e) {
            console.error(e);
            if (e instanceof SyntaxError) {
                throw e;
            }

            throw new Error(`Uncaught error while code was running: ${e}\n\nConsole (${logHeader()}):\n${logsToText()}`);
        }
        
        return `Console (${logHeader()}):\n${logsToText()}\nReturn: ${ret}`;
    }

    getCallSummary(args) {
        return args.code;
    }
}

