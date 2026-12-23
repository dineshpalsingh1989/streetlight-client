# Street light ON/OFF

A simple, locked-down way to let a customer switch a LoRaWAN solar street light **on and off** from a phone or PC. It works with a **Milesight LoRaWAN gateway** (UG6x series) and an NJ-iot403 street-light node.

![How it works](docs/images/how_it_works.svg)

| The customer sees | The customer cannot |
|---|---|
| A login page, then the light's online status and **ON** / **OFF** | send any other command, change settings, or reach the gateway |

📄 **Printable guide:** [docs/Street_Light_ON_OFF_Guide.docx](docs/Street_Light_ON_OFF_Guide.docx) has the same steps as this page, in Word.

---

## Before you start

You need:
- **A Milesight gateway** that already receives the street light. The frequency plan must match the node; in Malaysia that is AS923-1.
- **The street light's DevEUI and AppKey.** You get them from the device label or from your supplier.
- **A Windows PC that stays switched on** near the gateway, on the same network. This becomes the *street light server*. Keep it under your control: anyone with admin rights on it can change the program.
- About 20 minutes.

The gateway's frequency plan is under **Packet Forwarder → Radios → Supported Freq**:

<img src="docs/images/gw_frequency_plan.png" width="640" alt="Gateway frequency plan">

---

## Step 1: Install the server (one line)

On the server PC, open **PowerShell** and paste:

```powershell
irm https://raw.githubusercontent.com/dineshpalsingh1989/streetlight-client/main/install.ps1 | iex
```

The installer works through these steps:
1. It installs Node.js if it is missing.
2. It downloads this project to `%USERPROFILE%\streetlight-client`.
3. It asks for the **street light DevEUI**: type the 16 characters from the device label.
4. It asks for a **name and password** for the first customer login. The password needs at least 8 characters.
5. It prints the **values for the gateway**. Keep this window open for Step 3.
6. It starts the server.

If Windows Firewall asks about Node.js, click **Allow** for private networks. The gateway must be able to reach port 1883.

<details><summary>Manual install, without the one-liner</summary>

```powershell
# 1. Install Node.js LTS from https://nodejs.org
# 2. Download this repo (Code → Download ZIP) and unzip it, then in that folder:
npm install --omit=dev
node server.js set-deveui 0123456789ABCDEF     # your street light's DevEUI
node server.js adduser customer                 # asks for a password
node server.js info                             # values for the gateway
start.bat                                       # start the server
```
</details>

To see the gateway values again later, run `node server.js info` in the project folder:

<img src="docs/images/terminal_info.png" width="720" alt="node server.js info output"><br><sub>Example screen: your values differ.</sub>

---

## Step 2 (optional): Add the ON/OFF payload codec to the gateway

The server works without it: it sends the ON/OFF bytes itself and recognises the light's reply. The codec only makes the gateway's own **Packets** page show `lamp: on/off` in plain words. Skip this step if you don't need that, and leave **Payload Codec** empty in Step 4.

1. Open the gateway's web page (`https://<gateway IP>`) and log in as **admin**.
2. Go to **Network Server → Payload Codec** and click **+** (add).
3. Fill in:

   | Field | Value |
   |---|---|
   | Name | `Street light ON/OFF` |
   | Payload Decoder Function | the **whole** content of [milesight_codec_client.cjs](milesight_codec_client.cjs) |
   | Payload Encoder Function | the same content again |

4. Click **Test**. Encoding `{"lamp":"on"}` on fPort 10 must give `0110DF0A00020400640258EEA0`, and `{"lamp":"off"}` must give `0110DF0A00020400000258AF7F`. Anything else gives nothing.
5. Click **Save**.

<img src="docs/images/gw_codec.png" width="720" alt="Payload Codec page with the ON/OFF codec"><br><sub>Example screen: your values differ.</sub>

---

## Step 3: Connect the gateway to the server (MQTT)

1. Go to **Network Server → Applications** and click **+**. Name it, for example, `Street light`, and save.
2. Open the application. Under **Data Transmission**, click **+**, then choose:
   - **Type:** MQTT
   - **Configuration Mode:** Manual Configuration
