[2027-01-02]
- 2D & 3D map - the map lies on a table in a room, can be turned off in the client settings
- Table - things on the desk are shared with your side: throw the dice, flip the coin, drink the coffee, seal the letter, pet the cat, fire the cannon at the wooden troops
- Server - backend rewritten from PHP (Laravel) to Rust
- Orders - dragging a formation gives one smooth leg that keeps its shape and the angle of its units; ghosts can be dragged again before confirming
- Orders - rotate a whole formation with the knob above the selected group or the wheel while dragging
- Units - the general stands out: gold glow and a star badge on the 2D map, a larger gold-framed flag on the 3D map; drawn above other units

[2026-12-29]
- Formations - add camp (rest): 50% damage, x2 fatigue recovery that does not stack with houses; 30 minutes to enter or leave, moves wait in the queue, attacks do not
- Orders - fix follow: units walk after their target again
- Unit details - show fatigue gain and recovery per minute
- Sharing - cursor, paint and ruler reach other players faster, and the shared cursor moves smoothly
- Sharing - units dragged by another player move together with their cursor
- Sharing - show selection of other players; each player has their own color, green is always you
- Ruler - live for everyone who sees your drawings; removed when the tool is closed or the owner disconnects
- Paint - undo removes the whole last stroke; a shared eraser wipes only what its author's side drew
- Umpire - sees players' paint and rulers, live and after reconnecting
- Planning - a side sees the umpire's cursor, paint and ruler only inside its spawn zone
- Units - keep the angle set by the owner when moved by another player; sync rotation in planning
- 2D map - attacks are animated gunfire and falling shells; heavier damage means denser fire
- 2D map - add client setting to turn off the attack animation and get arrows and circles back
- 2D map - add coordinate grid every 100 map pixels, can be turned off in the client settings
- 2D map - cursor coordinates are always shown, not only in debug mode
- DirectView - show enemy fire on your units under attack; hidden shooters stay approximate
- DirectView - players no longer receive the fatigue of enemy units
- Suppression - add icon and 0% damage modifier; the attack of a suppressed unit is not drawn
- Suppression - players see it only for units in direct view
- Units - add `scripted` flag for units of a side played by an automated participant
- Orders - add `contactScript`: how a scripted unit acts on enemy contact out of its general's reach
- Orders - contact scripts: hold, scout, feint, support, delay, ambush, withdraw
- Umpire - contact scripts run in the umpire's turn; a new order overrules them
- Icons - use SVG instead of emoji for environment, formations, suppression, attack and retreat
- ResourcePack - `icon` of an environment state or a formation accepts an image URL or an emoji
- Unit limit - add shop mode: points per side, cost and optional maximum per unit type; the general is free
- Unit limit - shop is set when creating a room or in the umpire's settings during planning
- Briefing - add toolbar button to reopen the briefing and the unit limits at any stage

[2026-12-28]
- Objects Map - railway uses the same movement stats, pathfinding, and 3D rendering as a regular road
- Water - a unit loses half of its HP only when it really enters or crosses water; standing or marching along the bank costs nothing
- Smart path - a straightened route no longer cuts through a river bend
- Combat - artillery with `cant_attack_in_building` and `cant_attack_in_red_building` leaves the house while it has an attack target, even when standing on the building

[2026-12-24]
- Maps - cache the map, height map, and objects map in the browser for up to one day and refresh them when the file changes
- Loading - maps load in parallel, object-map indexing is faster, and static assets use gzip with browser cache

[2026-12-21]
- Messenger - a route can be set even when the selected units are in direct view
- Spectator - unit details show the command queue
- Spectator - the admin panel is available in read-only mode
- Planning - units cannot be placed or dragged inside each other; spawn uses the same collision range as the umpire tick
- Spawn - players can place opponent markers during planning and war
- Spawn - during planning opponent markers may stand outside the spawn zone to read vision
- Map sync - transferring a map copies only that side's units, without opponents
- War start - planning cannot become war while a side is over its unit limit

[2026-12-19]
- Fixes - Firefox pointer lock, iOS height map canvas, and Safari map load errors

[2026-12-18]
- DirectView - a new order replaces the whole command queue, including wait; an empty order stops the unit
- DirectView - surrendered units and messengers ignore direct-view orders
- Combat - direct fire at a unit outside direct view deals 30% damage; artillery area fire is unchanged
- Combat - auto-attack returns fire at enemies shooting this unit even when they are unseen, if they are in range
- Messenger - hand the same order to every pending recipient within 500m instead of chaining through friendly units

[2026-08-18]
- UI - Show unit damage for 5m
- Objects Map - Updated objects map for Essex with many fixes
- Fixes - Many async fixes on client

[2026-07-26]
- Spectator - add spectator & fixes
- Messenger - add 50m chain delivery through friendly units
- Messenger - improve auto-spawn routes and reuse active messengers for follow-up messages
- Messenger - improve routing around threats and delivery reports
- DirectView - clip move chains, attack targets and unit movement by fog of war
- DirectView - show partially visible artillery inaccuracy zones
- Environment - add forced formation setting for environment states
- Environment - force default formation in houses and column formation on bridges
- Movement - improve road and bridge environment detection; clear active ability after movement
- AI triggers - support at_game_time orders and runtime on_attacked / on_enemy_seen triggers
- Chat - show message timestamps as game time
- Formations - add limits by units & attack
- Umpire Board - in planning stage players units now shared to umpire map 

[2026-07-01]
- Disabled is_player_room map by default
  It was confusing for newbies couldn't access player red/blue map.
  To create player rooms, 
  I had to log in as a different user. 
  For example, using incognito or anonymous login.
