// Street light ON/OFF server.
//
//   Milesight gateway ──MQTT (user + password)──▶ broker in this server (TCP 1883)
//   browser (login) ──HTTP──▶ this server: GET /api/state, POST /api/lamp {"on":true|false}
//
// The client can only switch the lamp on or off: the two command frames are fixed in this file,
// and the browser never touches MQTT.
// The broker only lets the gateway (with its password) publish uplinks and subscribe to downlinks.
//
//   node server.js                       start (first run writes config.json with a random gateway password)
//   node server.js set-deveui <DevEUI>   set the street light's DevEUI (16 hex digits)
//   node server.js adduser <name>        add or change a web login
//   node server.js info                  print the values to enter on the gateway
import { Aedes } from "aedes";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const CONFIG = path.join(HERE, "config.json"), STATE = path.join(HERE, "state.json"), LOG = path.join(HERE, "commands.log");
const now = () => new Date().toLocaleString("sv-SE");

// ---- config (edited by the installer, not by the client)
if (!fs.existsSync(CONFIG)) {
  fs.writeFileSync(CONFIG, JSON.stringify({
    devEUI: "", fPort: 10, prefix: "streetlight",
    mqtt: { port: 1883, username: "gateway", password: crypto.randomBytes(12).toString("base64url") },
    web: { port: 8080, host: "0.0.0.0" },
    users: {},
  }, null, 2));
  console.log("Created config.json with a random gateway password.");
}
const C = JSON.parse(fs.readFileSync(CONFIG, "utf8"));
const PREFIX = C.prefix.replace(/\/+$/, ""), EUI = String(C.devEUI).toUpperCase();
const saveConfig = () => fs.writeFileSync(CONFIG, JSON.stringify(C, null, 2));

const hashPw = (pw, salt = crypto.randomBytes(16).toString("hex")) => salt + ":" + crypto.scryptSync(pw, salt, 32).toString("hex");
const checkPw = (pw, stored) => {
  const [salt, h] = String(stored || "").split(":");
  if (!salt || !h) return false;
  return crypto.timingSafeEqual(Buffer.from(hashPw(pw, salt).split(":")[1], "hex"), Buffer.from(h, "hex"));
};
const sameText = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

if (process.argv[2] === "adduser") {
  const name = process.argv[3];
  if (!name) { console.log("usage: node server.js adduser <name>"); process.exit(1); }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const pw = await rl.question(`Password for ${name} (at least 8 characters): `);
  rl.close();
  if (pw.length < 8) { console.log("Too short, nothing changed."); process.exit(1); }
  C.users[name] = hashPw(pw);
  saveConfig();
  console.log(`Saved login "${name}". Restart the server if it is running.`);
  process.exit(0);
}
if (process.argv[2] === "set-deveui") {
  const e = String(process.argv[3] || "").replace(/[\s:-]/g, "").toUpperCase();
  if (!/^[0-9A-F]{16}$/.test(e)) { console.log("usage: node server.js set-deveui <16 hex digits, from the device label>"); process.exit(1); }
  C.devEUI = e; saveConfig();
  console.log("Saved DevEUI " + e + ".");
  process.exit(0);
}
if (process.argv[2] === "info") {
  const ips = Object.entries(os.networkInterfaces()).filter(([n]) => !/vEthernet|WSL|Docker|VirtualBox|VMware|Hyper-V|Loopback/i.test(n))
    .flatMap(([, list]) => list).filter((a) => a.family === "IPv4" && !a.internal).map((a) => a.address);
  console.log(`
Enter these on the Milesight gateway (Network Server > Applications > your application > Data Transmission > MQTT):
  Broker Address        ${ips.join("  or  ") || "this computer's IP address"}
  Broker Port           ${C.mqtt.port}
  Client ID             any unique name, e.g. milesight-gw-1
  User Credentials      Enable, username ${C.mqtt.username}, password ${C.mqtt.password}
  TLS                   off
  Uplink data           ${PREFIX}/uplink
  Downlink data         ${PREFIX}/downlink/$deveui
  Join notification     ${PREFIX}/join
  ACK notification      ${PREFIX}/ack
  Error notification    ${PREFIX}/error
Street light DevEUI     ${EUI || "not set: node server.js set-deveui <DevEUI>"}
Web page for users      http://${ips[0] || "<this computer's IP>"}:${C.web.port}
Web logins              ${Object.keys(C.users).join(", ") || "none yet: node server.js adduser <name>"}
`);
  process.exit(0);
}
if (!/^[0-9A-F]{16}$/.test(EUI)) { console.log('The street light DevEUI is not set: run "node server.js set-deveui <DevEUI>" first.'); process.exit(1); }
if (!Object.keys(C.users).length) console.log('No web login yet: run "node server.js adduser <name>" first.');

// ---- the only two commands (factory frames)
const FRAMES = { on: "0110df0a00020400640258eea0", off: "0110df0a00020400000258af7f" };
const ECHO = "110110df0a00025a1e1f"; // controller's reply when it accepts either one

let state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : { lastSeen: null, lamp: null, command: null };
const save = () => fs.writeFileSync(STATE, JSON.stringify(state));

