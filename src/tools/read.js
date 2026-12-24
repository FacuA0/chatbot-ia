import Tool from "./dummy_tool";
import { readFile } from "../utils";

export default class ReadTool extends Tool {
    name = "read";
    description = "Reads a file in the virtual file system at a specified path.\n\n(Note: Reading a file while writing to it in parallel may return outdated content or \"File not found\" errors)";
    parameters = {
        type: "object",
        properties: {
            path: {
                type: "string",
                description: "The absolute file path to read from (starting with /)."
            },
            start: {
                type: "integer",
                description: "The file position in chars (or bytes if binary) after which it should start reading. Defaults to the start of the file (0)."
            },
            length: {
                type: "integer",
                description: "The amount of chars (or bytes if binary) it should read from the file. Defaults to 32768 chars for text or 2048 bytes for binary data."
            }
        },
        required: ["path"]
    };
    config = null;
    defaultEnabled = true;

    async execute(args, _config) {
        if (typeof args.path != "string" || args.path.length == 0)
            throw new Error("Invalid `path` (must be a non-empty string)");
        if (args.start != null && (!Number.isInteger(args.start) || args.start < 0))
            throw new Error("Invalid `start` (must be an integer >= 0)");
        if (args.length != null && (!Number.isInteger(args.length) || args.length < 0))
            throw new Error("Invalid `length` (must be an integer >= 0)");

        let file = await readFile(args.path);

        if (file.type == "inode/directory") {
            return "Files in " + args.path + ":\n" + 
                file.data.map(([name, handle]) => `- ${name}: ${handle.kind}\n`).join("");
        }

        let header = `File: ${file.name} (type: ${file.type}, size: ${file.size} B)\n\n`;

        let start = args.start ?? 0;
        if (file.data instanceof Uint8Array) {
            let length = args.length ?? 2048;
            
            let content = file.data.slice(start, start + length)
                .map(n => n.toString(16))
                .join(" ");
            let trunc = start + length < file.size ? "...\n\nTruncated to " + length + " bytes." : "";
            
            return header + content + trunc;
        }
        
        let length = args.length ?? 32768;
        let content = file.data.slice(start, start + length);
        let trunc = start + length < file.data.length ? "...\n\nTruncated to " + length + " chars." : "";
        
        return header + content + trunc;
    }

    getCallSummary(args) {
        return args.path;
    }
}