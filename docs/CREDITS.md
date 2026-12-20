# Visual & Audio Credits

All in-game graphics and sound effects added in the retro-arcade art & audio upgrade are procedurally generated in code (original to this repository, no third-party license restrictions or external CDN dependencies):

## Visual Assets (Procedural Phaser Graphics & Canvas Textures)
- **Nebula & Parallax Starfield** (`game.js`): Procedural deep-navy (`#0a0e27`) to purple (`#1a0a3a`) gradient with soft cyan/magenta nebula clouds and 3-layer starfield.
- **Player Ship** (`game.js`): Procedural angular cyan (`#00e5ff`) fighter with normal, shielded, and damaged states plus directional orange (`#ff6b35`) thruster glow.
- **Asteroids** (`game.js`): 4 procedural 2x-resolution faceted rocky polygon variants (`#4a3c31` / `#8a7560`) with optional glowing cyan and orange ore veins.
- **Lasers & Particles** (`game.js`): Procedural white-cyan laser bolts with warm orange-pink trails and palette spark/explosion particles.

## Audio Assets (Procedural Web Audio API — `audio.js`)
- **Laser / Shoot** (`AstAudio.laser`): 85 ms frequency-swept retro sci-fi blaster with pitch/volume jitter and rapid-fire overlap cap.
- **Asteroid Hit & Explosion** (`AstAudio.explosion`): 290 ms low-end sub thump + bandpass noise burst + hit ping.
- **Ship Damage** (`AstAudio.shipDamage`): 330 ms low-pass sawtooth drop + shield-impact crunch.
- **Shield / Ready Chime** (`AstAudio.chime`): 220 ms rising three-tone energy chime.
- **Ambient Space Loop** (`AstAudio.startMusic`): Optional (off by default) low-volume filtered space fifth pad with slow LFO sweep.

*Note on external SFX packs:* Kenney.nl's CC0 **Sci-Fi Sounds** and **Digital Audio** packs (`https://kenney.nl/assets/sci-fi-sounds`) do not expose direct static zip URLs for automated fetching; Web Audio synthesis provides zero-byte, zero-latency, offline-capable audio with no CSP changes required. Individual `.ogg`/`.mp3` clips from Kenney (CC0) can be dropped into `/assets/audio/` later if desired.
