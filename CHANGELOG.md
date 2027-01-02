# Changelog

The version is shown in the site's footer. Small updates add 0.01, larger updates 0.1, major updates 1. See "Versions" in the README.

## v2.01

- **Rate part of a road:** on roads over 200 m, "Rate this road" now asks which part was walked. A small map shows the road in pieces of up to 150 m, starting on the most faded one. The whole road can still be rated, with how much it counts shown on the button.

## v2.0

- **Faded and solid roads:** colour still shows the score, and how solid the line is shows how sure we are. A long rating leaves a road faded; it turns solid as more people rate the same spot. This replaces the dashed lines.
- **New scoring:** every rating that covers a part of a road counts there. Ratings up to 150 m count fully and longer ones less. Each person counts once per part, and ratings over a year old count less. A road's score is the average of its parts, by length. Before, it was the median of all its ratings.
- **Tracing over a rated road:** the form now invites people to add their rating to that road, for just the stretch they traced. They can still say it is a different road, or keep only the new part.
- The About page explains the new scoring with an example.
- **To go back:** v1.39 is commit `658c82d`. Nothing in the database changes, so going back loses nothing.

## v1.39

- **Simpler walking feed:** the posting box is one line until you tap it; the starters, place and posting rules appear when you write. Filters are plain tabs, the street of the week is one slim row, and Like and Thanks show as icons with a count.
- **Your rank card:** now yellow, with your streets, distance, junctions, ratings and neighbourhoods, progress to the next milestone, streak, the areas you lead, and a link to your contributions.
- **Leaderboard page on computers:** the feed lines up with the rankings beside it, and the empty gap under the rankings is gone.

## v1.38

- **Donate in the menu:** opens the About page at the donation button.
- **Activity pin on Leaderboard:** the number of posts, replies and ratings by other people since you last opened it. It clears when you open the Leaderboard, where the new entries are marked "New". First-time visitors see the last seven days. It is remembered in the browser, separately on each device.

## v1.37

- **Donations:** a "Support Walking Project" section on the About page with the Razorpay donation button. It loads only when someone reaches that section.
- The privacy policy now explains how donations are handled.

## v1.36

- **"I'd walk this":** a hype button for streets in the walking feed, in place of "Same here". It shows on the street of the week, on street ratings and on posts about a street. The count belongs to the street, so it is the same everywhere that street appears.
- No new SQL beyond v1.35's `supabase-feed.sql`.

## v1.35

- **Livelier walking feed:** each rating shows its score, a drawing of the route, its best part and what needs most work.
- **One-tap starters for posts:** Something in the way, A lovely spot, It got fixed, Hard to cross.
- **Street of the week:** the best rated street of the last seven days. It needs at least three streets rated that week and a score of 50 or more.
- **Less repetition:** several ratings by one person in the same neighbourhood within six hours show as one entry.
- **Filters:** All, My area, Posts and Fixes.
- **Like and Thanks:** people can like or thank any post, rating or milestone in the feed. "Same here" stays on posts.
- **Replies:** short replies under a post, one level deep, with the same checks, reports and moderation as posts.
- Hints inside text boxes are now translated in Hindi and Marathi.
- **Setup:** run the updated `supabase-feed.sql` once in Supabase. Until then the feed works as before, without likes, thanks and replies.

## v1.34

- **Merge any two roads (admins and moderators):** press "Merge with another road" in a road's panel, or "Merge two roads" in Admin tools, then tap the second road on the map. Roads next to the first one are offered as buttons. A preview shows both roads and lets you choose which name to keep.
- **Undo for merges:** "Recent changes" under Overlapping roads lists the latest merges and trims, each with an Undo.

## v1.33

- **Breakdown in the rankings:** on Analysis, tap a road or junction in the ranking to see its score for each parameter, its best and weakest parts, and its score by time of day. "View on map" opens it on the map. The road ranking now fits a phone screen without scrolling sideways.

## v1.32

- **Both sides together:** "Only if they are similar" now has a warning sign before it.

## v1.31

- **Road name filled in:** when a new route carries on straight from the end of a rated road, that road's name is filled in, with a note. It can be changed, and a name you typed is never replaced.

## v1.30

- **Keep only the new part:** when part of a traced route runs along a rated road, the form asks people to rate only the part that isn't rated yet, and one tap trims the route to the new street, with an Undo.
- **Trim for admins and moderators:** Overlapping roads now says whether a pair is the same road or only partly the same. Trim cuts the shared part off one road, with a preview on the map first and an Undo after. Answers and scores stay the same.

