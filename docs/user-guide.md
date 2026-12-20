# User guide

FestiFlow has three apps, one per kind of account. Each person sees only their own app.

| You are | Open | You see |
|---|---|---|
| **Visitor** | `/passes` (or scan a stall's QR) | My passes · Scan · Stalls |
| **Vendor** | `/vendor` | Your stall's desk: queue size, next up, scanner, closing time, running late |
| **Organiser** | `/organiser` | Overview of every queue · Events · Vendors · Visitors |

To try it all without setting anything up, press **Simulation** in the header. See [Simulation](#simulation).

## Accounts and sign-up

Open `/signup` and pick a role.

- **Organiser:** name, email, password (at least 8 characters) and your organisation's name. This creates the organisation. A second organiser for the same organisation uses the organisation's `ORG-…` invite code instead of a name (shown on an event's **QR & invites** page).
- **Vendor:** a vendor account always belongs to one stall. The organiser gives each vendor a `VEN-…` invite code. Sign up with that code and you land on that stall's desk.
- **Visitor:** no account needed. Scanning a stall's QR gives you a pass on this device. With an account, your passes follow you to any device you sign in on.

One email can hold one account per role. After 5 wrong passwords, sign-in for that email is locked for 15 minutes. One browser keeps a separate sign-in for each role, so you can be a visitor and a vendor in two tabs.

## Visitor

- **Find your event:** scan the **event QR** from the event's posters (the **Scan** tab, or the phone camera), or open **Stalls** and type the **event code** (like `FF-7K3QX2`). You only ever see events you've opened this way, listed under **Your events**, never every event on FestiFlow.
- **Get a pass:** scan the QR at the stall, or open the event's stalls and press **Get a pass**. You can hold up to **3 passes at once**, one per stall.
- **Your map** (on My passes) shows the entrance, the stalls you hold passes at with your number, and warm places to wait. With location on, it also shows you and the walk to each stall. No other stalls or people are shown, and the map is drawn on your phone.
- **Android app:** install the FestiFlow APK (see `apps/android/README.md`). It is the same app running full-screen in Chrome, with its own icon, and event and stall QR links open in it.
- **My passes** shows each pass: your number, how many people are ahead, when you'll be called, and advice:
  - **Time to warm up:** there's time to go to the nearest warm place and come back.
  - **Stay close to the stall:** the wait is too short for the round trip.
  - **Head back now:** it's nearly your turn.
- **When you're called** the pass turns green, shows a countdown and a **one-time QR and code**. Show it at the counter before the countdown ends, or the pass becomes a no-show. The phone vibrates and, if you allowed notifications, shows one.
- **Leave queue** gives your place to the next person.
- **Walking times from where you are (optional):** on My passes, press **Turn on location**. You're asked once whether you're at the event. While you're inside, your pass shows how far you are from the stall and tells you when to head back. Your phone does this itself. FestiFlow only receives which 10 m square you're in, for the organiser's crowd map, filed under a random code rather than your account, and never your coordinates. **Turn off** stops it immediately. Location needs an https page.
- A paused stall keeps your place. A stall past its closing time, or whose wait would run past closing ("last orders"), stops taking new passes.

## Vendor desk

- **In queue / Next up / Clears in / Served today** at the top.
- **Counters:** **Call next** calls the next guest to that counter. Their phone shows a code and QR. **Scan a pass** (camera) or type the code and press **Check in**. Each code works once. If the guest doesn't come, **Mark no-show** becomes available when the call window ends.
- **Stall settings:**
  - **Taking new guests:** pause or resume joining. Guests already in line keep their places.
  - **Running behind:** add 5 minutes at a time to every guest's estimate.
  - **Closing time:** last orders are automatic.
  - **Time per guest** and **Open counters** (limited by the trained staff the organiser set).
  - **Note for guests**, shown on the stall list (for example "Card payments only").
- **Pin your stall's location** (once, when you've set up): answer "Are you standing inside your stall?", and the desk takes one accurate reading. The organiser's map moves your stall to where you really are, and visitors get walking times to you. A wrong pin can only be reset by the organiser.
- **Stall QR** shows the join QR to put on display.

## Organiser

- **Overview:** live waiting, called and served totals, and a table per event with each stall's queue, counters, wait to join and status. Refreshes every 5 s.
- **Events → New event:** start blank or from the winter market template. See [organiser-guide.md](organiser-guide.md) for the form. Saving gives you a join QR per stall and a vendor invite code per stall (**QR & invites**).
- **Live map:** the venue as it is on the day. Areas move to where vendors pinned their stalls; the drawn plan stays as a dashed outline. Busy 10 m squares are shaded with a count (only squares with 3 or more visitors who opted in), and each stall shows its queue. Switch between **Map** and **3D**. Place warm places by clicking **Place** and then the map, and **Reset** a wrong vendor pin.
- **Vendors:** everyone who signed up with your invite codes, their stall and when they were last at the desk. **Remove** signs them out everywhere and stops their account working. Unused invite codes are listed so you can hand them out.
- **Visitors:** everyone in a queue right now, plus anyone who finished in the last two hours, with ticket, stall, status and how long they waited. Visitors without an account show as "Guest".

## Simulation

The **Simulation** button (header, or `/simulation`) works in local and demo mode only. **Start simulation** creates:

- an event, **Winter Market (simulation)**, with Hot cocoa, Santa photos and Gingerbread bakery queues;
- an organisation, **Winter Market Co. (demo)**, with ready-made accounts (password `winter-demo-2026`):

| Account | Email |
|---|---|
| Organiser | `organiser@demo.festiflow` |
| Vendor: Hot cocoa | `cocoa@demo.festiflow` |
| Vendor: Santa photos | `photos@demo.festiflow` |
| Visitor | `visitor@demo.festiflow` |

The demo market has a venue location. Hot cocoa and the bakery are pinned on each other's side of the market, so the live map visibly follows the pins. Santa photos is left for you to pin from its vendor desk (**Demo: pin at the drawn spot**), and the visitor app offers **Use a demo position**, since nobody is standing at the demo venue. Simulated visitors then join the queues. Simulated staff call and check them in, and a few don't show up or leave. Everything runs through the real queue engine, so every screen behaves as it would at a real market. Turn off **Simulated staff serve the queues** to serve every guest yourself from a vendor desk.

Simulated visitors are labelled "Simulated visitor" everywhere and only use the simulation's own event. Real visitors who join it (for example the demo visitor) are never checked in by simulated staff: check them in from the vendor desk. **Stop simulation** stops new arrivals and serving. The accounts and event stay until the server restarts (in-memory store).



## Tested on real phones

| Tester | Phone | How | Result |
|---|---|---|---|
| Tholkappian | Redmi Note 13 5g, Android 15 | Live site in Chrome | Visitor, vendor desk and organiser workflows work as described in this guide. |
