// Street light ON/OFF: Milesight gateway Payload Codec (lamp ON / OFF).
// Paste this whole file into Network Server > Payload Codec as BOTH Decoder and Encoder, fPort 10.
// ES5 only: the gateway's JS engine does not support let/const/arrow functions.
//
// Encoder: {"lamp":"on"} or {"lamp":"off"}. Anything else gives no bytes (nothing is sent).
// Decoder: {"lamp_command":"accepted"} when the controller confirms, {"lamp":"on"|"off"} in a status report.

var FRAMES = {
  on: [0x01, 0x10, 0xdf, 0x0a, 0x00, 0x02, 0x04, 0x00, 0x64, 0x02, 0x58, 0xee, 0xa0],
  off: [0x01, 0x10, 0xdf, 0x0a, 0x00, 0x02, 0x04, 0x00, 0x00, 0x02, 0x58, 0xaf, 0x7f]
};
var ACCEPTED = [0x11, 0x01, 0x10, 0xdf, 0x0a, 0x00, 0x02, 0x5a, 0x1e, 0x1f];

function crcOk(b) { // Modbus CRC16 of b[1 .. n-4], stored little-endian before the closing 0x1f
  var crc = 0xffff, n = b.length;
  for (var i = 1; i < n - 3; i++) {
    crc ^= b[i];
    for (var k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return b[n - 3] === (crc & 0xff) && b[n - 2] === (crc >> 8);
}

function Decode(fPort, b) {
  if (fPort !== 10 || !b || b.length < 6 || b[0] !== 0x11 || b[b.length - 1] !== 0x1f) return {};
  if (b.length === ACCEPTED.length && b.join() === ACCEPTED.join()) return { lamp_command: "accepted" };
  if (b.length === 83 && b[1] === 0x01 && b[2] === 0x03 && b[3] === 0x4c && crcOk(b)) {
    return { lamp: b[4 + 2 * 35] & 0x80 ? "on" : "off" }; // status word, bit 15
  }
  return {};
}

function Encode(fPort, obj) {
  var f = obj && (obj.lamp === "on" || obj.lamp === "off") ? FRAMES[obj.lamp] : null;
  return f ? f.slice() : [];
}

function decodeUplink(input) { return { data: Decode(input.fPort, input.bytes) }; }
function Decoder(bytes, port) { return Decode(port, bytes); }
function encodeDownlink(input) { return { bytes: Encode(input.fPort, input.data) }; }
function Encoder(obj, port) { return Encode(port, obj); }

// Self-check, runs only under Node (`node milesight_codec_client.cjs`), never on the gateway.
if (typeof module !== "undefined" && require.main === module) {
  var assert = require("assert");
  var fromHex = function (h) { return h.match(/../g).map(function (x) { return parseInt(x, 16); }); };
  var toHex = function (a) { return a.map(function (x) { return (x < 16 ? "0" : "") + x.toString(16); }).join(""); };
  assert.strictEqual(toHex(Encode(10, { lamp: "on" })), "0110df0a00020400640258eea0");
  assert.strictEqual(toHex(Encode(10, { lamp: "off" })), "0110df0a00020400000258af7f");
  assert.deepStrictEqual(Encode(10, { lamp: 50 }), []);
  assert.deepStrictEqual(Encode(10, { read: "all" }), []);
  assert.deepStrictEqual(Encode(10, { lamp: "on", modbus: "0103" }), fromHex("0110df0a00020400640258eea0"));
  assert.deepStrictEqual(Decode(10, fromHex("110110df0a00025a1e1f")), { lamp_command: "accepted" });
  var report = "1101034c000200000001001500e000051f1e00000000000000e7000400010000000a00df004d000000110000000000000000000000130000000400000236000014ac00001ded000014ac000200000001b6cc1f";
  assert.deepStrictEqual(Decode(10, fromHex(report)), { lamp: "off" });
  var bad = fromHex(report); bad[10] ^= 1;
  assert.deepStrictEqual(Decode(10, bad), {}); // CRC must reject a corrupted byte
  assert.deepStrictEqual(Decode(10, fromHex("11dd000240543211de0001805432111f")), {});
  console.log("selftest OK");
}
