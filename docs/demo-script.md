# 160-second demo recording script

**Setup (before recording, about 2 minutes)**

1. `docker compose -f infra/docker-compose.yml up -d` (only needed for the AWS beat), then `npm run build -w @festiflow/api`.
2. `DEMO_HOST=0.0.0.0 npm run demo`. Wait for "seeded demo is running". 23 guests have been served, so the next cocoa join is **C24**. Use the LAN address it prints.
3. Arrange three windows:
   - **Phone:** a real phone on the same private Wi-Fi with the join link, or a 390×844 browser window. The Expo guest app works too, but it hasn't been verified on a device, so don't present it as tested.
   - **Vendor:** a second device or browser profile on `/vendor`.
   - **Organiser laptop:** `/venue`.
4. In a terminal, `npm run aws:local` once, to warm the Lambda image.
5. Never use a public tunnel. Never show a full request ID, token or proof on screen beyond the one-time code in the pass beat.

| Time | Screen | Action | Say (about 2.5 words per second) |
|---|---|---|---|
| 0:00–0:08 | Title | — | "Outdoor winter market, minus four degrees. FestiFlow moves the wait somewhere warmer." |
| **Visitor first** | | | |
| 0:08–0:22 | Phone | Scan the cocoa QR, or open the join link. Tap **Join the queue**. The pass shows **C24**. | "A visitor scans the cocoa stall's code and gets ticket C24. No app store, no account." |
| 0:22–0:35 | Phone | Point at the place in line and the walking advice. With the seeded demo C24 is next, so the advice is to stay close. | "It shows the place in line and walking advice. With people ahead it says when there's time for the heated postcard table; right now C24 is next, so: stay close." |
| **Another device updates C24** | | | |
| 0:35–0:48 | Vendor | Choose **Cocoa vendor** and press **Call next guest**: "Called C24". | "On a different device, the vendor calls the next guest." |
| 0:48–1:00 | Phone | Within 5 s the pass flips to **Called** with a 2:00 countdown, an announcement and the one-time code. | "The phone updates by itself: it's C24's turn, with a two-minute window and a one-time code." |
| 1:00–1:10 | Vendor | Type or scan the code, then **Redeem**: "C24 redeemed". Press redeem again: refused. | "The code works once. A second try is refused." |
| **1,000-agent surge** | | | |
| 1:10–1:22 | Organiser | `/venue`, Rehearsal tab (purple, SYNTHETIC watermark). Press Play at 30×. | "The carol concert ends. This is a seeded synthetic rehearsal: a thousand simulated visitors, clearly labelled, never mixed with live data." |
| 1:22–1:32 | Organiser | Switch to **Isometric (WebGL)**. Drag the scrubber to 19:35. Point at the markers and the table. | "We can scrub through time. The map and the table below show the same numbers." |
| **Paired comparison that reverses** | | | |
| 1:32–1:44 | Organiser | Scroll to the **Paired comparison**. | "Same crowd, two staffing plans. With 60 at cocoa and 20 at photos, moving a worker to cocoa clears everyone ten minutes sooner." |
| 1:44–1:54 | Organiser | Point at the right panel (40/40). Switch **Decide for demand** to 40/40: **Keep 2 + 2**. | "But when demand is balanced, the answer reverses, and FestiFlow says keep the current plan." |
| 1:54–2:04 | Organiser | Back to 60/20. Show the **Benefit** and **Downside** boxes, then **Approve**. | "Every recommendation shows its downside: photos go from ten to twenty minutes. The organiser decides; nothing moves staff automatically." |
| **AWS execution** | | | |
| 2:04–2:24 | Terminal | `npm run aws:local`. Show "AWS Lambda runtime", the **redacted** request ID, `ok: true`, `plan-3-1`, benefit 600 s, downside photos 600→1200 s. | "The same comparison runs as an AWS Lambda function in the official Lambda runtime, here locally through SAM, with no cloud charges. Same answer, redacted request ID." |
| 2:24–2:40 | Title | — | "Opt-in, zone-level location only, no trails. It doesn't add capacity and isn't a safety system; it helps people wait somewhere warmer and staff spend their workers well." |

**Accuracy notes for the narrator**

- Say "AWS Lambda runtime, locally via SAM". Don't say "deployed to AWS" unless a separately approved cloud deployment exists.
- The surge is synthetic. Live counts are on the **Live market** tab and come only from opt-in phones.
- The 10-minute benefit and the photos downside come from `comparePlans` on the 60/20 fixture: 30→20 minutes, and photos 10→20 minutes.
