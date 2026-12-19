# 160-second demo recording script

**Setup (before recording, about 2 minutes)**

1. `DEMO_HOST=0.0.0.0 npm run demo`. Use the LAN address it prints.
2. Open `/simulation` and press **Start simulation**. Leave **Simulated staff serve the queues** on.
3. Arrange three windows (separate browser profiles, or one browser with three tabs: each role keeps its own sign-in):
   - **Phone:** a real phone on the same private Wi-Fi, or a 390×844 browser window. On the simulation page, press **Open** on *Visitor app*.
   - **Vendor:** **Open** on *Vendor desk: Hot cocoa*.
   - **Organiser laptop:** **Open** on *Organiser dashboard*.
4. Optional AWS beat: `docker compose -f infra/docker-compose.yml up -d`, `npm run build -w @festiflow/api`, then `npm run aws:local` once to warm the Lambda image.
5. Never use a public tunnel. Never show a full request ID, a token, or any password other than the public demo one. The only proof on screen is the one-time code in the pass beat.

| Time | Screen | Action | Say (about 2.5 words per second) |
|---|---|---|---|
| 0:00–0:08 | Title | — | "Outdoor winter market, minus four degrees. FestiFlow moves the wait somewhere warmer." |
| **Visitor** | | | |
| 0:08–0:22 | Phone | **Stalls** → Winter Market → **Get a pass** at Hot cocoa. The pass shows the number, people ahead and the time. | "A visitor gets a pass for hot cocoa. They can see how many people are ahead and when they'll be called." |
| 0:22–0:34 | Phone | Point at the advice ("Time to warm up" or "Stay close"). Get a second pass at the Gingerbread bakery. | "It says whether there's time to go somewhere warm and come back. One person can hold up to three passes." |
| **Vendor** | | | |
| 0:34–0:48 | Vendor | Point at *In queue*, *Next up* and the counters. Press **+** on *Running behind*. | "The cocoa vendor sees the queue, who's next and each counter. Running five minutes late? One tap…" |
| 0:48–0:56 | Phone | The cocoa estimate grows by 5 minutes. | "…and every guest's estimate updates." |
| 0:56–1:12 | Vendor | **Call next** until the demo visitor is called. (Simulated staff never check in a real visitor.) | "When it's this visitor's turn, the vendor calls them." |
| 1:12–1:26 | Phone | The pass turns green: countdown, QR and one-time code. | "The phone buzzes: go to the counter, with two minutes to get there and a one-time code." |
| 1:26–1:38 | Vendor | **Scan a pass** or type the code → **Check in**. | "The vendor scans it, and the code works only once." |
| **Organiser** | | | |
| 1:38–1:56 | Organiser | **Overview**: every queue, waiting, counters, wait to join, status. | "The organiser sees every queue live: how many are waiting, which counters are open, and what the wait is to join." |
| 1:56–2:10 | Organiser | **Vendors**, then **Visitors**. | "Their vendors, who's at their desk, and every visitor in a queue, with how long they waited." |
| **AWS (optional)** | | | |
| 2:10–2:24 | Terminal | `npm run aws:local`: "AWS Lambda runtime", redacted request ID, `ok: true`. | "The staffing comparison runs as an AWS Lambda function in the official Lambda runtime, locally through SAM, with no cloud charges." |
| 2:24–2:40 | Title | — | "It doesn't add capacity and isn't a safety system. It helps people wait somewhere warmer and helps vendors and organisers run the queue." |

**Accuracy notes for the narrator**

- Simulated visitors are labelled "Simulated visitor" on every screen. Say so if they're visible.
- Say "AWS Lambda runtime, locally via SAM". Don't say "deployed to AWS" unless a separately approved cloud deployment exists.
- Don't present the Expo app or location as tested on a device.
