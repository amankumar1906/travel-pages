# Planning a trip

[Travel Pages](../README.md)

Try the four-day Kyoto itinerary at `/example`. Edits to the example stay in the browser until **Save a copy** creates a new trip. Saved trips autosave. Anyone with the link can read the conversation, edit the trip and approve or discard suggestions. Share the link only with your group.

## Start a trip

Choose blank days, [import an itinerary](#importing-from-an-agent) or ask Travelbot to plan up to 14 days. Before building, check **Plans to keep** for bookings and must-see stops.

Choose **Create itinerary → Plan with Travelbot**. Describe the destination, dates and anything that matters to you. The status follows the outline as it arrives, from checking dates to preparing the day headings and summary. Travelbot asks for missing details. Confirm the summary with **Build itinerary** or send a correction before generating. The summary and original conversation carry over to the saved trip.

The board shows one live status line. Open Travelbot for a summary and expand **Day-by-day checks** for details. When a route is unavailable or uses another mode, the planner keeps an estimate. Check opening hours and service schedules separately.

Other tabs see the saved days arrive. Opening a link never starts an AI call. **Pause** cancels generation. After an interruption, **Resume planning** starts at the first incomplete day and **Keep this itinerary** leaves the rest blank for manual editing.

## Edit the board

The board opens with up to four days side by side. If days are offscreen, use the arrows to slide one column at a time or **View all days** to zoom out. The day tabs, arrows and horizontal scrollbar disappear when every day fits. Choose **Day view** to return to the selected day. A short tip introduces zoom the first time you open a longer trip.

Select a day heading to zoom in on it, or click the percentage to reset to 100%. Pinch, use the + and − controls or scroll with Ctrl or ⌘ held down to zoom. Drag the background or hold Space and drag to pan. Your view stays local to the tab.

Drag a stop to reorder it or move it to another day. On a phone, swipe between days or drag a handle onto a day tab. With the keyboard, focus the handle, press Space, move with the arrow keys and press Enter. Escape cancels. The app saves the final position and keeps the stop’s time and notes.

The trip has one panoramic cover. Older documents use their first saved day photo until a trip cover is chosen. Their original day photos stay in the document for compatibility. **Change cover** offers a [gallery](../apps/web/PHOTOS.md), an upload, a reset and a way to remove the photo. The browser crops and compresses each upload before saving a small JPEG or WebP in the trip document. Each cover is limited to 95,000 characters and the whole request to 1,000,000 bytes. Gallery choices use a short ID.

Click a stop to edit its name, time, address and notes in a dialog. Save commits the draft. Escape or Cancel discards it. Each connector between two stops opens travel options. Dragging, deleting or changing a location clears travel details only for broken connections. Undo restores the original stops and travel details. **Export PDF** downloads the current plan as an A4 document in the browser.

Use **Trip options** (••• on the cover) to change the cover or delete a saved itinerary. Anyone with the link can permanently delete the trip and its chats for the whole group. Confirm the trip name before deleting. A new edit invalidates an open confirmation and connected screens close the deleted trip.

## Share the plan

Open a saved link in two browser windows. Click the green online count beside **Trip checks** to open **Trip chat**, change your display name and message the group. The count includes your own connected session. Your browser remembers your name in local storage. Each saved message records the name you used when sending it. Move a pointer over a stop, open its editor and change the time. The other window sees your cursor and an editing outline. Title typing appears immediately. Changes inside a stop dialog stay private until **Save changes**. Guest names are self-chosen and unverified. Anyone with the URL can edit and read both conversations.

Each saved itinerary has one shared Travelbot thread. New replies and decisions appear for the group after they save. The public example keeps each visitor’s edits and conversation separate until they save a copy.

## Play trip

Open [the Kyoto example](https://itinerary-web.blackbush-234f04fb.westus3.azurecontainerapps.io/example) and press **Play trip** on the cover. Choose **All days** to see the whole route, pick a day, or pause the tour and explore the map. Select the current stop card to return to it on the board. Escape closes the player. With reduced motion enabled playback starts paused at the first stop.

This is a private preview of the board as you opened it. Your group can keep editing. The board catches up after you close the player. Playback never writes to the trip or chat.

- Solid blue follows a walking or driving path. When a mode is missing the player suggests walking for short distances or driving for longer ones. It leaves the saved mode alone. Paths can start or end at a nearby street entrance.
- Dots indicate an illustrative connection, including flights, trains, transit and legs with no verified route. Missing locations keep their place in the stop sequence without a pin. If WebGL or map data is unavailable you can still step through the stops.

### Locations and overnight stays

Search **Address** in a stop or overnight stay and choose a result, or select **Drop a pin** to mark a meeting point. A city match only centers the map. You can save free text at any time and revisit unpinned stops under **Trip checks → Check locations**. Changing an address clears its pin. In **Check locations**, select up to 12 stops or stays and choose **Find and add pins**. Only names and addresses are sent for matching. The results save together and can be undone. Ambiguous matches stay editable.

Each day except the last has an optional **Add stay** placeholder. Choose **Same as last night** to reuse a confirmed stay and its pin. Select a stay for one or more nights, with optional travel modes to the hotel and to the first stop the next morning. Choose overnight travel for a direct transfer such as a sleeper train. The shared document and PDF keep these plans separate from activities.

The map shifts from daylight to evening on the way to a stay, shows a crescent over the hotel and lifts into sunrise before leaving. The lighting follows playback time, including seeks, and does not predict local sunrise or sunset. A blank night keeps the day transition without drawing an assumed journey. Trip checks flags missing journeys between stops and likely overnight transfers. When both stops are pinned, a gap of at least 80 km in a straight line prompts a transfer question. Otherwise address labels provide a rough hint. Blank local stays are optional and create no review item. These hints never block editing, sharing, export or playback.

## Trip checks and Travelbot

**Trip checks** sits beside the share button. Timing warnings appear locally as you edit. Choose **Run AI review** to check the schedule and look up a forecast. You can approve an addition or move, discard a suggestion, or choose **Ask Travelbot** to prepare a question about that finding. Open Travelbot from the bottom right at any time. **Export PDF** sits at the right end of the day tabs or beside the last heading when all days fit.

**Travelbot** is available from the start. Ask “Find the best time to add Ginkaku-ji” or “Could we reorder day two to cut down on backtracking?” Use the three dots on a stop to ask about the place, alternatives, timing or food nearby. These shortcuts fill an editable draft. You choose when to send.

In a saved trip, ask “Is the Getty Center open on April 6, 2027?” Travelbot can check the web for hours, admission, closures, entry requirements and other changing travel facts. Choose a source below its answer to open the original page. If a search returns no usable citations, Travelbot says it could not verify the answer. Initial plans, trip checks and attached tickets do not run web searches. Weather and travel times still use Azure Maps.

Paste a booking confirmation or choose **Attach ticket** in Travelbot for a PDF, JPEG, PNG or WebP file up to 12 MB. Remove personal details, barcodes and booking codes first. For a PDF, choose one page to attach. A flight ticket can add an airport stop or update an existing placeholder. Check the airport, local date and scheduled time before approving. For a round trip, specify one arrival or departure at a time. Text left in the message box becomes part of the shared conversation.

When Travelbot adds or replaces a mapped stop, it checks the journeys on either side. Approval saves the available walking or driving times with the stop. If a route is unavailable, use the connector to enter it manually. On opening a trip with a previously approved edit, the board can preview up to two missing routes between automatically pinned stops. Select a preview and choose **Save** to include it in the shared plan.

In a long conversation, open **Trip memory** in Travelbot to see saved preferences, requirements, places to avoid and decisions. Everyone on this itinerary shares this memory. **Forget** removes a fact for everyone. It leaves the transcript and original trip brief intact. A newer correction takes priority over older preferences, and the board is authoritative for scheduled stops.

Travelbot proposes one change at a time. Check the fields, position and affected travel connections before choosing **Approve** or **Discard**. Approval saves the edit and conversation together. Discard removes the proposal without changing the plan. **Undo** in the same panel restores the previous plan until another action or reload. A new message replaces a pending proposal. Manual changes to the days clear outdated suggestions while preserving the conversation.

For lodging, ask Travelbot to add a hotel for the whole trip or provide check-in and checkout dates. Review the nights, skipped bookings and any duplicate hotel stops before approval. A December 27–30 stay covers the nights of December 27, 28 and 29. Approval updates the itinerary and never reserves a room. One undo restores the previous plan.

## Importing from an agent

**Open itinerary** takes pasted JSON. **Copy prompt**, beside the input, puts instructions on the clipboard that an external agent can follow. Here is a two-day example.

```json
{"title":"Lisbon","days":[{"date":"2027-05-15","activities":[
  {"name":"Lunch","time":"13:00","address":"Market Hall","notes":"Meet outside"}
]},{"date":"2027-05-16","activities":[]}]}
```

- `title`, each day's `date` (YYYY-MM-DD) and `activities` list, and each activity's `name` are required.
- `time` (24-hour HH:MM), `address` and `notes` are optional.
- `travel` on each stop after the first describes the journey from the previous stop that day. For example, `{"mode":"walk","minutes":15,"km":1.1,"source":"estimate"}`. Modes are `walk`, `drive`, `bike`, `transit`, `train`, `ferry` and `flight`. Only mode is required. Source can be `estimate`, `manual` or `route`.
- Days and activities keep the order they are written in.
- Fields the schema does not know are rejected by name, not dropped, so nothing an agent wrote is lost without notice.
- A Markdown code fence around the JSON is accepted.

Invalid input stays in the field. Text that is not JSON gets a line and column, with the cursor placed on the fault. A document with faulty fields gets one line per field, each with its path. Nothing is saved until the whole document is valid.