3. Enter the values that `node server.js info` printed:

   | Section → Field | Value |
   |---|---|
   | General → Broker Address | the server PC's IP, e.g. `192.168.1.50` |
   | General → Broker Port | `1883` |
   | General → Client ID | any unique name, e.g. `milesight-gw-1` |
   | User Credentials → Enable | **on** |
   | User Credentials → Username / Password | `gateway` / the password from `info` |
   | TLS → Enable | off |
   | Topic → Uplink data | `streetlight/uplink` |
   | Topic → Downlink data | `streetlight/downlink/$deveui` |
   | Topic → Join / ACK / Error notification | `streetlight/join`, `streetlight/ack`, `streetlight/error` |
   | All topics | QoS 0, Retain off. Leave the others empty |

4. Click **Save**, then **Save** on the application. Open the MQTT entry again: **Status** must say **MQTT Connected**.
5. On the server PC, the window shows `gateway connected` and `gateway subscribes streetlight/downlink/…`.

<img src="docs/images/gw_mqtt_general.png" width="480" alt="MQTT General section"> <img src="docs/images/gw_mqtt_topics.png" width="720" alt="MQTT topic table"><br><sub>Example screen: your values differ.</sub>

---

## Step 4: Put the street light in that application

The device needs a **Class C, OTAA** device profile (**Network Server → Profiles**), with the settings from your supplier:

<img src="docs/images/gw_profile.png" width="640" alt="Class C OTAA device profile">

Go to **Network Server → Device**.

- **New device:** click **+** and enter:

  | Field | Value |
  |---|---|
  | Device EUI | the DevEUI from the label |
  | Device-Profile | your Class C OTAA profile for this node (from your supplier) |
  | Application | **Street light** (from Step 3) |
  | Payload Codec | **Street light ON/OFF** (from Step 2), or none |
  | fPort | `10` |
  | Application Key | from your supplier |

- **Device already in another application:** a device **cannot be moved** between applications. Delete it and add it again as above, with the same DevEUI and AppKey.

<img src="docs/images/gw_device.png" width="480" alt="Device entry"><br><sub>Example screen: your values differ.</sub>

Then **switch the street light off and on** at its power supply, so that it joins again.

---

## Step 5: Test, then hand over

1. On a phone or PC on the same network, open `http://<server PC IP>:8080`. That's the "Web page for users" line from `info`.
2. Log in with the name and password from Step 1.
3. Wait for **Online**: the light reports every few minutes. Then press **ON**. After a few seconds you see **"ON by … : done"**.

| Login | After login |
|---|---|
| ![login](docs/images/login.png) | ![control](docs/images/control.png) |

The server window shows the gateway connecting and every command:

<img src="docs/images/terminal_server.png" width="560" alt="Server window"><br><sub>Example screen: your values differ.</sub>

4. Give the customer **only** the web address and their login.

More logins: `node server.js adduser <name>`, then restart the server (close its window and run `start.bat`). Running it with an existing name changes that user's password.

---

## Keep it locked

| Keep to yourself | Why |
|---|---|
| The gateway's **admin login** | Only you should change the gateway's settings. Change its default password and keep it to yourself. |
| The **server PC** (admin rights, `config.json`) | `config.json` holds the gateway's MQTT password, and the program could be changed there. |

What the server enforces by itself:
- **Web:** only logged-in users; only ON or OFF; one command per 5 s; 5 wrong passwords block that address for 5 min. Passwords are stored hashed (scrypt).
- **MQTT:** only the gateway login can connect. The gateway may only publish `streetlight/uplink|join|ack|error` and subscribe `streetlight/downlink/…`. No one can publish a command; only the server itself does.
- **Log:** every command goes to `commands.log`, with the user, the time and whether the light accepted it.

---

## Troubleshooting

| Problem | Check |
|---|---|
| Gateway shows **MQTT Disconnected** | Broker address = server PC IP; port 1883 allowed in Windows Firewall; username and password exactly as in `info` |
| Server window shows `MQTT login refused` | Wrong username or password on the gateway |
| Page says **Waiting for the light** | The device is not in the MQTT application (Step 4), or it hasn't sent a report yet: power-cycle it |
| ON says **no reply from the light** | The light is out of radio range, or not powered. The controller also needs its battery connected to drive the lamp |
| **Too many tries** at login | Wait 5 minutes |
| Need to reach the page from outside the site | Use a VPN or an HTTPS reverse proxy. Do not open port 8080 to the internet: the page is plain HTTP |

Notes:
- "Lamp: ON/OFF" shows the last command the light **accepted**. It is not a measurement.
- Tested with a simulated gateway (logins, permissions, exact frames, the accept reply). First tests on a real gateway over MQTT are still to do.