## v1.29

- **Overlap warning fixed:** a route that only crosses, meets or carries on from a rated road no longer counts as overlapping it. Only the part running along the same road counts. The admin list of overlapping roads and the "better or worse" comparison use the same check.

## v1.28

- **Better share message:** it opens with "Check out my rating", shows one "Walkability Rating" whichever side was rated, and has space between the lines. Two footpaths rated together show their average.

## v1.27

- **Junction drawing:** it now shows only crossing the side street. Crossing the main road is covered by "Across the road". The question's heading is now "Across the junction".
- **Accessibility options:** the "on wheels" options now describe a clear path and gentle slopes, and its hint no longer mentions bollards. "With little or no sight" has a new option, "No tactile paving, but a clear path" (60). Older ratings keep their scores.

## v1.26

- **Clearer drawings for Level & Step-free:** the footpath and kerb ramp drawings now show a good and a bad example, one above the other.

## v1.25

- **Crossing Safety starts with where people cross:** at a junction, mid-block, or no crossing takes place. Only the questions that fit are asked, and picking both averages them.
- **No crossing asks why:** "No need to cross here" is left out of the score; "People want to, but can't" scores 0.
- **Kerb ramps moved back to Level & Step-free,** next to the question about the footpath itself.
- **More drawings:** footpath width, property ramps, kerb ramps and tactile paving now have a "What does this mean?" drawing. Words inside the drawings are translated.
- **Shorter form:** one-lane roads are asked only how safe it is to cross, "Who did you check for?" is gone from Accessibility, and "Personal Safety" has a shorter name.
- Ratings made before this keep their scores.

## v1.24

- **Side drawing says Start and End:** place names looked up for the two ends of a route were often wrong or not what people call the spot. The drawing, the rating step, the review step and the PDF report card no longer use them.
- **Side drawing in Marathi and Hindi:** its labels and the banner on the rating step are now fully translated; parts were in English.
- **"Same as your last stretch?" removed:** the street form no longer offers to reuse the time of day, zoning, density, date and neighbourhood of the previous rating.
- **Straight to the side drawing:** choosing "One side" now scrolls to the drawing, so you can tap the footpath right away.
- **Time of day from GPS:** after "Walk it (GPS)", or "use my location" at a junction, the time of day is filled in. It can be changed, and a time you picked yourself is kept.
- **Shorter hints:** the text under each parameter title, on streets and junctions, is now one short line, or gone where the card already explains itself.

## v1.23

- **Rate the side you know:** the form now asks "Which footpath are you rating?" with "One side" or "Both sides together", instead of asking which side is worse. One side is enough; the other can still be rated straight after.
- **Clear Path checklist:** tick what gets in the way (hawkers, parked vehicles, utility boxes or poles, property ramps, bus stop, trees, shop displays, construction, missing footpath, something else). Optional and not scored; it shows in the rating and the report card.
- **Crossing questions in one place:** kerb ramps moved from Level & Step-free to the Crossing Safety card, so Level & Step-free only asks about the footpath itself.
- **Side streets asked only if there are any:** one yes/no question decides whether side-street traffic and kerb ramps are asked. "No" leaves them out of the score, as the old "nothing to cross" answers did. Scoring is unchanged.
- **Second footpath:** the answer for crossing the road is still copied from the first side, but side streets are asked again, since they can differ from one side to the other.

## v1.22

- **Maps match:** the maps on the rating form, junction form, existing road picker and dashboards now use the same muted street colours as the Map tab.
- **Rating maps open where you were looking:** the route map and junction map start at the Map tab's last position and zoom (the centre of all ratings if you haven't moved it), instead of a fixed point. Moving the rating map yourself is not undone unless you move the Map tab again.

## v1.21

- **Tidier rating page on phones:** the form starts much higher. The top card is one compact block (the "Submit rating" label and "About 5 minutes" chip show on larger screens only), the steps are a slim row of numbered dots with the current step named and the time left beside them, and cards have less padding and space between them. On a typical phone the route map now starts about 150 px higher, so the whole map is on screen.

## v1.20

- **Beta note for Marathi and Hindi:** the language choices in the menu, and the language question on first sign-in, now say that Marathi and Hindi are in beta and there could be mistakes. The note is shown in the language you have chosen (all three in the first-sign-in question).

## v1.19

