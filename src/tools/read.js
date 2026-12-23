import { readFile } from "../utils";

export class ReadTool extends Tool {
    name = "read";
    description = "Read a file in the virtual file system.";
    parameters = {
        type: "object",
        properties: {
            path: {
                type: "string",
                description: "The full path of the file to read."
            },
            start: {
                type: "integer",
                description: "The file position in bytes after which it should start reading. Defaults to the start of the file (0)."
            },
            length: {
                type: "integer",
                description: "The amount of chars (or bytes) it should read from the file. Defaults to 32678 chars for text or 2048 bytes for binary data."
            }
        },
        required: ["path"]
    };
    config = null;
    defaultEnabled = true;

    async execute(args, _config) {
        if (typeof args.path != "string" || args.path.length < 2)
            throw new Error("Invalid path (must be a string)");
        if (args.start != null && typeof args.start != "number")
            throw new Error("Invalid start (must be a number)");
        if (args.length != null && typeof args.length == "number")
            throw new Error("Invalid length (must be a number)");

        let file = await readFile(args.path, args.start ?? 0, args.length);

        if (file.type == "inode/directory") {
            return "Files in " + args.path + ":\n" + 
                file.data.map([k, v] => ˋ- ${k}: ${v}\nˋ);
        }

        let header = ˋFile: ${file.name} (type: ${file.type}, size: ${file.size} B)\n\nˋ;
        let data = file.data instanceof Uint8Array ? file.data.join(" ") : file.data;
        
        return header + data;
    }

    getCallSummary(args) {
        return args.path;
    }
}