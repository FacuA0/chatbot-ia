import Tool from "./dummy_tool";

export default class JsCodeTool extends Tool {
    name = "js_code";
    description = "Execute JavaScript code in an environment with standard Web builtins.";
    parameters = {
        type: "object",
        properties: {
            code: {
                type: "string",
                description: "The JavaScript code to run. It must be in the same format as a string provided to new Function(). It returns whatever value returned that function"
            }
        },
        required: ["code"]
    };
    config = null;
    defaultEnabled = false;

    async execute(args, config) {
        if (typeof args.code != "string")
            throw new Error("Invalid `code` (must be a string)");

        let innerFetch = url => fetch(config.proxy + url);
        let log = "";

        let global = {
            atob,
            btoa,
            globalThis: global,
            fetch: innerFetch,
            console: {
                log(...val) {
                    log += val.join(" ") + "\n";
                }
            }
        };

        let ret = new Function(args.code).apply(global);
        
        return "Console:\n" + log + "\nReturn: " + ret;
    }

    getCallSummary(args) {
        return args.code;
    }
}