- **New link preview card** (what WhatsApp and other apps show for a link to the site): the map of the whole Mumbai region fills the picture, with all of MMR shown alike. A white card holds the logo, then "Mumbai State of Walking" with "State of Walking" on one line, and a yellow "Dashboard" tag. The question, the "Rate a street or junction near you" button and the web address sit below, and the Walking Project logo is at the top right.

## v1.18

- **Walking feed stays the same size:** the box shows 10 posts and updates, and the rest scroll inside it, instead of making the leaderboard page longer and longer. "Show older" loads more inside the box, and a refresh keeps your place.

## v1.17

- **One city walkability score:** the Analysis page now works it out the same way as the map: the median of the roads' own scores, so each road counts once however often it was rated. Before, Analysis took the median of every single rating, so busy roads pulled it their way and it didn't match the map. The two now agree when the map has no filters on.

## v1.16

- **Press and hold a street or junction to start rating:** the map hint now says so. Holding on a road that is already rated offers "Rate this stretch" (its details filled in, as with the side panel), or a different stretch starting there. Holding on a rated junction offers to rate that junction. Holding anywhere else works as before: a street starting there, or a junction there.

## v1.15

- **Where do people cross:** "No crossing on this stretch" is now "No crossing takes place on this stretch".
- **Thinly rated roads look thinly rated:** a road with only one rating of each footpath is now drawn dashed, like a road with a single rating, and says "Only 1 rating of each footpath so far". Zoomed in, each footpath line is dashed while that side has only one rating of its own.

## v1.14

- **Tap empty map to deselect:** tapping the map away from any street or junction clears the selection, closes the inspector, and leaves nothing highlighted. The map no longer picks the first road again by itself until you tap one.
- **Crossing safety, clearer options:** each "Across the road" level now describes what crossing feels like (Easy and safe, Safe if you wait, Stressful, Risky, No safe way across), with the signals and markings in the explanation. Plain words replace jargon ("a safe place to stop in the middle" instead of "refuge island"). The top two levels need a crossing within about 100 m, and long detours count against a road. A footbridge or subway with stairs as the only way across is now named under the 25 level. Scores are unchanged, so earlier ratings keep their meaning.

## v1.13

Clearer options on the rating form.

- **Density and road size are tap chips,** like zoning: one tap each instead of opening a list.
- **Where do people cross:** the separate "Both" chip is gone; tap "At a junction" and "Mid-block" together for both.
- **Time of day** is now Morning rush, Afternoon, Evening rush and Night.
- **Personal safety hint** now says lighting is set to "Can't tell" for you in the morning rush and afternoon.
- **Surface Quality:** the 0 option is now "Unusable: dug up or caved in", so it is clearly different from "Many cracks or potholes" (25).
- **Cleanliness** is about litter, dumping and sanitation only. Puddles and standing water are rated under Surface Quality and, in the rains, Monsoon conditions, so water no longer lowers the score twice. Ratings already saved keep their scores.

## v1.12

- **Fix: "A street starting here" from a long press.** The start point was saved but no A pin appeared, so the next tap placed the start again instead of the stop. It now drops the A pin and scrolls the map into view, so the next tap sets the stop.
- **Scrolls to the next part of a card.** On cards with two parts (Level & step-free, crossing safety, shade & seating, accessibility, personal safety, and the junction cards), answering one part now glides to the part still to pick, if it isn't already in view.
- **Where do people cross:** tapping "At a junction" and "Mid-block" together now selects "Both", with all three highlighted. Tapping one of them again leaves the other.

## v1.11

Rating a road takes fewer taps.

- **Suggested area details:** a new route gets its zoning and density from the nearest rated road (within 300 m), and its road size from one within 40 m. A note says they were suggested; anything the reviewer picks themselves is kept.
- **Same as the last stretch:** within 8 hours of submitting a rating, the next one offers to reuse its time of day, zoning, density, date and neighbourhood in one tap.
- **Save and finish later:** a rating in progress is kept on the device for 7 days. Opening the form again offers to continue it or discard it.
- **Time left:** the step bar shows roughly how many minutes are left.
- **Questions that don't apply:**
  - No footpath: accessibility "On wheels" starts as "Pushed onto the road", with a note; it can still be changed.
  - Lane or gali: the optional "Where do people cross?" question is not shown.
  - Opposite footpath rated before submitting: noise, crossing safety and personal safety are now copied here too, as they already were when rated one after the other. Whether it had rained (monsoon) is copied as well.
- **Fix:** when another segment of a road on the map is rated, the form now opens on the first step, so the neighbourhood is asked along with the other area details.