// ---- MQTT broker: only the gateway, only its own topics
const broker = await Aedes.createBroker({
  authenticate: (client, user, pass, cb) => {
    const ok = sameText(user || "", C.mqtt.username) && sameText(pass ? pass.toString() : "", C.mqtt.password);
    if (!ok) console.log(now(), "MQTT login refused for", client.id);
    cb(null, ok);
  },
  authorizePublish: (client, packet, cb) => {
    const ok = ["uplink", "join", "ack", "error"].some((t) => packet.topic === `${PREFIX}/${t}`);
    cb(ok ? null : new Error("not allowed"));
  },
  authorizeSubscribe: (client, sub, cb) => {
    const ok = sub.topic.startsWith(`${PREFIX}/downlink/`);
    console.log(now(), "gateway subscribes", sub.topic, ok ? "" : "(refused)");
    cb(null, ok ? sub : null);
  },
});
broker.on("client", (c) => console.log(now(), "gateway connected:", c.id));
broker.on("clientDisconnect", (c) => console.log(now(), "gateway left:", c.id));
broker.on("publish", (packet, client) => {
  if (!client || packet.topic !== `${PREFIX}/uplink`) return;
  let msg; try { msg = JSON.parse(packet.payload.toString()); } catch { return; }
  if ((msg.devEUI || msg.deveui || "").toUpperCase() !== EUI || !msg.data) return;
  state.lastSeen = now();
  const hex = Buffer.from(msg.data, "base64").toString("hex");
  if (hex === ECHO && state.command && state.command.result === "sent") {
    state.command.result = "accepted"; state.lamp = state.command.on;
    fs.appendFileSync(LOG, `${now()} accepted ${state.command.on ? "ON" : "OFF"}\n`);
  }
  save();
});

let lastSend = 0;
function sendLamp(on, user) {
  const data = Buffer.from(FRAMES[on ? "on" : "off"], "hex").toString("base64");
  broker.publish({ topic: `${PREFIX}/downlink/${EUI.toLowerCase()}`, qos: 0, retain: false,
    payload: Buffer.from(JSON.stringify({ confirmed: false, fPort: C.fPort, data })) }, () => {});
  state.command = { on, by: user, at: now(), atMs: Date.now(), result: "sent" }; save();
  fs.appendFileSync(LOG, `${now()} ${user} sent ${on ? "ON" : "OFF"}\n`);
  console.log(now(), user, "lamp", on ? "ON" : "OFF");
}

// ---- web: login + two buttons
const sessions = new Map(), fails = new Map(); // token -> {user, exp}; ip -> {n, until}
const json = (res, code, obj, headers = {}) => { res.writeHead(code, { "Content-Type": "application/json", ...headers }); res.end(JSON.stringify(obj)); };
const who = (rq) => {
  const t = /(?:^|;\s*)sid=([\w-]+)/.exec(rq.headers.cookie || "");
  const s = t && sessions.get(t[1]);
  return s && s.exp > Date.now() ? s.user : null;
};
const body = (rq) => new Promise((ok) => { let b = ""; rq.on("data", (d) => { b += d; if (b.length > 2000) rq.destroy(); }); rq.on("end", () => { try { ok(JSON.parse(b)); } catch { ok({}); } }); });

http.createServer(async (rq, res) => {
  const url = rq.url.split("?")[0], ip = rq.socket.remoteAddress;
  if (url === "/" && rq.method === "GET") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return fs.createReadStream(path.join(HERE, "public", "index.html")).pipe(res);
  }
  // JSON only: blocks cross-site form posts (together with the SameSite cookie)
  if (rq.method === "POST" && !String(rq.headers["content-type"]).startsWith("application/json")) return json(res, 415, { error: "JSON only" });
  if (url === "/api/login" && rq.method === "POST") {
    const f = fails.get(ip);
    if (f && f.until > Date.now()) return json(res, 429, { error: "Too many tries. Wait 5 minutes." });
    const { user, password } = await body(rq);
    if (!Object.hasOwn(C.users, String(user)) || !checkPw(String(password || ""), C.users[user])) {
      const n = (f && f.until <= Date.now() ? 0 : (f ? f.n : 0)) + 1;
      fails.set(ip, { n, until: n >= 5 ? Date.now() + 5 * 60e3 : 0 });
      return json(res, 401, { error: "Wrong name or password." });
    }
    fails.delete(ip);
    const t = crypto.randomBytes(24).toString("base64url");
    sessions.set(t, { user, exp: Date.now() + 12 * 3600e3 });
    return json(res, 200, { user }, { "Set-Cookie": `sid=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200` });
  }
  const user = who(rq);
  if (url === "/api/logout" && rq.method === "POST") {
    const t = /(?:^|;\s*)sid=([\w-]+)/.exec(rq.headers.cookie || ""); if (t) sessions.delete(t[1]);
    return json(res, 200, {}, { "Set-Cookie": "sid=; Path=/; Max-Age=0" });
  }
  if (!user) return json(res, 401, { error: "Please log in." });
  if (url === "/api/state" && rq.method === "GET") {
    if (state.command && state.command.result === "sent" && Date.now() - state.command.atMs > 30e3) { state.command.result = "no reply"; save(); }
    const { lastSeen, lamp, command } = state;
    const online = !!lastSeen && Date.now() - Date.parse(lastSeen.replace(" ", "T")) < 25 * 60e3; // reports every 10 min
    return json(res, 200, { user, online, lastSeen, lamp, command: command && { on: command.on, by: command.by, at: command.at, result: command.result } });
  }
  if (url === "/api/lamp" && rq.method === "POST") {
    const { on } = await body(rq);
    if (typeof on !== "boolean") return json(res, 400, { error: "Bad request." });
    if (Date.now() - lastSend < 5000) return json(res, 429, { error: "Please wait a few seconds between commands." });
    if (!Object.keys(broker.clients || {}).length) return json(res, 503, { error: "The gateway is not connected." });
    lastSend = Date.now(); sendLamp(on, user);
    return json(res, 200, { ok: true });
  }
  json(res, 404, { error: "Not found." });
}).listen(C.web.port, C.web.host, () => console.log(`Street light ON/OFF on http://${C.web.host}:${C.web.port}`));

net.createServer(broker.handle).listen(C.mqtt.port, () => console.log(`MQTT broker for the gateway on port ${C.mqtt.port} (login "${C.mqtt.username}")`));
