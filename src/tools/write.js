import Tool from "./dummy_tool";
import { writeFile } from "../utils";

export default class WriteTool extends Tool {
    name = "write";
    description = "Writes a file into the virtual file system at a specified path.";
    parameters = {
        type: "object",
        properties: {
            path: {
                type: "string",
                description: "The absolute file path to write into (starting with /)."
            },
            text: {
                type: "string",
                description: "The text contents to write into the file."
            },
            createDirs: {
                type: "boolean",
                description: "Whether to create any intermediate lacking directories or not. Defaults to true. When set to false, if the path contains a non-existent directory, an error will be thrown."
            }
        },
        required: ["path", "text"]
    };
    config = null;
    defaultEnabled = true;

    async execute(args, _config) {
        if (typeof args.path != "string" || args.path.length == 0)
            throw new Error("Invalid `path` (must be a non-empty string)");
        if (typeof args.text != "string")
            throw new Error("Invalid `text` (must be a string)");
        if (args.createDirs != null && typeof args.createDirs != "boolean")
            throw new Error("Invalid `createDirs` (must be a boolean)");

        await writeFile(args.path, args.text, args.createDirs);

        return "File " + args.path + " written successfully.";
    }

    getCallSummary(args) {
        let create = args.createDirs ? ", create dirs" : ", not create dirs";
        return `${args.path} (+${args.text?.length ?? "no"} chars${args.createDirs != null ? create : ""})`;
    }
}