# Organiser guide

How to set up your own event in FestiFlow, what the predictions are based on, and what location does.

## Set up an event

1. Open `/organiser` and sign in. In local mode, choose the **Organiser** sample.
2. Choose **+ New event**. Or open **Event setup** on the sample market and choose **Copy this layout into a new event**.
3. Fill in the form. Every field is checked as you type, with the same rules the server uses, and the bar at the bottom names the first problem.

| Section | What you set |
|---|---|
| **Event details** | Name, start and end (wall-clock time in the event's time zone), time zone. |
| **Staff and timing** | **Trained staff**: people you can move between queues. Each open counter uses one. **Call window**: how long a called guest has to reach the counter. **Walk-back buffer**: extra time added to every walk back to a queue. |
| **Venue layout** | Areas on a 60 × 40 m grid. Drag an area to move it. Drag its red corner handle to resize it. Or select it and use the arrow keys (Shift + arrows resizes), or type exact sizes. Area types are queue area, warm place to wait, stage, entrance and walkway. Mark indoor or covered areas as sheltered. |
| **Stalls** | **Queue stalls** hand out tickets. Each has a name, a ticket prefix (1-3 letters, for example `N` gives N1, N2…), an area, a number of counters, how many are open now, and the minutes one worker takes per guest. **Warm places to wait** (activities) are where guests can go while they wait. They have no counters. |
| **Walking times** | Estimated automatically from the map. Type a number to override one route, or press **Auto** to go back to the estimate. |
| **Location** | Optional. See [Location](#location) below. |

4. Choose **Create event**. You get:
   - **A join QR code for each queue stall.** Press **Print** and put one where people queue. Guests scan it with the phone camera, with no app or account.
   - **Staff codes.** There is one organiser code (`ORG-…`) and one vendor code (`VEN-…`) per queue stall. Vendors open `/vendor` and type their code. Treat the codes like passwords and give each vendor only their own stall's code.
   - **An organiser session for the new event.** **Sign out** and sign in with another code to switch events.

### Changing an event later

Open **Event setup** and choose **Save changes**. Guests see the changes on their next refresh, within 5 seconds.

- A stall that still has guests waiting or called can't be removed. Neither can a counter that has called a guest. Serve or cancel those guests first.
- If someone else saved the event since you opened it, you're asked to reload, so nobody's changes are silently lost.
- Removing a stall stops its vendor code working. Adding a queue stall creates a new vendor code. The organiser code never changes.
- The seeded sample market is read-only, so the demo always behaves the same.

## How the predictions work

FestiFlow makes two kinds of estimate. Both are simple, explainable formulas. They aren't trained models.

### 1. A guest's wait and walking advice (the pass)

- **Place in line ("ahead")** counts the guests at the same stall with a lower ticket number who are waiting or called. It also counts guests redeemed less than one service time ago, because they are probably still at the counter.
- **Estimated wait** = `ceil(ahead ÷ open counters) × minutes per guest`, minus the time the current guest has already been served. For example, 5 ahead, 2 open counters and 3 min per guest gives `ceil(5/2) × 3 = 9 min`. With no open counters there's no estimate.
- **Walking advice** compares that wait with the walk to the warm place and back, plus the walk-back buffer. The queue engine uses the **first** warm place in your stall list, not the nearest, so put the one you want guests sent to first. Without a warm place, or if it shares an area with the queue, the pass shows no walking advice.
  - **Go and warm up** (roam): the wait is at least *walk there + walk back + buffer*.
  - **Head back now**: the wait is no more than *walk back + buffer*.
  - **Stay close**: anything in between.
- When the guest is called, the pass switches to **go to the counter**, with the call window as a countdown.
- The pass refreshes every 5 seconds. After two failed refreshes it hides the advice and shows when it last updated, so guests never act on stale numbers.

**Accuracy.** The estimate is only as good as the *minutes per guest* you enter, which are labelled "assumed" everywhere. It doesn't yet learn from real serving times. Guests who leave without cancelling, or counters that open or close, change the real wait.

### 2. Staffing comparison (organiser cockpit and venue view)

**Compare with live counts** takes the people waiting or called at each queue right now and works out, for each staffing plan, when the last of them would be served: `ceil(people ÷ workers) × minutes per guest` per stall. The plan's time is the slowest stall.

The plan that clears everyone soonest is recommended. The result always shows:
- the **benefit** (how much sooner everyone is served);
- the **downside** (any stall that gets slower);
- the **assumptions**: no new arrivals, no walking time, and every worker available immediately.

The current plan is one worker per open counter. A tie keeps the current plan. Nothing is applied automatically: the organiser decides and tells the team.

The **rehearsal** uses the same formula with a crowd you type in ("everyone arrives at once"). It is always labelled SYNTHETIC and is never mixed with live counts. The 1,000-visitor replay in the venue view runs a full time-stepped simulation of the sample market.

## Location

Location is **optional** and only for guests who opt in on the Expo app. It lets FestiFlow count roughly how many opted-in phones are in each area.

- **The phone works out its own area.** It converts its GPS reading into map metres using your anchor, then checks which area contains it. **Only the area name is sent, never coordinates.** Readings are forgotten after 60 seconds. Positions and trails are never stored or shown.
- **The anchor** is the latitude and longitude of the map's **bottom-left corner**, plus the compass bearing of the map's top edge (0 = north, 90 = east). Stand at that corner and press **Use this device's location**, or type the values. Browsers only share location on `https://` or `localhost` pages.
- **Accuracy limits:**
  - Phone GPS is often 5-20 m off, so areas smaller than about 10 m wide are unreliable.
  - A reading counts only if its whole accuracy circle fits inside one area. Readings near edges, or worse than 50 m, are dropped.
  - Overlapping areas are flagged in the editor, because a phone in the overlap can't be placed in one area.
- **What isn't verified:** the zone maths is unit-tested, but location has **not been tested on a real phone at a real venue**, because no Android device or SDK was available. Treat zone counts as an undercount and never as a crowd-safety measure.
