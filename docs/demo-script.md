# Demo video script (under 3 minutes)

The rules: the video must be under 3 minutes, on YouTube (public or unlisted), and it must **show AWS being used**. Judges score only what the video shows. This script runs on the live site: https://d2yvzbafl3zy4m.cloudfront.net

## Before recording (about 5 minutes)

1. **Laptop, window 1 (organiser):** open the site → **Simulation** → **Start simulation**, and leave *Simulated staff serve the queues* on. Press **Open** on *Organiser dashboard*, then go to **Live map**.
2. **Laptop, window 2 (vendor), in a private window or another browser:** **Simulation** → **Open** on *Vendor desk: Santa photos*. Leave the pin question unanswered, because pinning is a beat in the video.
3. **Phone (visitor):** install the FestiFlow APK and open it, or use the site in Chrome. Go to the landing page → **Simulation** → **Open** on *Visitor app* to sign in as the demo visitor. Keep the laptop's **Simulation** page visible: it shows the demo market's **event QR**.
4. **AWS console** in a third tab, region **Asia Pacific (Sydney)**: CloudFormation → stack `festiflow` → *Resources*. A second tab: DynamoDB → Tables → `festiflow-app` → *Explore table items*.
5. Record the phone with screen recording, or mirror it. Wait about 30 s after starting the simulation so the queues and the heat map fill up.
6. Never show a token, the AWS account ID or a password, except the public demo password.

## Script

| Time | Screen | Action | Say |
|---|---|---|---|
| 0:00–0:10 | Landing page | — | "Winter market, minus four outside, and a 20-minute queue for hot cocoa. FestiFlow lets you keep your place in line and wait somewhere warm." |
| **Visitor** | | | |
| 0:10–0:25 | Phone + laptop | In the app: **Scan** → point at the event QR on the laptop → the market's stalls open. Get a pass at **Hot cocoa**, then at **Santa photos**. | "The organiser puts one QR on every poster. Scan it in the FestiFlow app and you see that market's stalls, and only that market. Tap to get a numbered pass, up to three at once." |
| 0:25–0:40 | Phone | Point at people ahead, the time and the advice. Tap **Keep screen on**. | "Each pass shows how many are ahead, when they'll be called, and whether there's time to warm up. Keep the page open and it chimes and buzzes when it's time." |
| 0:40–0:58 | Phone | **Turn on location** → *Use a demo position* (the demo market is in Bengaluru). The advice changes to "… from where you are". Scroll to **Your map**: your stalls, your number, you. | "Turn on location and the phone works out the walk back from where you really are. Your coordinates never leave the phone: it only sends which 10-metre square you're in, under a random code, not your account." |
| **Vendor** | | | |
| 0:58–1:12 | Vendor | "Are you inside your stall?" → pin. | "A vendor pins their stall once, from inside it. Walking times come from real pins, not a hand-drawn map." |
| 1:12–1:28 | Vendor | Point at the queue and next up. Tap **+5 min** on *Running behind*. | "The vendor sees the queue and who's next. Running late? One tap, and every guest's estimate updates." |
| **Organiser** | | | |
| 1:28–1:50 | Organiser | **Live map**: pins, busy squares, queue badges. Switch to **3D**. | "The organiser's live map follows the pins. If the stalls were set up in a different order on the day, the map shows the real layout. Busy squares show where people gather, and only squares with three or more people appear, so nobody can be singled out." |
| 1:50–2:05 | Organiser | **Overview**, then **Visitors**. | "Every queue, every vendor and every waiting visitor, live." |
| **AWS** | | | |
| 2:05–2:30 | AWS console | CloudFormation stack resources → DynamoDB items (refresh while the simulation runs). | "It all runs on AWS, deployed with SAM. CloudFront serves the app, API Gateway and Lambda run the API, and every pass, queue and pin lives in DynamoDB. These rows are the live market." |
| **Close** | | | |
| 2:30–2:50 | Phone, then the landing page | The pass turns green: *It's your turn*, with the QR. | "When it's your turn, the phone tells you. FestiFlow doesn't add capacity. It moves the wait somewhere warmer." |

## Accuracy notes

- Simulated visitors are labelled "Simulated visitor". Say "simulated" if they're on screen.
- Say "on AWS" freely: the stack is deployed. Don't call the Android app tested on a device, and don't claim alerts arrive while the phone is locked. They need the page open (see docs/known-limitations.md).
- If the visitor isn't called in time for the close, call them from the **Hot cocoa** vendor desk (**Call next**).
