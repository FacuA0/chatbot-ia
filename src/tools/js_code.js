import Tool from "./dummy_tool";
import {readFile, writeFile} from "../utils";

export default class JsCodeTool extends Tool {
    name = "js_code";
    description = "Execute JavaScript code in a semi-isolated environment that includes standard Web built-ins, a limited fetch(url) without options, and file manipulation in the virtual file system. You have no access to the DOM, user-facing or device info APIs.\n\n" +
        "All standard JavaScript-specific (non-Web-related) built-ins are included (like Math, JSON, typed arrays, etc.). Extra functions included are:\n" +
        "- readFile(path): async, reads the whole content of a file given an absolute path (starting with /) and returns its contents either as a string (if text content) or as Uint8Array (if binary content).\n" +
        "- writeFile(path, contents, createDirs): async, writes the contents passed (both string and Uint8Array are allowed) into the file identified by its absolute path, replacing whatever it had before. By default it creates any intermediate missing directory to the file target. To avoid that, pass createDirs (boolean) as false (instead it will throw an error if some dir is missing).\n" +
        "- statFile(path): async, returns an object with the name, type and size of the file denoted by the absolute path given.\n\n" +
        "Additional Web API objects include Console, atob/btoa, Streams API, Compression/Decompression, File/Blob/FileReader, TextEncoder/Decoder, URL, set/clearTimeout and set/clearInterval, structuredClone, among others.";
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

