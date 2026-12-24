import Tool from "./dummy_tool";

export default class JsCodeTool extends Tool {
    name = "js_code";
    description = "Execute JavaScript code in an isolated environment with standard Web builtins.";
    parameters = {
        type: "object",
        properties: {},
        required: []
    };
    config = null;
    defaultEnabled = true;

    async execute(_args, _config) {
        return "Dummy tool";
    }

    getCallSummary(_args) {
        return "Dummy tool";
    }
}