- Enabled auto_stats_update by default
- Improved visual of unit detail stats button
- Chart view - fix errors

[2026-05-25]
- Unit Orders - fix render
- Unit Orders - optimize render
- Unit Orders - fix render for inaccuracy
- Live Timer - fixes
- Optimization - Optimize directView render
- Optimization - optimize roadPath algo

[2026-05-24]
- Maps without objectMap temporary broken because new messenger system
- Chat - add quote flow with linked preview and jump to quoted message
- Chat - add route capture for messenger delivery (auto/manual points, clear, counter)
- Chat - extract message card into separate component and improve message rendering UX
- Messenger - add auto-spawn in war for incoming orders with auto-route from generals
- Messenger - add delivery statuses (pending/in transit/delivered/failed/intercepted) and quoted order linking
- Messenger - improve delivery logic: threat-aware reroute, interception chance, partial/fallback delivery reports
- ResourcePack - add Messenger Logic config and editor (spawn/return HP delta, enemy kill chance)
- Environment - add tag-based water rules (`is_water`) with one-time HP penalty for `cant_swim` units
- ResourcePack Editor/Wiki - add `tags` field support for environment states and unit types
- DirectView - allow eligible players to issue move orders and sync them via socket
- DirectView - improve eligibility rules for player-issued orders (ownership/team/retreat checks)
- Movement - improve road pathfinding (water/river penalties, threat zones, partial path chaining)
- Unit Vision - If loaded objectsMap use for forest raycast vision
- Unit Vision - Add 10% bonus for vision in house
- Unit Vision - Fix right & bottom screen corners render
- Notifications - cycle focus unit-by-unit for "new orders" notifications
- ResourcePack - add cant_swim for unit & is_water for env tags. If unit cant swim and go in is_water env hp = hp / 2 once
- Admin Options - Add Admin Options menu
- Admin Options - Add briefing
- Admin Options - Add spawn zones for planning stage

[2026-05-21]
- Turn Timer - add LIVE per minute mode with start/pause control and LIVE badge for players
- Time sync - add live skip-time synchronization for clients with smoother timer updates
- Move - rework column and formation movement algorithms for more stable positioning on route turns
- Move - improve smart path integration for column first segment
- Move Overlay - optimize columns order render
- Unit editor - Fix bug, edit hp/ammo not save if select next unit
- DirectView orders - fix some strange move points
- DirectView LIVE - add animation

[2026-05-19]
- Massive control update

[2026-05-10]
- Debug - Add copy/paste unit data
- Chat - Umpire receive orders only for next tick
- Chat - multiple new messages now have only 1 sound alert
- Auth - Add error message if server down
- DirectView - add chain spread in `COLLISION_RANGE * 2` area
- DirectView - for non-direct visibility update only unit position
- DirectView - show attack & move commands
- Demo - fix loading last state instead of first snapshot
- Units - add suppression
- Loading - add background animation
- 3D Render - add 3D view when object map url is set
- 3D Render - add object map url for Essex
- 3D Render - Essex example is now live

[2026-05-08]
- Add auto rotate units by move/attack orders

[2026-05-04]
- Add player modal in planning stage
- Chat - bug fixes
- Chat - fix sorting
- Chat - allow editing messages before time skip
- Chat - add avatars
- Chat - add fallback title from Umpire map when unit is not found on map
- Server - Optimizations
- Bug - fix load room stage, weather, time can load with delay
- ResourcePack - Artillery max targets set to 1

[2026-04-27]
- Optimize backend from one thread to multi thread

[2026-04-26]
- Add is ready button for players
- Fix player hp/ammo edit float values
- Fix Disable heightmap & forestmap for players
- Chat improvements
- Add edit chat message

[2026-04-14]
- Add client settings for unit commands
- Add button for hide units
- Save camera
- Add wiki

[2026-04-11]
- Add beta room setting "isPlayerRoomMap"
- Add preview distance for ruler

[2026-04-05]
- Fix empty messenger when start war
- Fix selection update on click unit list in chat

[2026-03-29]
- Fix hotkey events for CTRL modifier
- Fix contextmenu for chat
- Add notification units without ammo
- Fix general view isRetreat
- Fix negative ammo
- Fix edit hp/ammo update
- New message sound

[2026-03-27]
- Massive optimize server
- Fix paint
- Add connections list
- Move Chart & Logs buttons to Umpire tool

[2026-03-22]
- Fix inaccuracy

[2026-03-19]
- Add hotkeys tag
- Add error message on error load map or height map
- Add error message on error load resourcePack
- Improve & optimize demo player
- Fix isRetreat in demo
- UnitSpawn set first by default instead of general
- Disable autoStatsUpdate by default
- Fix isRetreat
- Add rotate unit

[2026-03-18]
- Fix max height for route move order
- Change opacity for move overlay plan order
- Rename "Help" to "Modifiers"
- Disable clear localStorage auth token after error
- Add Google SignIn
- Add profile view
- Add rooms list for profile
- Add profile change nickname
- Add updates list
- Add profile avatar
- Add socket auth token
- Umpire paint is sharing with players
- Paint send before close

[2026-03-16]
- Change move order append by default
- Move order append by default

[2026-03-11]
- Fix time modifiers end in default_resourcepack

[2026-03-07]
- Fix preload unit textures from ResourcePack

[2026-03-03]
 - Move Inaccuracy radius consts to ResourcePack
 - Move morale check rules (retreat/flee) to ResourncePack