    async execute(args, config) {
        if (typeof args.code != "string")
            throw new Error("Invalid `code` (must be a string)");

        console.log("Args", arguments);

        let logTxt = "", logCount = 0, consCount = new Map();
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
                logTxt += val.join(" ") + "\n";
                logCount++;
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
                logTxt = "";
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

        function addFunctions() {
            window.console = {
                assert(condition, ...val) {
                    return await callFunction("console_assert", { condition, val });
                },
                error(...val) {
                    return await callFunction("console_error", { val });
                },
                log(...val) {
                    return await callFunction("console_log", { val });
                },
                debug(...val) {
                    return await callFunction("console_debug", { val });
                },
                info(...val) {
                    return await callFunction("console_info", { val });
                },
                warn(...val) {
                    return await callFunction("console_warn", { val });
                },
                clear() {
                    return await callFunction("console_clear", {});
                },
                count(label) {
                    return await callFunction("console_count", { label });
                },
                countReset(label) {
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
                return new Response(res.body, {status: res.staus});
            };
            
            window.callNotification = function(name, data) {
                parent.postMessage({
                    type: name,
                    data
                });
            }
            
            window.callFunction = (name, args) {
                let id = _eventId++;
                
                return new Promise((res, rej) => {
                    function listen(e) {
                        if (e.data.id !== id)
                            return;
    
                        if (e.data.type == "return")
                            res(e.data.data);
                        else if (e.data.type == "error")
                            rej(e.data.data);
                        else {
                            callNotification("console_error_priv", ["Invalid format received from parent:", e.data]);
                            rej(new Error("Unexpected return format"));
                        }
                        
                        window.removeEventListener("message", listen);
                    }
                    
                    window.addEventListener("message", listen);
                    parent.postMessage({
                        type: name,
                        id,
                        args
                    });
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
                EventSource,
                ReadableStream, ReadableStreamDefaultReader, ReadableStreamDefaultController,
                WritableStream, WritableStreamDefaultWriter, WritableStreamDefaultController,
                TransformStream, TransformStreamDefaultController,
                ByteLengthQueuingStrategy, CountQueuingStrategy,
                ReadableStreamBYOBReader, ReadableByteStreamController, ReadableStreamBYOBRequest,
                URL, URLSearchParams, URLPattern,
                atob, btoa, setTimeout, setInterval, clearTimeout, clearInterval, requestIdleCallback,
                structuredClone,
                JSON, Math, Object, Function, Symbol, String, RegExp, Boolean, Number, BigInt, Date, Temporal,
                isFinite, isNaN, parseFloat, parseInt, decodeURI, decodeURIComponent,
                encodeURI, encodeURIComponent,
                Map, Set, WeakMap, WeakSet, DataView, Atomics, WeakRef, FinalizationRegistry,
                Iterator, AsyncIterator: window.AsyncIterator, Promise, Generator: window.Generator,
                AsyncGenerator: window.AsyncGenerator, DisposableStack, AsyncDisposableStack,
                Error, AggregateError, RangeError, ReferenceError, SuppressedError, SyntaxError, TypeError, URIError,
                Uint8Array, Uint8ClampedArray, Uint16Array, Uint32Array, BigUint64Array,
                Int8Array, Int16Array, Int32Array, BigInt64Array,
                Float16Array, Float32Array, Float64Array, ArrayBuffer
            };
            
            for (let [win, desc] of Object.entries(Object.getOwnPropertyDescriptors(window))) {
                if (apis[win] != null || !desc.configurable)
                    continue;
                
                if (!["window", "self", "frames", "globalThis"].includes(win)) {
                    Object.defineProperty(window, win, {
                        value: undefined
                    });
                }
            }
        }

        let ret;
        try {
            let ret = await new Promise((res, rej) => {
                let iframe = document.createElement("iframe");
                
                iframe.src = `javascript:${removeObjects()}\nremoveObjects();\n\n${addFunctions}\naddFunctions();\n\ncallFunction("get_code", {}).then(code => {let Af = (async function() {}).constructor; return new Af(code)();}).then(res => callNotification("return", res)).catch(err => callNotification("error", err));`;
                iframe.style.display = "none";
    
                async function listener(e) {
                    if (e.source !== iframe.contentWindow)
                        return;

                    try {
                        let type = e.data.type ?? "";
                        let args = e.data.args ?? {};
                        
                        if (type == "get_code") {
                            replyReturn(args.code);
                        }
                        else if (type == "file_read") {
                            let path = args?.path;
                            if (typeof path != "string") {
                                replyThrow(new Error("Invalid `path` arg (must be a string)"));
                                return;
                            }
                            
                            let file = await readFile(path);
                            replyReturn(file.data);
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
                            if (typeof createDirs != "boolean") {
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
                                new URL(url);
                            }
                            catch (err2) {
                                replyThrow(new Error("Invalid `url` arg: " + err2));
                            }

                            try {
                                let res = await fetch(config.proxy + url);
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
                            consoleObj.assert(condition, ...val);
                            replyReturn();
                        }
                        else if (type == "console_error") {
                            consoleObj.error(args.val);
                            replyReturn();
                        }
                        else if (type == "console_log") {
                            consoleObj.log(args.val);
                            replyReturn();
                        }
                        else if (type == "console_debug") {
                            consoleObj.debug(args.val);
                            replyReturn();
                        }
                        else if (type == "console_info") {
                            consoleObj.info(args.val);
                            replyReturn();
                        }
                        else if (type == "console_warn") {
                            consoleObj.warn(args.val);
                            replyReturn();
                        }
                        else if (type == "console_clear") {
                            consoleObj.clear();
                            replyReturn();
                        }
                        else if (type == "console_count") {
                            let label = args.label;
                            if (typeof label != "string") {
                                replyThrow(new Error("Invalid `label` arg (must be a string)"));
                                return;
                            }
                            
                            consoleObj.count(label);
                            replyReturn();
                        }
                        else if (type == "console_countReset") {
                            let label = args.label;
                            if (typeof label != "string") {
                                replyThrow(new Error("Invalid `label` arg (must be a string)"));
                                return;
                            }
                            
                            consoleObj.countReset(label);
                            replyReturn();
                        }
                        else if (type == "return") {
                            window.removeEventListener("message", listener);
                            document.body.remove(iframe);
                            
                            res(e.data.data);
                        }
                        else if (type == "error") {
                            window.removeEventListener("message", listener);
                            document.body.remove(iframe);
                            
                            rej(e.data.data);
                        }
                        else {
                            replyThrow(new Error("Invalid type argument"));
                        }
                    }
                    catch (err) {
                        console.error("JS call processing error:", err);
                        replyThrow(new Error("Internal error ocurred when processing " + type));
                    }

                    function replyReturn(val) {
                        iframe.contentWindow.postMessage({
                            type: "return",
                            id: e.data.id,
                            data: val
                        });
                    }

                    function replyThrow(err) {
                        iframe.contentWindow.postMessage({
                            type: "error",
                            id: e.data.id,
                            data: err
                        });
                    }
                }
                
                window.addEventListener("message", listener);
                document.body.appendChild(iframe);
            });
        }
        catch (e) {
            console.error(e);
            if (e instanceof SyntaxError) {
                throw e;
            }

            throw new Error(`Uncaught error while code was running: ${e}\n\nConsole (${logCount}${logCount == 1 ? " entry" : " entries"}):\n${logTxt}`);
        }
        
        return `Console (${logCount}${logCount == 1 ? " entry" : " entries"}):\n${logTxt}\nReturn: ${ret}`;
    }

    getCallSummary(args) {
        return args.code;
    }
}

