import { writeFile } from "../utils";

export class WriteTool extends Tool {
    name = "write";
    description = "Writes a file into the virtual file system at a specified path.";
    parameters = {
        type: "object",
        properties: {
            path: {
                type: "string",
                description: "The full path of the file to write."
            },
            text: {
                type: "string",
                description: "The file contents to write into the file."
            }
        },
        required: ["path", "text"]
    };
    config = null;
    defaultEnabled = true;

    async execute(args, _config) {
        if (typeof args.path != "string" || args.path.length < 2)
            throw new Error("Invalid path (must be a string)");
        if (typeof args.text != "string")
            throw new Error("Invalid text (must be a string)");

        let file = await writeFile(args.path, args.text, true);

        return "File " + args.path + " written successfully.";
    }

    getCallSummary(args) {
        return args.path;
    }
}