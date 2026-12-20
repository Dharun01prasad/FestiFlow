# Organiser guide

How to set up your own event in FestiFlow, what the predictions are based on, and what location does.

## Set up an event

1. Create an organiser account at `/signup?as=organiser` (or sign in at `/signin?as=organiser`).
2. Choose **+ New event**, then **Blank event** or the **Winter market template**.
3. Fill in the form. Every field is checked as you type, with the same rules the server uses, and the bar at the bottom names the first problem.

| Section | What you set |
|---|---|
| **Event details** | Name, start and end (wall-clock time in the event's time zone), time zone. |
| **Staff and timing** | **Trained staff**: people you can move between queues. Each open counter uses one. **Call window**: how long a called guest has to reach the counter. **Walk-back buffer**: extra time added to every walk back to a queue. |
| **Venue layout** | Areas on a 60 × 40 m grid. Drag an area to move it. Drag its red corner handle to resize it. Or select it and use the arrow keys (Shift + arrows resizes), or type exact sizes. The layout is just the **entrance** and **one box per stall** (type *Stall*, or *Warm place* for an indoor spot to wait). There are no walkways or stages to draw. Mark indoor or covered areas as sheltered. On the day, vendors pin their real spot and the live map follows the pins. |
| **Stalls** | **Queue stalls** hand out tickets. Each has a name, a ticket prefix (1-3 letters, for example `N` gives N1, N2…), an area, a number of counters, how many are open now, and the minutes one worker takes per guest. **Warm places to wait** (activities) are where guests can go while they wait. They have no counters. |
| **Venue location** | Turns on the live map, stall pins and walking times. See [Location](#location) below. |

4. Choose **Create event**. You get:
   - **The event QR and event code** (like `FF-7K3QX2`). Put them on posters, tickets and social posts. Visitors scan the QR, or type the code in the app's **Stalls** tab, to see this event's stalls. Visitors never see a list of all events.
   - **A join QR code for each queue stall.** Press **Print** and put one where people queue. Guests scan it with the phone camera, with no app or account.
   - **A vendor invite code (`VEN-…`) for each queue stall.** Send each vendor their own stall's code. They sign up at `/signup?as=vendor` with it and land on that stall's desk. Treat the codes like passwords.
   - **A co-organiser code (`ORG-…`).** Another organiser signs up with it to join your organisation instead of creating a new one.

   Both are on the event's **QR & invites** page and, for vendors, on **Vendors**.

### Changing an event later

Open the event from **Events**, choose **Edit**, then **Save changes**. Guests see the changes on their next refresh, within 5 seconds.

- A stall that still has guests waiting or called can't be removed. Neither can a counter that has called a guest. Serve or cancel those guests first.
- If someone else saved the event since you opened it, you're asked to reload, so nobody's changes are silently lost.
- Removing a stall stops its invite code working. Adding a queue stall creates a new invite code. The co-organiser code never changes.
- Vendors change their own stall's day-to-day settings from the desk: pause, closing time, running late, minutes per guest, which counters are open, and a note for guests.

## How the predictions work

FestiFlow makes two kinds of estimate. Both are simple, explainable formulas. They aren't trained models.

### 1. A guest's wait and walking advice (the pass)

- **Place in line ("ahead")** counts the guests at the same stall with a lower ticket number who are waiting or called. It also counts guests redeemed less than one service time ago, because they are probably still at the counter.
- **Estimated wait** = `ceil(ahead ÷ open counters) × minutes per guest`, minus the time the current guest has already been served, plus any **running behind** delay the vendor set. For example, 5 ahead, 2 open counters and 3 min per guest gives `ceil(5/2) × 3 = 9 min`. With no open counters there's no estimate.
- **Last orders:** if the stall has a closing time and *now + estimated wait* is past it, new passes are refused.
- **Walking advice** compares that wait with the walk to the warm place and back, plus the walk-back buffer. Walking times come from where stalls were **pinned on the day** (vendors pin from their desk; you place warm places on the live map), at a crowd pace of 0.8 m/s with a 30% detour. The layout you draw is a sketch and no longer gives walking times. Each guest is pointed to the warm place with the shortest walk from their stall. Until the stall and a warm place are pinned, the pass shows no walking advice. Without a warm place, or if it shares an area with the queue, the pass shows no walking advice.
  - **Go and warm up** (roam): the wait is at least *walk there + walk back + buffer*.
  - **Head back now**: the wait is no more than *walk back + buffer*.
  - **Stay close**: anything in between.
- When the guest is called, the pass switches to **go to the counter**, with the call window as a countdown.
- The pass refreshes every 5 seconds. After two failed refreshes it hides the advice and shows when it last updated, so guests never act on stale numbers.

**Accuracy.** The estimate is only as good as the *minutes per guest* you enter, which are labelled "assumed" everywhere. It doesn't yet learn from real serving times. Guests who leave without cancelling, or counters that open or close, change the real wait.

### 2. Staffing comparison

The staffing comparison (which plan of workers clears the queues soonest, with its benefit and downside) is still in the API (`POST /api/compare`, using `@festiflow/simulation`), but the organiser screen for it and the 1,000-visitor venue rehearsal were taken out of the web app in v2 to focus on running real queues. The **Simulation** button replaces them for demos. See [user-guide.md](user-guide.md#simulation).

## Location

Location is optional. It needs the **venue location** in event setup: the latitude and longitude of the map's **bottom-left corner**, plus the compass bearing of the map's top edge (0 = north, 90 = east). Stand at that corner and press **Use this device's location**, or type the values. Browsers only share location on `https://` pages (or `localhost`).

- **Vendors pin their stall once.** From the desk: "Are you standing inside your stall?" → one accurate reading (better than 30 m, inside the venue). The pin doesn't change during the day. If it's wrong, **Reset** it on the live map and the vendor pins again.
- **Warm places** have no vendor: on the live map, press **Place** and click where it is.
- **The live map follows the pins.** Each area moves to where its stalls were pinned; the drawn plan stays as a dashed outline, with the distance it moved.
- **Visitors opt in.** Their phone asks once whether they're at the event, then works out walking times **on the phone**. It sends only which 10 m square it's in (or nothing when outside the venue), under a random code that isn't linked to their account, and the server forgets it after 90 seconds. No coordinates, positions or trails are stored or shown.
- **Crowd heat** shows how many opted-in phones are in each 10 m square. Squares with fewer than 3 are hidden, so nobody can be singled out. It's an undercount (only phones that opted in) and a guide for where to send staff, not a safety measure.
- **Accuracy limits:** phone GPS is often 5-20 m off outdoors and worse near buildings. Under 20 m the pass says "right by the stall" rather than giving minutes. Location has **not been tested on a real phone at a real venue** yet; in tests the browser's location is emulated.
