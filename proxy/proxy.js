// ChatGPT

import fs from "fs";
import http from "http";
import https from "https";
import process from "process";

const prod = process.argv.includes("--prod");
const certArg = process.argv.find(arg => arg.startsWith("--cert="))?.slice(7);
const privArg = process.argv.find(arg => arg.startsWith("--priv="))?.slice(7);
let cert, priv;

const myUrl = prod ? "https://la-casita-de-facu.mooo.com:5174/" : "http://localhost:5174/";

if (prod) {
    if (!certArg || !privArg) {
        console.error("Error: Production option passed but no certificate args.");
        process.exit(1);
    }

    cert = fs.readFileSync(certArg);
    priv = fs.readFileSync(privArg);
}

//const TARGET_URL = new URL("https://opencode.ai/zen/v1/chat/completions");

const server = createServer((req, res) => {
    let startedRes = false;

    if (prod && !["http://localhost:5173", "https://facua0.github.io"].includes(req.headers.origin)) {
        res.writeHead(400);
        res.end();
        return;
    }

    // CORS
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "*");
    res.setHeader("Access-Control-Allow-Headers", "*");
    res.setHeader("Access-Control-Expose-Headers", "MCP-Session-Id");

    if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
    }
    
    if (req.method === "GET" && req.url === "/") {
        res.writeHead(200);
        res.end();
        return;
    }

    let targetUrl;
    try {
        targetUrl = new URL(req.url.slice(1));
        if (!["http:", "https:"].includes(targetUrl.protocol))
            throw new Error("Invalid protocol");
        
        let host = targetUrl.hostname;
        let ipv4 = /^(?:192\.168|172\.(?:1[6-9]|2\d|3[01])|10)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
        let ipv6 = /^\[fe[89ab][0-9a-f]{2}:(?:[0-9a-f]{0,4}:){0,6}[0-9a-f]{0,4}$/i;
        if (host.endsWith("localhost") || host.match(ipv4) || host.match(ipv6))
            throw new Error("No private network allowed");
    }
    catch (err) {
        console.error("Error while handling URL (" + req.url.slice(1) + ") - " + err);
        res.writeHead(400);
        res.end("Invalid URL.");
        return;
    }

    const client = targetUrl.protocol === "https:" ? https : http;

    const proxyReq = client.request(
        {
            protocol: targetUrl.protocol,
            hostname: targetUrl.hostname,
            port: targetUrl.port || undefined,
            method: req.method,
            path: targetUrl.pathname + targetUrl.search,
            headers: {
                ...req.headers,
                host: targetUrl.host,
            },
        },
        (proxyRes) => {
            // Reflejar status
            res.statusCode = proxyRes.statusCode;
            res.statusMessage = proxyRes.statusMessage;

            startedRes = true;

            // Reflejar cabeceras
            for (const [key, value] of Object.entries(proxyRes.headers)) {
                if (value !== undefined) {
                    res.setHeader(key, value);
                }
            }

            // Actualizar Location de haber
            if (proxyRes.headers.location) {
                let meantURL = new URL(proxyRes.headers.location, targetUrl);
                res.setHeader("Location", myUrl + meantURL);
            }

            // Mantener CORS
            res.setHeader("Access-Control-Allow-Origin", "*");
            res.setHeader("Access-Control-Allow-Methods", "*");
            res.setHeader("Access-Control-Allow-Headers", "*");
            res.setHeader("Access-Control-Expose-Headers", "MCP-Session-Id");

            // Reflejar body
            proxyRes.pipe(res);
        }
    );

    proxyReq.on("error", (err) => {
        console.error(err);
        if (!startedRes) {
            let message = "502 Bad Gateway";
            if (err.code == "ECONNREFUSED")
                message = "Server error: Connection refused.";
            if (err.code == "ECONNRESET")
                message = "Server error: Connection reset.";
            if (err.code == "ETIMEDOUT")
                message = "Server error: Connection timed out.";

            res.writeHead(502, {
                "Content-Type": "application/json",
                "Access-Control-Allow-Origin": "*",
            });
            res.end(`{"error": {"message": "${message}"}}`);
        }
        else {
            res.destroy();
        }
    });

    // Pasar el body del cliente al servidor destino
    req.pipe(proxyReq);
});

function createServer(callback) {
    if (prod)
        return https.createServer({
            cert,
            key: priv
        }, callback);
    else 
        return http.createServer(callback);
}

server.listen(5174, () => {
    console.log(`Proxy escuchando en http${prod ? "s" : ""}://localhost:5174`);
});