## v1.10 · 27 December 2026

- **One report card for both footpaths:** when both sides of a road are rated, together or one after the other on the same day, the success window offers a single PDF with a page for each footpath, instead of a separate file for each side.
- **Area details of existing roads:** "Rate this street" in a road's side panel rates that same stretch, so its neighbourhood, zoning, density and road size stay copied and locked. Picking the road from the list, or a traced route matching it on the map, keeps only the road name and route: neighbourhood, zoning, density and road size are asked again, since a long road can pass through different neighbourhoods and kinds of area. The opposite footpath, rated straight after, keeps what was chosen for the first side.

## v1.09 · 27 December 2026

- **Second footpath:** when you rate the opposite side of a road, Noise, Crossing safety and Personal safety start with the first side's answers (they are usually the same for both sides), marked "Copied from the other side". Change any that differ.

## v1.08 · 27 December 2026

- **Street rating, lighting:** for morning and afternoon visits, Personal safety › Lighting is set to "Can't tell" for you, with a note, since street lights can't be judged in daylight. Switching to evening or night clears it; a choice you made yourself is kept.
- **Street rating, surface quality:** the 25-point option now says "Or broken or missing drain covers" under its name.

## v1.07 · 27 December 2026

- **Map start view:** the map opens centred on the middle of all rated streets and junctions, zoomed out to at least a neighbourhood view, instead of zooming in on a single street when there are only a few ratings. "Fit All" works the same way.

## v1.06 · 27 December 2026

- **Map hint:** "Press and hold the map to rate a spot" now shows on every visit. Using it or closing it hides it until the next visit.

## v1.05 · 27 December 2026

- **Map hint:** after the "Tap a road to see its rating" hint, a second hint shows "Press and hold the map to rate a spot" (on a computer, "Right-click the map to rate a spot"). It goes away once someone uses it or closes it.

## v1.04 · 27 December 2026

- **Phones:** the Account button is gone from the bottom bar, which is now Map, Rate and Analysis. Account, admin tools, About, language and Add to home screen are in the menu at the top right.
- **Map:** junction markers are smaller (18 px instead of 23 px), so they cover less of the streets around them.

## v1.03 · 27 December 2026

- **Traffic calming (junctions):** clearer options. "Speed breakers or rumble strips" now says speed breakers in plain words; "Raised crossing" explains it is like a wide flat speed breaker; "Kerb extensions: road narrows at crossings" replaces "Narrowed lanes or kerb build-outs" and explains what that looks like. Each option now shows a short line under its name. Scores are unchanged.

## v1.02 · 27 December 2026

- **Press and hold to rate:** replaces triple tap. Press and hold a spot on the map (or right-click it on a computer) to open the Rate this spot box. Double tap zooms in as usual again.
- **Rate this spot box:** redesigned with a location pin and the nearest neighbourhood, and two clearer choices, each with an icon and a line on what happens next.

## v1.01 · 27 December 2026

- **Triple tap to rate:** tapping the same spot on the map three times offers "A street starting here" (starts a street rating with that spot as the start point) or "A junction here" (places the junction pin there). Double tap still zooms in. Added to the FAQ.
- The FAQ answer on languages now points to the account menu.

## v1.0 · 27 December 2026

The first numbered version. What the site does at this point:

- **Streets and junctions:** rate a street (ten weighted parameters, each footpath on its own if needed) or a junction (about eight crossing-safety questions), with a PDF report card for each rating.
- **Map and analysis:** scores on the map across the MMR, with separate Streets and Junctions analysis.
- **Leaderboard:** city stats and goal, your rank and weekly streak, monthly and all-time rankings, neighbourhood champions, areas that need ratings, a sponsor banner, the walking feed, and All ratings (the full list of submissions).
- **Sharing:** share a rating or your rank, with links that open it on the map and a preview image for social media.
- **Accounts:** a slide-in account panel, language choice saved with the account (English, Marathi, Hindi), and Add to home screen on Android and iPhone.
- **Admin tools:** Manage ratings, Flags, Overlapping roads, Nearby junctions, Neighbourhood names, Feed, Sponsors, People and roles, and an Activity log of who changed what (written by the database), with counters for waiting work. Moderators get every tab except Sponsors, People and roles, and Activity.
- **Analytics:** Google Analytics through Google Tag Manager, described in the privacy policy.
- **Look:** grey and yellow switches on Leaderboard, Analysis and Admin tools, matching Submit rating.
