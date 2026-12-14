(() => {
  'use strict';

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const $ = id => document.getElementById(id);
  let W, H;
  const world = { w: 2400, h: 1800 };
  function resize() {
    H = 600;
    W = Math.round(H * window.innerWidth / window.innerHeight);
    canvas.width = W;
    canvas.height = H;
    ctx.imageSmoothingEnabled = false;
  }
  window.addEventListener('resize', resize);
  resize();
  const keys = new Set();
  const mouse = { x: W / 2, y: H / 2, active: false, firing: false, queued: false };
  const rand = (a, b) => Math.random() * (b - a) + a;
  const enemyFlinchDuration = .18;
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  function segmentHitTime(point, x1, y1, x2, y2, radius) {
    const dx = x2 - x1, dy = y2 - y1, ox = x1 - point.x, oy = y1 - point.y;
    const a = dx * dx + dy * dy, c = ox * ox + oy * oy - radius * radius;
    if (c <= 0) return 0;
    if (!a) return Infinity;
    const b = ox * dx + oy * dy, discriminant = b * b - a * c;
    if (discriminant < 0) return Infinity;
    const t = (-b - Math.sqrt(discriminant)) / a;
    return t >= 0 && t <= 1 ? t : Infinity;
  }
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];
  let state, lastTime = 0;
  const gameAudio = { enabled: true, context: null, master: null, noise: null, clips: null, swarmVolume: 0, swarmBlocked: false, musicRestart: false, pending: new WeakSet(), failedFiles: new Set(), issues: new Set(), lastKill: -1, lastHit: -1 };

  function updateAudioStatus() {
    const status = $('audioStatus');
    status.textContent = gameAudio.enabled ? (gameAudio.issues.size ? 'AUDIO FAULT' : 'AUDIO ONLINE') : 'AUDIO MUTED';
    status.dataset.state = gameAudio.enabled ? (gameAudio.issues.size ? 'fault' : 'online') : 'muted';
    status.title = gameAudio.issues.size ? 'Some audio failed. Check the browser console for details.' : 'Press M to toggle audio.';
  }

  function reportAudioIssue(message, error) {
    if (!gameAudio.issues.has(message)) console.error(message, error);
    gameAudio.issues.add(message);
    updateAudioStatus();
  }

  function makeClips(file, count) {
    return Array.from({ length: count }, () => {
      const clip = new Audio(`assets/audio/${file}`);
      clip.preload = 'none';
      clip.addEventListener('error', () => {
        gameAudio.failedFiles.add(file);
        reportAudioIssue(`Could not load audio: ${file}`, clip.error);
      });
      return clip;
    });
  }

  function initializeAudio() {
    if (!gameAudio.enabled) return;
    if (!gameAudio.clips) {
      gameAudio.clips = {
        heartbeat: makeClips('heartbeat.ogg', 1),
        hiss: ['bug_01.ogg', 'bug_02.ogg', 'bug_03.ogg', 'bug_04.ogg', 'hiss_01.ogg', 'hiss_02.ogg', 'hiss_04.ogg'].flatMap(file => makeClips(file, 1)),
        footsteps: ['step_01.ogg', 'step_02.ogg', 'step_03.ogg', 'step_04.ogg', 'step_05.ogg', 'step_06.ogg'].flatMap(file => makeClips(file, 1)),
        creature: ['creature_03.ogg', 'creature_05.ogg', 'creature_10.ogg', 'creature_12.ogg', 'creature_14.ogg'].flatMap(file => makeClips(file, 1)),
        impact: ['impact_01.ogg', 'impact_02.ogg'].flatMap(file => makeClips(file, 2)),
        scream: ['death_insect.ogg', 'scream_01.ogg', 'scream_02.ogg'].flatMap(file => makeClips(file, 2)),
        pistol: makeClips('pistol.ogg', 10),
        shotgun: makeClips('shotty.ogg', 3),
        boss: makeClips('roar_01.ogg', 1),
        swarm: makeClips('swarm_violin.ogg', 1),
        violinUnease: ['violin_unease_01.ogg', 'violin_unease_02.ogg'].flatMap(file => makeClips(file, 1)),
        violinAttack: makeClips('violin_attack.ogg', 1),
        violinBoss: makeClips('violin_boss.ogg', 1),
        ambience: makeClips('facility_ambience.ogg', 1),
        music: makeClips('hunter-class_lifeform.mp3', 1),
        dash: makeClips('dash.wav', 2),
        blink: makeClips('blink.wav', 2),
        playerDeath: makeClips('player_death_new.wav', 1)
      };
    }
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) {
      reportAudioIssue('Synthesized effects require Web Audio.', new Error('Web Audio is not supported by this browser.'));
      return;
    }
    if (!gameAudio.context) {
      try {
        const context = new AudioEngine();
        const master = context.createGain();
        const compressor = context.createDynamicsCompressor();
        master.gain.value = .35;
        master.connect(compressor);
        compressor.connect(context.destination);
        const noise = context.createBuffer(1, Math.floor(context.sampleRate * .7), context.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
        gameAudio.context = context;
        gameAudio.master = master;
        gameAudio.noise = noise;
      } catch (error) {
        if (error instanceof DOMException) { reportAudioIssue('Could not initialize synthesized effects.', error); return; }
        throw error;
      }
    }
    if (gameAudio.context.state !== 'running') {
      gameAudio.context.resume().catch(error => reportAudioIssue('Could not resume synthesized effects.', error));
    }
  }

  function playMedia(clip, onFailure = null) {
    gameAudio.pending.add(clip);
    clip.play().catch(error => {
      if (error.name === 'AbortError') {
        console.warn('Audio playback was interrupted:', clip.src, error);
      } else {
        if (onFailure) onFailure();
        reportAudioIssue(`Could not play audio: ${clip.src}`, error);
      }
    }).finally(() => {
      gameAudio.pending.delete(clip);
      if (gameAudio.clips && clip === gameAudio.clips.music[0] && gameAudio.musicRestart) {
        gameAudio.musicRestart = false;
        startMusic();
      }
    });
  }

  function playClip(kind, volume, rate = 1) {
    const available = gameAudio.clips[kind].filter(clip => (clip.paused || clip.ended) && !gameAudio.pending.has(clip) && !gameAudio.failedFiles.has(clip.src.split('/').pop()));
    if (!available.length) return false;
    const clip = pick(available);
    clip.volume = clamp(volume, 0, 1);
    clip.playbackRate = rate;
    if (clip.currentTime) clip.currentTime = 0;
    playMedia(clip);
    return true;
  }

  function playViolinCue(kind, volume) {
    if (!gameAudio.enabled || !gameAudio.clips || state.mode !== 'playing' || state.violinCooldown > 0) return false;
    if (!playClip(kind, volume, rand(.96, 1.04))) return false;
    state.violinCooldown = rand(5, 8);
    return true;
  }

  function startAmbience() {
    if (!gameAudio.enabled || !gameAudio.clips) return;
    const clip = gameAudio.clips.ambience[0];
    if (!clip.paused || gameAudio.pending.has(clip) || gameAudio.failedFiles.has('facility_ambience.ogg')) return;
    clip.loop = true;
    clip.volume = .18;
    playMedia(clip);
  }

  function startMusic() {
    if (!gameAudio.enabled || !gameAudio.clips || document.hidden || !['playing', 'upgrade'].includes(state.mode)) return;
    const clip = gameAudio.clips.music[0];
    if (gameAudio.pending.has(clip)) { gameAudio.musicRestart = true; return; }
    if (!clip.paused || gameAudio.failedFiles.has('hunter-class_lifeform.mp3')) return;
    clip.loop = true;
    clip.volume = .12;
    playMedia(clip);
  }

  function pauseMusic() {
    gameAudio.musicRestart = false;
    if (gameAudio.clips) gameAudio.clips.music[0].pause();
  }

  function updateSwarmSound(dt) {
    if (!gameAudio.clips) return;
    const clip = gameAudio.clips.swarm[0];
    let level = 0;
    if (gameAudio.enabled && state.mode === 'playing' && !document.hidden) {
      const nearest = state.enemies.reduce((distance, enemy) =>
        enemy.type === 'swarmling' && enemy.hp > 0 ? Math.min(distance, dist(enemy, state.player)) : distance, Infinity);
      const proximity = clamp((600 - nearest) / 470, 0, 1);
      level = .16 * proximity * proximity;
    }
    gameAudio.swarmVolume += (level - gameAudio.swarmVolume) * (1 - Math.exp(-dt * 7));
    clip.volume = gameAudio.swarmVolume;
    if (level > 0 && clip.paused && !gameAudio.pending.has(clip) && !gameAudio.swarmBlocked && !gameAudio.failedFiles.has('swarm_violin.ogg')) {
      clip.loop = true;
      playMedia(clip, () => { gameAudio.swarmBlocked = true; });
    } else if (level === 0 && gameAudio.swarmVolume < .0001 && !gameAudio.pending.has(clip) && !clip.paused) {
      clip.pause();
    }
  }

  function tone(start, frequency, endFrequency, duration, volume, type = 'sine') {
    const context = gameAudio.context;
    const oscillator = context.createOscillator(), gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(endFrequency, start + duration);
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .008);
    gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
    oscillator.connect(gain); gain.connect(gameAudio.master);
    oscillator.start(start); oscillator.stop(start + duration + .01);
  }

  function noiseSound(start, frequency, endFrequency, duration, volume, filterType = 'bandpass') {
    const context = gameAudio.context;
    const source = context.createBufferSource(), filter = context.createBiquadFilter(), gain = context.createGain();
    source.buffer = gameAudio.noise;
    filter.type = filterType;
    filter.frequency.setValueAtTime(frequency, start);
    filter.frequency.exponentialRampToValueAtTime(endFrequency, start + duration);
    filter.Q.value = .7;
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .008);
    gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
    source.connect(filter); filter.connect(gain); gain.connect(gameAudio.master);
    source.start(start); source.stop(start + duration);
  }

  function playSound(kind, strength = 1, pitch = 1) {
    const context = gameAudio.context;
    if (!gameAudio.enabled || !gameAudio.clips) return;
    const synthesized = context && context.state === 'running';
    const t = performance.now() / 1000;
    if (kind === 'heartbeat') {
      playClip('heartbeat', .18 * strength);
    } else if (kind === 'hiss') {
      playClip('hiss', .25 * strength, rand(.95, 1.2));
    } else if (kind === 'footstep') {
      playClip('footsteps', .14 * strength, rand(.96, 1.08));
    } else if (kind === 'shot') {
      const shotgun = selectedWeapon === 'shotgun';
      playClip(shotgun ? 'shotgun' : 'pistol', shotgun ? .09 : selectedWeapon === 'smg' ? .025 : .055, shotgun ? 1 : selectedWeapon === 'smg' ? 1.14 : 1);
      if (synthesized) noiseSound(context.currentTime, 3300, 1700, .045, shotgun ? .025 : .01);
    } else if (kind === 'hit') {
      if (t - gameAudio.lastHit < .09) return;
      gameAudio.lastHit = t;
      playClip('impact', .23, rand(.94, 1.08));
      if (Math.random() < .35) playClip('creature', .08, rand(1.05, 1.25));
    } else if (kind === 'kill') {
      playClip('scream', .24 * strength, pitch * rand(.92, 1.08));
      if (t - gameAudio.lastKill < .08) return;
      gameAudio.lastKill = t;
      if (synthesized) {
        noiseSound(context.currentTime, 700, 240, .15, .12, 'lowpass');
        tone(context.currentTime, 115, 55, .14, .09, 'triangle');
      }
    } else if (kind === 'hurt' && synthesized) {
      tone(context.currentTime, 105, 45, .2, .22, 'triangle');
    } else if (kind === 'heal' && synthesized) {
      tone(context.currentTime, 420, 620, .16, .09, 'triangle');
      tone(context.currentTime + .1, 620, 850, .2, .07, 'triangle');
    } else if (kind === 'dash') {
      playClip('dash', .24);
    } else if (kind === 'blink') {
      playClip('blink', .22);
    } else if (kind === 'playerDeath') {
      playClip('playerDeath', 0);
    } else if (kind === 'shift' && synthesized) {
      noiseSound(context.currentTime, 800, 2800, .18, .07);
      tone(context.currentTime, 280, 640, .18, .05, 'triangle');
    } else if (kind === 'boss') {
      playClip('boss', .3, .8);
    }
  }
  const weapons = {
    pistol: { name: 'SERVICE PISTOL', damage: 25, fireRate: 6.3, bulletSpeed: 800, shots: 1, spread: .17, inaccuracy: .025 },
    shotgun: { name: 'BREACH SHOTGUN', damage: 14, fireRate: 2, bulletSpeed: 680, shots: 5, spread: .16, inaccuracy: .035 },
    smg: { name: 'CONTAINMENT SMG', damage: 14, fireRate: 11.5, bulletSpeed: 750, shots: 1, spread: .17, inaccuracy: .09 }
  };
  let selectedWeapon = 'pistol';
  let selectedWorld = 0;
  let selectedAgent = 0;
  const worlds = [
    { site: 'SITE 09', name: 'LOWER CONTAINMENT', description: 'THE ORIGINAL BREACH', unlockKills: 0, hue: 0, health: 1, speed: 1 },
    { site: 'SITE 17', name: 'THE DROWNED WING', description: 'REEF STALKERS / WIDE VOLLEYS / +15% HP, +5% SPEED', unlockKills: 75, hue: 155, health: 1.15, speed: 1.05 },
    { site: 'SITE 33', name: 'THE NULL DEPTHS', description: 'VOID HUNTERS / CHARGING BRUTES / +30% HP, +12% SPEED', unlockKills: 250, hue: 275, health: 1.3, speed: 1.12 }
  ];
  const agents = [
    { name: 'WARDEN', ability: 'REPULSOR', description: 'E / DAMAGE AND REPEL NEARBY ENEMIES; CLEAR PROJECTILES', unlockKills: 0, armor: 40, speed: 1, cooldown: 14 },
    { name: 'BASTION', ability: 'FORTIFY', description: 'E / RESTORE 50 ARMOR AND GAIN BRIEF INVULNERABILITY', unlockKills: 100, armor: 80, speed: .9, cooldown: 18 },
    { name: 'SPECTER', ability: 'OVERDRIVE', description: 'E / MOVE AND FIRE FASTER FOR 5 SECONDS', unlockKills: 225, armor: 25, speed: 1.1, cooldown: 16 }
  ];
  const permanentUpgrades = [
    { id: 'damage', name: 'BALLISTIC TRAINING', description: '+8% weapon damage per rank' },
    { id: 'health', name: 'REINFORCED VITALS', description: '+10 maximum integrity per rank' },
    { id: 'speed', name: 'FIELD CONDITIONING', description: '+5% movement speed per rank' },
    { id: 'fire', name: 'TRIGGER DISCIPLINE', description: '+6% fire rate per rank' }
  ];
  const armorPieces = [
    { id: 'head', name: 'CONTAINMENT HELMET', slot: 'HEAD', base: 8, portrait: 'portraitHead' },
    { id: 'chest', name: 'AEGIS VEST', slot: 'CHEST', base: 16, portrait: 'portraitChest' },
    { id: 'arms', name: 'WARDEN BRACERS', slot: 'ARMS', base: 8, portrait: 'portraitArms' },
    { id: 'legs', name: 'BREACH GREAVES', slot: 'LEGS', base: 8, portrait: 'portraitLegs' }
  ];
  const newArmor = () => Object.fromEntries(armorPieces.map(piece => [piece.id, { owned: false, equipped: false, rank: 0 }]));
  const progressKey = 'sector13.progress.v1';
  const newProgress = () => ({ version: 1, credits: 0, totalKills: 0, totalSeconds: 0, ranks: Object.fromEntries(permanentUpgrades.map(u => [u.id, 0])), armor: newArmor() });
  let progress = newProgress();
  let progressAvailable = true;

  function progressWarning(message, error) {
    console.error(message, error);
    progressAvailable = false;
    for (const id of ['progressWarning', 'dossierWarning', 'armorWarning']) {
      $(id).textContent = message;
      $(id).classList.remove('hidden');
    }
  }

  function loadProgress() {
    try {
      const saved = localStorage.getItem(progressKey);
      if (saved === null) return;
      const data = JSON.parse(saved);
      const validCount = value => Number.isSafeInteger(value) && value >= 0;
      if (!data || data.version !== 1 || !validCount(data.credits) || !validCount(data.totalKills) ||
          !validCount(data.totalSeconds) || !data.ranks || !permanentUpgrades.every(u => validCount(data.ranks[u.id]) && data.ranks[u.id] <= 5)) {
        throw new Error('Invalid progression data.');
      }
      if (data.armor === undefined) data.armor = newArmor();
      if (!data.armor || !armorPieces.every(piece => {
        const item = data.armor[piece.id];
        return item && typeof item.owned === 'boolean' && typeof item.equipped === 'boolean' &&
          validCount(item.rank) && item.rank <= 5 && (item.owned || (!item.equipped && item.rank === 0));
      })) throw new Error('Invalid armor data.');
      progress = data;
    } catch (error) {
      progressWarning('PROGRESS UNAVAILABLE: browser storage could not be read. Existing data was not overwritten.', error);
    }
  }

  function saveProgress(next) {
    if (!progressAvailable) return false;
    try {
      localStorage.setItem(progressKey, JSON.stringify(next));
      progress = next;
      return true;
    } catch (error) {
      progressWarning('PROGRESS NOT SAVED: browser storage is unavailable.', error);
      return false;
    }
  }

  function renderDossier() {
    $('selectedWorldLabel').textContent = `DEPLOYMENT / ${worlds[selectedWorld].name}`;
    $('selectedAgentLabel').textContent = `AGENT / ${agents[selectedAgent].name} // ${agents[selectedAgent].ability} [E]`;
    $('creditBalance').textContent = progress.credits;
    $('careerKills').textContent = `${progress.totalKills} CAREER KILLS`;
    const worldChoices = $('worldChoices');
    worldChoices.innerHTML = '';
    worlds.forEach((world, index) => {
      const unlocked = progress.totalKills >= world.unlockKills;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `world-choice${index === selectedWorld ? ' selected' : ''}`;
      button.disabled = !unlocked;
      button.setAttribute('aria-pressed', String(index === selectedWorld));
      button.innerHTML = `<span class="world-code">${world.site}</span><strong>${world.name}</strong><small>${unlocked ? world.description : `LOCKED / ${world.unlockKills} CAREER KILLS`}</small>`;
      button.addEventListener('click', () => { selectedWorld = index; renderDossier(); worldChoices.children[index].focus(); });
      worldChoices.appendChild(button);
    });
    const agentChoices = $('agentChoices');
    agentChoices.innerHTML = '';
    agents.forEach((agent, index) => {
      const unlocked = progress.totalKills >= agent.unlockKills;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `world-choice${index === selectedAgent ? ' selected' : ''}`;
      button.disabled = !unlocked;
      button.setAttribute('aria-pressed', String(index === selectedAgent));
      button.innerHTML = `<span class="world-code">${agent.armor} ARMOR / ${Math.round(agent.speed * 100)}% SPEED / ${agent.cooldown}S CD</span><strong>${agent.name} / ${agent.ability}</strong><small>${agent.description}${unlocked ? '' : ` / LOCKED: ${agent.unlockKills} CAREER KILLS`}</small>`;
      button.addEventListener('click', () => { selectedAgent = index; renderDossier(); agentChoices.children[index].focus(); });
      agentChoices.appendChild(button);
    });
    const choices = $('permanentChoices');
    choices.innerHTML = '';
    permanentUpgrades.forEach(upgrade => {
      const rank = progress.ranks[upgrade.id], cost = 6 + rank * 4;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'permanent-choice';
      button.dataset.upgrade = upgrade.id;
      button.disabled = !progressAvailable || rank >= 5 || progress.credits < cost;
      button.innerHTML = `<span><strong>${upgrade.name}</strong><small>${upgrade.description}</small></span><span class="permanent-rank">RANK ${rank}/5<br><b>${rank >= 5 ? 'MAXED' : `${cost} CREDITS`}</b></span>`;
      button.addEventListener('click', () => {
        const next = { ...progress, credits: progress.credits - cost, ranks: { ...progress.ranks, [upgrade.id]: rank + 1 } };
        saveProgress(next);
        renderDossier();
        const replacement = choices.querySelector(`[data-upgrade="${upgrade.id}"]`);
        (replacement.disabled ? $('dossierBack') : replacement).focus();
      });
      choices.appendChild(button);
    });
  }

  function armorValue(piece, item) {
    return piece.base + item.rank * 4;
  }

  function renderArmory() {
    $('armorCredits').textContent = progress.credits;
    $('armorAgent').textContent = agents[selectedAgent].name;
    $('armorPortraitArt').dataset.agent = selectedAgent;
    const slots = $('armorSlots');
    slots.innerHTML = '';
    armorPieces.forEach(piece => {
      const item = progress.armor[piece.id];
      $(piece.portrait).classList.toggle('equipped', item.equipped);
      const card = document.createElement('section');
      card.className = `armor-slot${item.equipped ? ' equipped' : ''}`;
      const cost = 10 + item.rank * 6;
      card.innerHTML = `<div class="armor-slot-heading"><span>${piece.slot} / ${item.owned ? `RANK ${item.rank}/5` : 'UNRECOVERED'}</span><b>${item.owned ? `+${armorValue(piece, item)} ARMOR` : 'LOCKED'}</b></div><strong>${piece.name}</strong><small>${item.owned ? 'APPLIES TO MAXIMUM AND STARTING ARMOR' : 'RECOVER A GOLD ARMOR CACHE IN THE FIELD'}</small><div class="armor-actions"></div>`;
      const actions = card.querySelector('.armor-actions');
      if (item.owned) {
        const equip = document.createElement('button');
        equip.type = 'button';
        equip.textContent = item.equipped ? 'UNEQUIP' : 'EQUIP';
        equip.setAttribute('aria-label', `${item.equipped ? 'Unequip' : 'Equip'} ${piece.name}`);
        equip.disabled = !progressAvailable;
        equip.addEventListener('click', () => {
          saveProgress({ ...progress, armor: { ...progress.armor, [piece.id]: { ...item, equipped: !item.equipped } } });
          renderArmory();
          slots.querySelector(`[data-equip="${piece.id}"]`).focus();
        });
        equip.dataset.equip = piece.id;
        const upgrade = document.createElement('button');
        upgrade.type = 'button';
        upgrade.dataset.armorUpgrade = piece.id;
        upgrade.textContent = item.rank >= 5 ? 'MAX RANK' : `UPGRADE +4 / ${cost} CREDITS`;
        upgrade.setAttribute('aria-label', `${piece.name}: ${upgrade.textContent}`);
        upgrade.disabled = !progressAvailable || item.rank >= 5 || progress.credits < cost;
        upgrade.addEventListener('click', () => {
          saveProgress({ ...progress, credits: progress.credits - cost, armor: { ...progress.armor, [piece.id]: { ...item, rank: item.rank + 1 } } });
          renderArmory();
          const replacement = slots.querySelector(`[data-armor-upgrade="${piece.id}"]`);
          (replacement.disabled ? slots.querySelector(`[data-equip="${piece.id}"]`) : replacement).focus();
        });
        actions.append(equip, upgrade);
      }
      slots.appendChild(card);
    });
  }

  const upgrades = [
    { id: 'damage', icon: '✹', name: 'HOLLOW POINTS', desc: '+35% weapon damage. Make every round count.', apply: p => { p.damage *= 1.35; } },
    { id: 'fire', icon: '⌁', name: 'HAIR TRIGGER', desc: '+25% fire rate. More lead, less problems.', apply: p => { p.fireRate *= 1.25; } },
    { id: 'multishot', icon: '⫷', name: 'SPLIT CHAMBER', desc: '+1 projectile per shot. Spread the love.', apply: p => { p.shots++; } },
    { id: 'speed', icon: '➜', name: 'ADRENAL RESPONSE', desc: '+15% movement speed. Keep moving.', apply: p => { p.speed *= 1.15; } },
    { id: 'health', icon: '✚', name: 'TRAUMA KIT', desc: '+25 maximum integrity and restore 35 health.', apply: p => { p.maxHp += 25; p.hp = Math.min(p.maxHp, p.hp + 35); } },
    { id: 'armor', icon: '◈', name: 'REACTIVE PLATING', desc: '+25 maximum armor and restore 35 armor.', apply: p => { p.maxArmor += 25; p.armor = Math.min(p.maxArmor, p.armor + 35); } },
    { id: 'magnet', icon: '◎', name: 'SAMPLE MAGNET', desc: '+55% sample pickup range.', apply: p => { p.magnet *= 1.55; } },
    { id: 'pierce', icon: '➤', name: 'ARMOR PIERCING', desc: 'Rounds pass through one additional entity.', apply: p => { p.pierce++; } },
    { id: 'kunai', icon: '✦', name: 'ORBITAL KUNAI', desc: 'Blades circle you and cut enemies. More blades on repeat.', apply: p => { p.kunai += p.kunai ? 1 : 2; } },
    { id: 'shield', icon: '◈', name: 'AEGIS ARRAY', desc: 'Orbiting shields block shots for 2.5s every 7s. More on repeat.', apply: p => { p.shields += p.shields ? 1 : 2; p.shieldStart = state.time; } },
    { id: 'dash', icon: 'ϟ', name: 'QUICK RECOVERY', desc: 'Dash recharges 25% faster.', apply: p => { p.dashMax *= .75; } },
    { id: 'blink', icon: '✧', name: 'PHASE CAPACITOR', desc: 'Blink recharges 25% faster.', apply: p => { p.blinkMax *= .75; } },
    { id: 'stamina', icon: '»', name: 'SECOND WIND', desc: '+30% sprint stamina recovery.', apply: p => { p.staminaRecovery *= 1.3; } },
    { id: 'regen', icon: '✣', name: 'CELLULAR REPAIR', desc: 'Slowly regenerate integrity over time.', apply: p => { p.regen += .45; } },
    { id: 'velocity', icon: '»', name: 'HOT LOAD', desc: '+25% projectile speed and +10% damage.', apply: p => { p.bulletSpeed *= 1.25; p.damage *= 1.1; } }
  ];

  const bossUpgrades = [
    { id: 'boss_cascade', icon: '⫷', name: 'FRACTURE CASCADE', desc: '+3 projectiles and +60% fire rate.', cost: 'ENEMIES: +40% HEALTH', enemyStat: 'health', factor: 1.4, apply: p => { p.shots += 3; p.fireRate *= 1.6; } },
    { id: 'boss_null', icon: '✹', name: 'NULL CANNON', desc: 'Double weapon damage and +2 piercing.', cost: 'ENEMIES: +60% HEALTH', enemyStat: 'health', factor: 1.6, apply: p => { p.damage *= 2; p.pierce += 2; } },
    { id: 'boss_phase', icon: '✧', name: 'PHASE PREDATOR', desc: '+45% movement speed. Dash and blink recharge 40% faster.', cost: 'ENEMIES: +35% SPEED', enemyStat: 'speed', factor: 1.35, apply: p => { p.speed *= 1.45; p.dashMax *= .6; p.blinkMax *= .6; } },
    { id: 'boss_orbit', icon: '◈', name: 'DEATH ORBIT', desc: '+3 orbiting kunai and +3 periodic shields.', cost: 'ENEMIES: +35% DAMAGE', enemyStat: 'damage', factor: 1.35, apply: p => { p.kunai += 3; p.shields += 3; p.shieldStart = state.time; } },
    { id: 'boss_life', icon: '✚', name: 'UNDYING FLESH', desc: '+75 maximum integrity, restore 75 and gain 1.5 health per second.', cost: 'ENEMIES: +40% DAMAGE', enemyStat: 'damage', factor: 1.4, apply: p => { p.maxHp += 75; p.hp = Math.min(p.maxHp, p.hp + 75); p.regen += 1.5; } }
  ];

  function reset() {
    if (gameAudio.clips) gameAudio.clips.playerDeath[0].pause();
    state = {
      mode: 'start', time: 0, kills: 0, level: 1, xp: 0, nextXp: 8, worldIndex: selectedWorld, agentIndex: selectedAgent, runRecorded: false,
      player: { x: world.w / 2, y: world.h / 2, vx: 0, vy: 0, hp: 100, maxHp: 100, armor: agents[selectedAgent].armor, maxArmor: agents[selectedAgent].armor, abilityCooldown: 0, abilityTime: 0, abilityPulse: 0, speed: 320 * agents[selectedAgent].speed, ...weapons[selectedWeapon], pierce: 0, kunai: 0, shields: 0, shieldStart: 0, magnet: 150, regen: 0, dashMax: 1.8, dashCooldown: 0, dashTime: 0, blinkMax: 4.2, blinkCooldown: 0, stamina: 100, staminaRecovery: 25, staminaDelay: 0, sprintExhausted: false, invuln: 0, shootCooldown: 0, angle: -Math.PI / 2, stride: 0, moving: false },
      enemies: [], bullets: [], hostile: [], particles: [], drops: [], stains: [], remains: [], texts: [], mods: {},
      medkits: [[940, 900], [1460, 900], [1200, 580], [1200, 1220], [400, 300], [950, 300], [1740, 300], [2100, 750], [2050, 1460], [1500, 1530], [750, 1500], [350, 1050]].map(([x, y]) => ({ x, y, respawn: 0 })),
      cameraLagX: 0, cameraLagY: 0, blinkFlash: 0,
      dustTimer: 0, heartbeatTimer: 1, hissTimer: 1, violinTimer: 6, violinCooldown: 0, stepDistance: 0, streak: 0, streakTimer: 0, rewardTimer: 0,
      spawn: .25, nextBoss: 45, bossCount: 0, bossAlertTime: 0, pendingBossUpgrades: 0,
      enemyHealthMultiplier: 1, enemySpeedMultiplier: 1, enemyDamageMultiplier: 1, shake: 0, flash: 0, threat: 0
    };
    const p = state.player, ranks = progress.ranks;
    p.damage *= 1 + ranks.damage * .08;
    p.maxHp += ranks.health * 10;
    p.hp = p.maxHp;
    p.speed *= 1 + ranks.speed * .05;
    p.fireRate *= 1 + ranks.fire * .06;
    for (const piece of armorPieces) {
      const item = progress.armor[piece.id];
      if (item.equipped) p.maxArmor += armorValue(piece, item);
    }
    p.armor = p.maxArmor;
    keys.clear();
    mouse.active = false;
    mouse.firing = false;
    mouse.queued = false;
    updateHud();
  }

  function showScreen(name) {
    mouse.firing = false;
    mouse.queued = false;
    $('overlay').classList.remove('hidden');
    ['startScreen', 'dossierScreen', 'armoryScreen', 'upgradeScreen', 'deathScreen'].forEach(id => $(id).classList.toggle('hidden', id !== name));
  }

  function updateHealth(p) {
    const critical = p.hp / p.maxHp <= .3;
    $('healthText').textContent = Math.ceil(p.hp);
    $('healthBar').style.width = `${100 * p.hp / p.maxHp}%`;
    $('maxHealth').textContent = Math.ceil(p.maxHp);
    $('healthCondition').textContent = critical ? 'CRITICAL' : 'STABLE';
    $('healthCondition').dataset.condition = critical ? 'critical' : 'stable';
    $('armorText').textContent = Math.ceil(p.armor);
    $('maxArmor').textContent = Math.ceil(p.maxArmor);
    $('armorBar').style.width = `${100 * p.armor / p.maxArmor}%`;
    $('abilityName').textContent = `${agents[state.agentIndex].ability} [E]`;
    $('abilityStatus').textContent = p.abilityCooldown > 0 ? `${p.abilityCooldown.toFixed(1)}S` : 'READY';
  }

  function updateHud() {
    const p = state.player;
    $('siteName').textContent = worlds[state.worldIndex].site;
    $('siteDetail').textContent = `/ ${worlds[state.worldIndex].name}`;
    updateHealth(p);
    $('timer').textContent = `${String(Math.floor(state.time / 60)).padStart(2, '0')}:${String(Math.floor(state.time % 60)).padStart(2, '0')}`;
    $('kills').textContent = String(state.kills).padStart(3, '0');
    $('level').textContent = String(state.level).padStart(2, '0');
    $('xpText').textContent = `${state.xp} / ${state.nextXp} XP`;
    $('xpBar').style.width = `${100 * state.xp / state.nextXp}%`;
    $('weaponName').textContent = p.name;
    $('dashStatus').textContent = p.dashCooldown > 0 ? `DASH ${p.dashCooldown.toFixed(1)}S` : 'DASH READY';
    $('blinkStatus').textContent = p.blinkCooldown > 0 ? `BLINK ${p.blinkCooldown.toFixed(1)}S [Q]` : 'BLINK READY [Q]';
    $('staminaBar').style.width = `${p.stamina}%`;
    $('streak').classList.add('hidden');
    $('bossPanel').classList.add('hidden');
    $('bossAlert').classList.add('hidden');
    const mods = Object.entries(state.mods);
    $('modifications').innerHTML = mods.map(([id, count]) => {
      const upgrade = upgrades.find(u => u.id === id) || bossUpgrades.find(u => u.id === id);
      return `<div class="mod-item">${upgrade.name}<span>LV.${count}</span></div>`;
    }).join('');
  }

  function particles(x, y, color, count, speed = 120, size = 4) {
    for (let i = 0; i < count; i++) {
      const angle = rand(0, Math.PI * 2), velocity = rand(speed * .2, speed);
      state.particles.push({ x, y, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity, life: rand(.2, .65), max: .65, color, size: rand(2, size) });
    }
    if (state.particles.length > 1200) state.particles.splice(0, state.particles.length - 1200);
  }

  function burst(x, y, kind, count, direction = null) {
    const colors = {
      blood: ['#681d1b', '#8e2923', '#b13b2c', '#d05940', '#e37a58'],
      gore: ['#792b26', '#a34c3c', '#c97d60', '#d0aa8c', '#e4c9a7'],
      dust: ['#756e5b', '#9d9279', '#b1a68d'],
      spark: ['#e5a159', '#f4c77c', '#fff1be']
    };
    for (let i = 0; i < count; i++) {
      const angle = direction === null ? rand(0, Math.PI * 2) : direction + rand(-1.05, 1.05);
      const speed = kind === 'blood' ? rand(60, 300) : kind === 'gore' ? rand(45, 205) : kind === 'dust' ? rand(15, 80) : rand(70, 260);
      const life = kind === 'gore' ? rand(.5, 1.05) : kind === 'dust' ? rand(.45, 1.1) : rand(.25, .75);
      state.particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life, max: life, color: pick(colors[kind]), kind,
        size: kind === 'gore' ? rand(4, 8) : kind === 'dust' ? rand(2, 6) : rand(2, 4),
        height: kind === 'gore' ? rand(4, 12) : 0,
        lift: kind === 'gore' ? rand(45, 110) : 0
      });
    }
    if (state.particles.length > 1200) state.particles.splice(0, state.particles.length - 1200);
  }

  function bloodstain(x, y, radius) {
    state.stains.push({
      x, y, radius, color: pick(['#4d211d', '#59241f', '#632823']),
      flecks: Array.from({ length: 7 }, () => ({ x: rand(-radius * 1.7, radius * 1.7), y: rand(-radius * 1.4, radius * 1.4), size: rand(2, 6) }))
    });
    if (state.stains.length > 140) state.stains.shift();
  }

  const bossForms = [
    { name: 'THE VEILED', hp: 1, speed: 1, radius: 56, tendrils: 7 },
    { name: 'THE HOLLOW', hp: .9, speed: 1.12, radius: 53, tendrils: 9 },
    { name: 'THE PALE CHOIR', hp: 1.15, speed: .92, radius: 60, tendrils: 6 },
    { name: 'THE PALE SOVEREIGN', hp: 1.8, speed: .9, radius: 90, tendrils: 11 }
  ];

  function spawnEnemy(forcedType = null, origin = null) {
    const p = state.player, angle = rand(0, Math.PI * 2);
    const distance = Math.max(W, H) * .55 + rand(35, 180);
    const roll = Math.random();
    const spitterCount = state.enemies.filter(e => e.type === 'spitter').length;
    const type = forcedType || (state.time > 12 && roll < .18 && spitterCount < 3 ? 'spitter' : state.time > 6 && roll < .38 ? 'brute' : 'crawler');
    const scale = 1 + state.time / 180;
    const config = {
      crawler: { hp: 32, speed: 145, radius: 14, color: '#a94b43', xp: 2 },
      brute: { hp: 100, speed: 92, radius: 21, color: '#87564d', xp: 4 },
      spitter: { hp: 55, speed: 103, radius: 16, color: '#a48767', xp: 3 },
      swarmling: { hp: 18, speed: 240, radius: 8, color: '#ae5547', xp: 1 },
      boss: { hp: 1050, speed: 98, radius: 56, color: '#aa594f', xp: 14 }
    }[type];
    let bossForm = null;
    if (type === 'boss') {
      const round = Math.max(1, state.bossCount);
      bossForm = round % 5 === 0 ? 3 : (round - 1 - Math.floor((round - 1) / 5)) % 3;
      const form = bossForms[bossForm];
      config.hp *= form.hp;
      config.speed *= form.speed;
      config.radius = form.radius;
      if (bossForm === 3) config.xp = 22;
    }
    const worldSettings = worlds[state.worldIndex];
    const healthScale = (type === 'boss' ? 1 + .4 * (state.bossCount - 1) : scale) * state.enemyHealthMultiplier * worldSettings.health;
    const x = origin ? origin.x : p.x + Math.cos(angle) * distance;
    const y = origin ? origin.y : p.y + Math.sin(angle) * distance;
    const margin = Math.max(30, config.radius);
    const enemy = { x: clamp(x, margin, world.w - margin), y: clamp(y, margin, world.h - margin), vx: 0, vy: 0, type, ...config, bossForm, attackAngle: 0, chargeTime: 0, chargeAngle: 0, hp: config.hp * healthScale, maxHp: config.hp * healthScale, speed: config.speed * Math.min(1.7, 1 + state.time / 300) * state.enemySpeedMultiplier * worldSettings.speed, hit: 0, flinch: 0, flinchAngle: 0, bladeCooldown: 0, attack: type === 'boss' ? 3.5 : rand(1, 3), volleys: 0, phase: rand(0, 10) };
    state.enemies.push(enemy);
    if (hasCrawlingLegs(enemy)) updateCrawlGait(enemy, 0);
  }

  function bossVolleyAngles(e) {
    if (e.bossForm === 1 || (e.bossForm === 3 && e.volleys % 2 === 1)) {
      return Array.from({ length: 5 }, (_, i) => e.attackAngle + (i - 2) * .19);
    }
    const count = e.bossForm === 2 ? 6 : 8;
    return Array.from({ length: count }, (_, i) => i * Math.PI * 2 / count + e.volleys * .22);
  }

  function spawnNextBoss(origin = null) {
    const s = state;
    for (const e of s.enemies) {
      if (e.type !== 'boss' && e.hp > 0) hitEnemy(e, e.hp, Math.atan2(e.y - s.player.y, e.x - s.player.x), e.x, e.y);
    }
    s.enemies = s.enemies.filter(e => e.type === 'boss' && e.hp > 0);
    s.bossCount++;
    spawnEnemy('boss', origin);
    playSound('boss');
    playViolinCue('violinBoss', .18);
    s.nextBoss = s.time + 90;
    s.bossAlertTime = 3;
    s.shake = Math.max(s.shake, 6);
  }

  function orbitPositions(count, radius, angle) {
    return Array.from({ length: count }, (_, i) => {
      const a = angle + i * Math.PI * 2 / count;
      return { x: state.player.x + Math.cos(a) * radius, y: state.player.y + Math.sin(a) * radius, angle: a };
    });
  }

  function activeShields() {
    const p = state.player;
    return p.shields && (state.time - p.shieldStart) % 7 < 2.5 ? orbitPositions(p.shields, 38, -state.time * 2.4) : [];
  }

  function rotatedOffset(x, y, angle) {
    const cos = Math.cos(angle), sin = Math.sin(angle);
    return { x: x * cos - y * sin, y: x * sin + y * cos };
  }

  function hasCrawlingLegs(e) {
    return e.type === 'crawler' || e.type === 'swarmling' || (e.type === 'spitter' && state.worldIndex === 0);
  }

  function crawlLegOffset(e, side, index) {
    const small = e.type === 'swarmling';
    const x = small ? 17 : e.type === 'spitter' ? 37 : [33, 39, 36][index];
    const y = small ? [-13, 13][index] : e.type === 'spitter' ? [-25, 25][index] : [-23, 0, 23][index];
    return rotatedOffset(side * x, y, e.heading);
  }

  function updateCrawlGait(e, dt) {
    const target = Math.atan2(state.player.y - e.y, state.player.x - e.x) + Math.PI / 2;
    if (!e.legs) {
      e.heading = target;
      e.gait = e.phase % 1;
      e.lastX = e.x;
      e.lastY = e.y;
      e.legs = [];
      const count = e.type === 'crawler' ? 3 : 2;
      for (const side of [-1, 1]) for (let index = 0; index < count; index++) {
        const offset = crawlLegOffset(e, side, index);
        const x = e.x + offset.x, y = e.y + offset.y;
        e.legs.push({ side, index, x, y, fromX: x, fromY: y, toX: x, toY: y, swing: false, lastPhase: 1, lift: 0 });
      }
    }
    const delta = Math.atan2(Math.sin(target - e.heading), Math.cos(target - e.heading));
    const turn = delta * (1 - Math.exp(-dt * 9));
    e.heading += turn;
    const dx = e.x - e.lastX, dy = e.y - e.lastY;
    const traveled = Math.hypot(dx, dy);
    e.gait += traveled / (e.type === 'swarmling' ? 25 : 38) + Math.abs(turn) * .35;
    if (traveled < .001 && Math.abs(turn) < .001 && e.legs.some(leg => leg.swing)) e.gait += dt * 1.5;
    e.lastX = e.x;
    e.lastY = e.y;
    const lead = traveled > 0 ? Math.min(traveled / Math.max(dt, .001), e.speed * 1.3) * .1 / traveled : 0;
    for (const leg of e.legs) {
      const phase = (e.gait + (leg.index % 2 ? .5 : 0) + (leg.side > 0 ? .5 : 0)) % 1;
      if (phase < .36) {
        if (!leg.swing || phase < leg.lastPhase) {
          const offset = crawlLegOffset(e, leg.side, leg.index);
          leg.fromX = leg.x; leg.fromY = leg.y;
          leg.toX = e.x + offset.x + dx * lead;
          leg.toY = e.y + offset.y + dy * lead;
          leg.swing = true;
        }
        const progress = phase / .36;
        const eased = progress * progress * (3 - 2 * progress);
        leg.x = leg.fromX + (leg.toX - leg.fromX) * eased;
        leg.y = leg.fromY + (leg.toY - leg.fromY) * eased;
        leg.lift = Math.sin(progress * Math.PI) * (e.type === 'swarmling' ? 3 : 6);
      } else {
        if (leg.swing) { leg.x = leg.toX; leg.y = leg.toY; }
        leg.swing = false;
        leg.lift = 0;
      }
      leg.lastPhase = phase;
    }
  }

  function shoot() {
    const p = state.player;
    playSound('shot');
    for (let i = 0; i < p.shots; i++) {
      const angle = p.angle + (i - (p.shots - 1) / 2) * p.spread + rand(-p.inaccuracy, p.inaccuracy);
      state.bullets.push({ x: p.x + Math.cos(angle) * 19, y: p.y + Math.sin(angle) * 19, vx: Math.cos(angle) * p.bulletSpeed, vy: Math.sin(angle) * p.bulletSpeed, life: 1.3, damage: p.damage, pierce: p.pierce, hit: new Set() });
    }
    particles(p.x + Math.cos(p.angle) * 22, p.y + Math.sin(p.angle) * 22, '#f4d899', 4, 70, 3);
    burst(p.x + Math.cos(p.angle) * 23, p.y + Math.sin(p.angle) * 23, 'spark', 3, p.angle);
    const recoil = selectedWeapon === 'shotgun' ? 45 : 14;
    p.vx = clamp(p.vx - Math.cos(p.angle) * recoil, -120, 120);
    p.vy = clamp(p.vy - Math.sin(p.angle) * recoil, -120, 120);
    p.shootCooldown = 1 / (p.fireRate * (p.abilityTime > 0 && state.agentIndex === 2 ? 1.5 : 1));
  }

  function activateAbility() {
    const s = state, p = s.player, agent = agents[s.agentIndex];
    if (s.mode !== 'playing' || p.abilityCooldown > 0) return;
    p.abilityCooldown = agent.cooldown;
    p.abilityPulse = .4;
    playSound('shift');
    if (s.agentIndex === 0) {
      for (const e of s.enemies) {
        if (e.hp <= 0 || dist(e, p) > 170 + e.radius) continue;
        const angle = Math.atan2(e.y - p.y, e.x - p.x);
        hitEnemy(e, p.damage * 3.6, angle, e.x, e.y);
        e.vx += Math.cos(angle) * (e.type === 'boss' ? 45 : 240);
        e.vy += Math.sin(angle) * (e.type === 'boss' ? 45 : 240);
      }
      s.hostile = s.hostile.filter(b => dist(b, p) > 170);
      particles(p.x, p.y, '#b8e3d5', 35, 260, 5);
      s.shake = Math.max(s.shake, 5);
    } else if (s.agentIndex === 1) {
      p.armor = Math.min(p.maxArmor, p.armor + 50);
      p.invuln = Math.max(p.invuln, 1);
      particles(p.x, p.y, '#9ccfe0', 25, 150, 5);
    } else {
      p.abilityTime = 5;
      particles(p.x, p.y, '#e2a8d7', 25, 150, 5);
    }
    updateHealth(p);
  }

  function damagePlayer(amount, source, invulnerability = .65) {
    const p = state.player;
    if (p.invuln > 0 || p.dashTime > 0) return;
    const damage = amount * state.enemyDamageMultiplier;
    const absorbed = Math.min(p.armor, damage);
    p.armor -= absorbed;
    p.hp = Math.max(0, p.hp - (damage - absorbed));
    playSound('hurt');
    p.invuln = invulnerability;
    const angle = Math.atan2(p.y - source.y, p.x - source.x);
    p.vx = Math.cos(angle) * 260;
    p.vy = Math.sin(angle) * 260;
    state.shake = source.type === 'swarmling' ? Math.max(state.shake, 14) : 8;
    state.flash = .3;
    particles(p.x, p.y, absorbed > 0 ? '#a7d6df' : '#e58d73', 14, 130, 5);
    if (absorbed > 0 && p.armor === 0) state.texts.push({ x: p.x, y: p.y - 30, text: 'ARMOR BROKEN', life: 1.2 });
    if (p.hp <= 0) {
      state.mode = 'dead';
      pauseMusic();
      playSound('playerDeath');
      showScreen('deathScreen');
    }
  }

  function recordRun() {
    const s = state;
    if (s.runRecorded) return;
    s.runRecorded = true;
    const seconds = Math.floor(s.time);
    const credits = Math.floor(s.kills / 5) + Math.floor(seconds / 10);
    const previousKills = progress.totalKills;
    const next = { ...progress, credits: progress.credits + credits, totalKills: progress.totalKills + s.kills, totalSeconds: progress.totalSeconds + seconds };
    const saved = saveProgress(next);
    const time = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    $('deathSummary').textContent = `Agent lost after ${time}. ${s.kills} entities purged.`;
    const unlocked = saved ? [...worlds, ...agents].filter(item => previousKills < item.unlockKills && next.totalKills >= item.unlockKills) : [];
    $('runRewards').textContent = saved
      ? `+${credits} RESEARCH CREDITS${unlocked.length ? ` / UNLOCKED: ${unlocked.map(world => world.name).join(', ')}` : ''}`
      : 'PROGRESS NOT SAVED / CHECK BROWSER STORAGE';
    renderDossier();
  }

  function showUpgradeChoices(choices, bossReward = false) {
    state.mode = 'upgrade';
    $('upgradeScreen').classList.toggle('boss-reward', bossReward);
    $('upgradeKicker').innerHTML = bossReward ? '<span>●</span> ANOMALY CORE / RECOVERED' : '<span>●</span> AGENT STATUS / ADAPTATION AVAILABLE';
    $('upgradeOverline').textContent = bossReward ? 'UNSTABLE BIOLOGICAL RESPONSE' : 'SELECT ONE AUTHORIZED MODIFICATION';
    $('upgradeTitle').innerHTML = bossReward ? 'ANOMALY <em>PROTOCOL</em>' : 'FIELD <em>ADAPTATION</em>';
    $('upgradeIntro').textContent = bossReward ? 'Select a core. Surviving entities will adapt to the procedure.' : 'Select a modification to continue.';
    const container = $('upgradeChoices');
    container.innerHTML = '';
    choices.forEach((upgrade, index) => {
      const button = document.createElement('button');
      button.className = 'upgrade-choice';
      button.innerHTML = `<span class="choice-index" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span><span class="choice-info"><strong>${upgrade.name}</strong><small>${upgrade.desc}</small>${bossReward ? `<small class="choice-cost">${upgrade.cost}</small>` : ''}</span><span class="choice-select" aria-hidden="true">[ APPLY ]</span>`;
      button.addEventListener('click', () => {
        upgrade.apply(state.player);
        if (bossReward) {
          if (upgrade.enemyStat === 'health') {
            state.enemyHealthMultiplier *= upgrade.factor;
            for (const e of state.enemies) { e.hp *= upgrade.factor; e.maxHp *= upgrade.factor; }
          } else if (upgrade.enemyStat === 'speed') {
            state.enemySpeedMultiplier *= upgrade.factor;
            for (const e of state.enemies) e.speed *= upgrade.factor;
          } else {
            state.enemyDamageMultiplier *= upgrade.factor;
          }
        }
        state.mods[upgrade.id] = (state.mods[upgrade.id] || 0) + 1;
        state.mode = 'playing';
        $('overlay').classList.add('hidden');
        updateHud();
        if (state.xp >= state.nextXp) gainXp(0);
        showPendingBossUpgrade();
      });
      container.appendChild(button);
    });
    showScreen('upgradeScreen');
    container.firstElementChild.focus();
  }

  function levelUp() {
    showUpgradeChoices([...upgrades].sort(() => Math.random() - .5).slice(0, 3));
  }

  function showPendingBossUpgrade() {
    if (state.mode !== 'playing' || !state.pendingBossUpgrades) return;
    state.pendingBossUpgrades--;
    showUpgradeChoices([...bossUpgrades].sort(() => Math.random() - .5).slice(0, 3), true);
  }

  function gainXp(amount) {
    state.xp += amount;
    if (state.xp >= state.nextXp) {
      state.xp -= state.nextXp;
      state.level++;
      state.nextXp = Math.ceil(state.nextXp * 1.32 + 3);
      particles(state.player.x, state.player.y, '#c6e995', 30, 180, 5);
      levelUp();
    }
  }

  function hitEnemy(e, damage, angle, x, y) {
    const s = state, p = s.player;
    e.hp -= damage;
    e.hit = .1;
    e.flinch = enemyFlinchDuration;
    e.flinchAngle = angle;
    const impulse = e.type === 'boss' ? 20 : e.type === 'brute' ? 65 : 165;
    e.vx = clamp(e.vx + Math.cos(angle) * impulse, -380, 380);
    e.vy = clamp(e.vy + Math.sin(angle) * impulse, -380, 380);
    burst(x, y, 'blood', 8, angle);
    burst(x, y, 'gore', 2, angle);
    playSound('hit');
    if (e.hp > 0) return;
    playSound('kill', e.type === 'boss' ? 1.3 : 1, e.type === 'swarmling' ? 1.25 : e.type === 'boss' ? .75 : 1);
    s.kills++; s.streak++; s.streakTimer = 5;
    if (s.streak % 5 === 0) { p.hp = Math.min(p.maxHp, p.hp + 8); s.rewardTimer = 2; }
    s.shake = Math.max(s.shake, e.type === 'boss' ? 14 : e.type === 'brute' ? 7 : 4);
    burst(e.x, e.y, 'blood', e.type === 'boss' ? 100 : e.type === 'brute' ? 48 : 30);
    burst(e.x, e.y, 'gore', e.type === 'boss' ? 28 : e.type === 'brute' ? 16 : 9);
    burst(e.x, e.y, 'dust', e.type === 'boss' ? 28 : 12);
    burst(e.x, e.y, 'spark', e.type === 'boss' ? 18 : 5, angle);
    if (e.type === 'boss') {
      s.pendingBossUpgrades++;
      s.nextBoss = Math.max(s.nextBoss, s.time + 45);
      s.texts.push({ x: e.x, y: e.y - 65, text: 'ANOMALY TERMINATED', life: 2 });
    }
    bloodstain(e.x, e.y, e.radius * rand(1.1, 1.7));
    for (let i = 0; i < e.xp; i++) s.drops.push({ x: e.x + rand(-12, 12), y: e.y + rand(-12, 12), phase: rand(0, 7) });
    const availableArmor = armorPieces.filter(piece => !progress.armor[piece.id].owned && !s.drops.some(drop => drop.kind === 'armor' && drop.slot === piece.id));
    if (availableArmor.length && (e.type === 'boss' || Math.random() < .045)) {
      s.drops.push({ x: e.x, y: e.y, phase: rand(0, 7), kind: 'armor', slot: pick(availableArmor).id });
    }
  }

  function update(dt) {
    const s = state, p = s.player;
    s.enemies = s.enemies.filter(e => e.hp > 0);
    s.time += dt;
    p.invuln = Math.max(0, p.invuln - dt);
    p.dashCooldown = Math.max(0, p.dashCooldown - dt);
    p.dashTime = Math.max(0, p.dashTime - dt);
    p.blinkCooldown = Math.max(0, p.blinkCooldown - dt);
    p.abilityCooldown = Math.max(0, p.abilityCooldown - dt);
    p.abilityTime = Math.max(0, p.abilityTime - dt);
    p.abilityPulse = Math.max(0, p.abilityPulse - dt);
    p.staminaDelay = Math.max(0, p.staminaDelay - dt);
    p.hp = Math.min(p.maxHp, p.hp + p.regen * dt);
    p.shootCooldown -= dt;
    s.shake = Math.max(0, s.shake - dt * 25);
    s.flash = Math.max(0, s.flash - dt);
    s.blinkFlash = Math.max(0, s.blinkFlash - dt);
    s.bossAlertTime = Math.max(0, s.bossAlertTime - dt);
    s.cameraLagX *= Math.exp(-dt * 9);
    s.cameraLagY *= Math.exp(-dt * 9);
    s.streakTimer = Math.max(0, s.streakTimer - dt);
    s.rewardTimer = Math.max(0, s.rewardTimer - dt);
    if (!s.streakTimer) s.streak = 0;
    const nearestThreat = s.enemies.reduce((nearest, e) => e.hp > 0 ? Math.min(nearest, Math.hypot(e.x - p.x, e.y - p.y) - e.radius) : nearest, Infinity);
    const proximity = clamp(1 - nearestThreat / 300, 0, 1);
    s.threat += (proximity - s.threat) * (1 - Math.exp(-dt * (proximity > s.threat ? 5 : 1.6)));
    s.heartbeatTimer -= dt;
    if (s.heartbeatTimer <= 0) {
      const danger = Math.max(1 - p.hp / p.maxHp, s.threat * .9);
      playSound('heartbeat', .6 + danger * 1.4);
      s.heartbeatTimer = 2.8 - danger * 1.6;
    }
    s.hissTimer -= dt;
    if (s.hissTimer <= 0) {
      const nearby = s.enemies.filter(e => (e.type === 'crawler' || e.type === 'swarmling') && e.hp > 0 && dist(e, p) < 500);
      if (nearby.length) {
        const nearest = Math.min(...nearby.map(e => dist(e, p)));
        playSound('hiss', clamp(1.2 - nearest / 650, .45, 1));
        s.hissTimer = rand(.75, 1.6);
      } else s.hissTimer = 1;
    }
    s.violinCooldown = Math.max(0, s.violinCooldown - dt);
    s.violinTimer -= dt;
    if (s.violinTimer <= 0) {
      const nearest = s.enemies.reduce((distance, enemy) =>
        enemy.hp > 0 ? Math.min(distance, dist(enemy, p)) : distance, Infinity);
      if (nearest < 500 && playViolinCue('violinUnease', .09 + .07 * (1 - nearest / 500))) {
        s.violinTimer = rand(8, 13);
      } else s.violinTimer = 1.5;
    }

    let dx = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0);
    let dy = (keys.has('s') || keys.has('arrowdown') ? 1 : 0) - (keys.has('w') || keys.has('arrowup') ? 1 : 0);
    const length = Math.hypot(dx, dy);
    if (length) { dx /= length; dy /= length; }
    if (p.dashTime > 0) { dx = p.dashX; dy = p.dashY; }
    if (p.sprintExhausted && p.stamina >= 35) p.sprintExhausted = false;
    const sprinting = keys.has('shift') && length > 0 && p.dashTime <= 0 && !p.sprintExhausted && p.stamina > 0;
    if (sprinting) {
      p.stamina = Math.max(0, p.stamina - 35 * dt);
      p.staminaDelay = .65;
      if (p.stamina === 0) p.sprintExhausted = true;
    } else if (p.staminaDelay <= 0) p.stamina = Math.min(100, p.stamina + p.staminaRecovery * dt);
    const moveSpeed = p.speed * (p.abilityTime > 0 && s.agentIndex === 2 ? 1.2 : 1) * (p.dashTime > 0 ? 3.1 : sprinting ? 1.5 : 1);
    const previousX = p.x, previousY = p.y;
    p.x = clamp(p.x + (dx * moveSpeed + p.vx) * dt, 28, world.w - 28);
    p.y = clamp(p.y + (dy * moveSpeed + p.vy) * dt, 28, world.h - 28);
    p.moving = false;
    if (length && p.dashTime <= 0) {
      const moved = Math.hypot(p.x - previousX, p.y - previousY);
      p.moving = moved > .1;
      p.stride += moved * Math.PI / 65;
      s.stepDistance += moved;
      if (s.stepDistance >= 65) {
        s.stepDistance %= 65;
        playSound('footstep', sprinting ? 1.2 : 1);
      }
    }
    p.vx *= Math.exp(-dt * 8);
    p.vy *= Math.exp(-dt * 8);
    if (p.dashTime > 0 && Math.random() < .7) particles(p.x, p.y, '#b8d5a5', 1, 20, 4);
    s.dustTimer -= dt;
    if ((length || p.dashTime > 0) && s.dustTimer <= 0) {
      burst(p.x - dx * 10, p.y - dy * 10, 'dust', p.dashTime > 0 ? 5 : sprinting ? 3 : 2, Math.atan2(-dy, -dx));
      s.dustTimer = p.dashTime > 0 ? .045 : sprinting ? .08 : .13;
    }

    if (mouse.active) p.angle = Math.atan2(mouse.y - (H / 2 + s.cameraLagY), mouse.x - (W / 2 + s.cameraLagX));
    else if (s.enemies.length) {
      const closest = s.enemies.reduce((a, b) => dist(a, p) < dist(b, p) ? a : b);
      p.angle = Math.atan2(closest.y - p.y, closest.x - p.x);
    }
    if (p.shootCooldown <= 0 && (mouse.firing || mouse.queued)) shoot();
    mouse.queued = false;

    s.spawn -= dt;
    const capacity = Math.min(22, 10 + Math.floor(s.time / 30)) - s.enemies.length;
    if (s.spawn <= 0 && capacity > 0) {
      const swarmCount = s.enemies.filter(e => e.type === 'swarmling').length;
      if (s.time > 8 && capacity >= 3 && swarmCount <= 2 && Math.random() < .3) {
        const angle = rand(0, Math.PI * 2), distance = Math.max(W, H) * .55 + rand(35, 180);
        const x = p.x + Math.cos(angle) * distance, y = p.y + Math.sin(angle) * distance;
        const count = Math.min(4, capacity, 6 - swarmCount);
        for (let i = 0; i < count; i++) {
          const offset = (i - (count - 1) / 2) * 28;
          spawnEnemy('swarmling', { x: x - Math.sin(angle) * offset, y: y + Math.cos(angle) * offset });
        }
      } else spawnEnemy();
      s.spawn = Math.max(.55, .88 - s.time / 600) * rand(.8, 1.2);
    }

    if (s.time >= s.nextBoss && !s.enemies.some(e => e.type === 'boss' && e.hp > 0)) {
      spawnNextBoss();
    }

    for (const e of s.enemies) {
      const angle = Math.atan2(p.y - e.y, p.x - e.x), d = dist(p, e);
      e.phase += dt * 7;
      e.hit = Math.max(0, e.hit - dt);
      e.flinch = Math.max(0, e.flinch - dt);
      e.bladeCooldown = Math.max(0, e.bladeCooldown - dt);
      let moveAngle = angle, moveFactor = 1;
      if (s.worldIndex === 1 && (e.type === 'crawler' || e.type === 'swarmling')) moveAngle += Math.sin(e.phase * .5) * .5;
      if (s.worldIndex === 2 && e.type === 'brute') {
        if (e.chargeTime > 0) {
          e.chargeTime = Math.max(0, e.chargeTime - dt);
          moveAngle = e.chargeAngle;
          moveFactor = 3;
        } else if (d < 350) {
          e.attack -= dt;
          if (e.attack <= 0) {
            e.chargeTime = .45;
            e.chargeAngle = angle;
            e.attack = rand(2.8, 4);
            playViolinCue('violinAttack', .14);
          }
        }
      }
      if (e.type !== 'spitter' || d > 220) { e.x += Math.cos(moveAngle) * e.speed * moveFactor * dt; e.y += Math.sin(moveAngle) * e.speed * moveFactor * dt; }
      const margin = Math.max(28, e.radius);
      e.x = clamp(e.x + e.vx * dt, margin, world.w - margin);
      e.y = clamp(e.y + e.vy * dt, margin, world.h - margin);
      e.vx *= Math.exp(-dt * 5);
      e.vy *= Math.exp(-dt * 5);
      if (d < e.radius + 13) damagePlayer(e.type === 'boss' ? (e.bossForm === 3 ? 42 : 32) : e.type === 'brute' ? 22 : e.type === 'swarmling' ? 5 : 12, e, e.type === 'swarmling' ? .25 : .65);
      if (e.type === 'spitter') {
        if (e.attack > .6 && e.attack - dt <= .6 && d < 480) playViolinCue('violinAttack', .14);
        e.attack -= dt;
        if (e.attack <= 0 && d < 480 && s.hostile.length <= 9) {
          const spread = s.worldIndex === 1 ? 2 : 1;
          const shotSpeed = s.worldIndex === 1 ? 180 : s.worldIndex === 2 ? 280 : 220;
          for (let i = -spread; i <= spread; i++) {
            const a = angle + i * (s.worldIndex === 2 ? .11 : .16);
            s.hostile.push({ x: e.x, y: e.y, vx: Math.cos(a) * shotSpeed, vy: Math.sin(a) * shotSpeed, damage: 10, life: 2.5 });
          }
          e.attack = rand(2.6, 3.6);
        }
      }
      if (e.type === 'boss' && d < 550) {
        if (e.attack > .8 && e.attack - dt <= .8) {
          e.attackAngle = angle;
          playViolinCue('violinBoss', .18);
        }
        e.attack -= dt;
        if (e.attack <= 0 && s.hostile.length <= 4) {
          for (const a of bossVolleyAngles(e)) {
            s.hostile.push({ x: e.x, y: e.y, vx: Math.cos(a) * 210, vy: Math.sin(a) * 210, damage: 14, life: 2.5 });
          }
          e.volleys++;
          e.attack = 3.2;
          burst(e.x, e.y, 'dust', 20);
          s.shake = Math.max(s.shake, 5);
        }
      }
    }
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < s.enemies.length; i++) {
        for (let j = i + 1; j < s.enemies.length; j++) {
          const a = s.enemies[i], b = s.enemies[j];
          const dx = b.x - a.x, dy = b.y - a.y;
          const distance = Math.hypot(dx, dy);
          const spacing = a.radius + b.radius + (a.type === 'swarmling' && b.type === 'swarmling' ? 10 : 32);
          if (distance < spacing) {
            const nx = distance > .01 ? dx / distance : 1;
            const ny = distance > .01 ? dy / distance : 0;
            const push = (spacing - distance) * .5;
            a.x = clamp(a.x - nx * push, 28, world.w - 28);
            a.y = clamp(a.y - ny * push, 28, world.h - 28);
            b.x = clamp(b.x + nx * push, 28, world.w - 28);
            b.y = clamp(b.y + ny * push, 28, world.h - 28);
          }
        }
      }
    }
    for (const e of s.enemies) {
      if (hasCrawlingLegs(e)) updateCrawlGait(e, dt);
    }
    for (const blade of orbitPositions(p.kunai, 54, s.time * 3.2)) {
      for (const e of s.enemies) {
        if (e.hp <= 0 || e.bladeCooldown > 0 || dist(blade, e) > e.radius + 8) continue;
        e.bladeCooldown = .35;
        hitEnemy(e, p.damage * .8, blade.angle, blade.x, blade.y);
      }
    }
    for (const b of s.bullets) {
      const oldX = b.x, oldY = b.y;
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      const hits = s.enemies.filter(e => e.hp > 0 && !b.hit.has(e))
        .map(e => ({ e, t: segmentHitTime(e, oldX, oldY, b.x, b.y, e.radius + 4) }))
        .filter(hit => hit.t !== Infinity).sort((a, b) => a.t - b.t);
      for (const { e, t } of hits) {
        b.hit.add(e);
        hitEnemy(e, b.damage, Math.atan2(b.vy, b.vx), oldX + (b.x - oldX) * t, oldY + (b.y - oldY) * t);
        if (b.pierce-- <= 0) { b.life = 0; break; }
      }
    }
    const shields = activeShields();
    for (const b of s.hostile) {
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      if (shields.some(shield => dist(b, shield) < 15)) {
        b.life = 0;
        burst(b.x, b.y, 'spark', 8);
        continue;
      }
      if (dist(b, p) < 15) { damagePlayer(b.damage, b); b.life = 0; particles(b.x, b.y, '#d6a86f', 6, 60, 3); }
    }
    for (const kit of s.medkits) {
      if (kit.respawn > 0) {
        kit.respawn = Math.max(0, kit.respawn - dt);
      } else if (s.mode === 'playing' && (p.hp < p.maxHp || p.armor < p.maxArmor) && dist(kit, p) < 25) {
        const healed = Math.min(30, p.maxHp - p.hp);
        const repaired = Math.min(20, p.maxArmor - p.armor);
        p.hp += healed;
        p.armor += repaired;
        playSound('heal');
        kit.respawn = 45;
        const rewards = [healed > 0 ? `+${Math.ceil(healed)} HP` : '', repaired > 0 ? `+${Math.ceil(repaired)} ARMOR` : ''].filter(Boolean);
        s.texts.push({ x: kit.x, y: kit.y - 20, text: rewards.join(' / '), life: 1.4 });
        particles(kit.x, kit.y, '#b8e4b7', 22, 130, 5);
      }
    }
    for (const drop of s.drops) {
      drop.phase += dt * 4;
      const d = dist(drop, p);
      if (d < p.magnet) {
        const speed = 100 + (p.magnet - d) * 4;
        drop.x += (p.x - drop.x) / Math.max(d, 1) * speed * dt;
        drop.y += (p.y - drop.y) / Math.max(d, 1) * speed * dt;
      }
      if (d < 14 && s.mode === 'playing') {
        if (drop.kind === 'armor') {
          if (!drop.failed) {
            const piece = armorPieces.find(item => item.id === drop.slot);
            const item = progress.armor[piece.id];
            const saved = item.owned || saveProgress({ ...progress, armor: { ...progress.armor, [piece.id]: { ...item, owned: true, equipped: true } } });
            if (saved) {
              drop.collected = true;
              s.texts.push({ x: drop.x, y: drop.y - 20, text: `${piece.slot} ARMOR RECOVERED / NEXT RUN`, life: 2.5 });
              particles(drop.x, drop.y, '#e8d08f', 20, 120, 4);
              playSound('heal');
            } else {
              drop.failed = true;
              s.texts.push({ x: drop.x, y: drop.y - 20, text: 'ARMOR NOT SAVED / CHECK STORAGE', life: 3 });
            }
          }
        } else {
          drop.collected = true;
          gainXp(1);
          if (s.mode !== 'playing') break;
        }
      }
    }
    for (const particle of s.particles) {
      particle.x += particle.vx * dt; particle.y += particle.vy * dt;
      const drag = Math.pow(particle.kind === 'dust' ? .06 : .18, dt);
      particle.vx *= drag; particle.vy *= drag; particle.life -= dt;
      if (particle.kind === 'gore') {
        particle.height += particle.lift * dt;
        particle.lift -= 240 * dt;
        if (particle.height <= 0 || particle.life <= 0) {
          if (s.remains.length >= 100) s.remains.shift();
          s.remains.push({ x: particle.x, y: particle.y, size: particle.size, color: particle.color });
          particle.life = 0;
        }
      }
    }
    for (const text of s.texts) { text.y -= 30 * dt; text.life -= dt; }
    s.enemies = s.enemies.filter(e => e.hp > 0);
    s.bullets = s.bullets.filter(b => b.life > 0);
    s.hostile = s.hostile.filter(b => b.life > 0);
    s.drops = s.drops.filter(d => !d.collected);
    s.particles = s.particles.filter(particle => particle.life > 0);
    s.texts = s.texts.filter(text => text.life > 0);
    if (s.mode === 'dead') recordRun();
    updateHealth(p);
    $('timer').textContent = `${String(Math.floor(s.time / 60)).padStart(2, '0')}:${String(Math.floor(s.time % 60)).padStart(2, '0')}`;
    $('kills').textContent = String(s.kills).padStart(3, '0');
    $('level').textContent = String(s.level).padStart(2, '0');
    $('xpText').textContent = `${s.xp} / ${s.nextXp} XP`;
    $('xpBar').style.width = `${100 * s.xp / s.nextXp}%`;
    $('dashStatus').textContent = p.dashCooldown > 0 ? `DASH ${p.dashCooldown.toFixed(1)}S` : 'DASH READY';
    $('blinkStatus').textContent = p.blinkCooldown > 0 ? `BLINK ${p.blinkCooldown.toFixed(1)}S [Q]` : 'BLINK READY [Q]';
    $('staminaBar').style.width = `${p.stamina}%`;
    $('streak').classList.toggle('hidden', s.streak < 2);
    if (s.streak >= 2) $('streak').innerHTML = `${s.streak} KILL STREAK<small>${s.rewardTimer > 0 ? '+8 INTEGRITY' : 'CHAIN KILLS // HEAL EVERY 5'}</small>`;
    const boss = s.enemies.find(e => e.type === 'boss');
    $('bossPanel').classList.toggle('hidden', !boss);
    $('bossAlert').classList.toggle('hidden', !boss || s.bossAlertTime <= 0);
    if (boss) {
      $('bossName').textContent = `ANOMALY // ${bossForms[boss.bossForm].name}`;
      $('bossAlertDetail').textContent = `${bossForms[boss.bossForm].name} HAS ENTERED THE SECTOR`;
      const percent = clamp(boss.hp / boss.maxHp * 100, 0, 100);
      $('bossBar').style.width = `${percent}%`;
      $('bossHealth').textContent = `${Math.ceil(percent)}%`;
    }
    showPendingBossUpgrade();
  }

  let renderHue = 0;
  const tintedColors = new Map();
  function tintedColor(color) {
    if (!renderHue || !/^#[0-9a-f]{6}$/i.test(color)) return color;
    const key = `${renderHue}:${color}`;
    if (tintedColors.has(key)) return tintedColors.get(key);
    const r = parseInt(color.slice(1, 3), 16) / 255, g = parseInt(color.slice(3, 5), 16) / 255, b = parseInt(color.slice(5, 7), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), chroma = max - min;
    if (!chroma) return color;
    let hue = max === r ? (g - b) / chroma : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
    hue = (hue + renderHue / 60 + 6) % 6;
    const x = chroma * (1 - Math.abs(hue % 2 - 1));
    const components = hue < 1 ? [chroma, x, 0] : hue < 2 ? [x, chroma, 0] : hue < 3 ? [0, chroma, x] : hue < 4 ? [0, x, chroma] : hue < 5 ? [x, 0, chroma] : [chroma, 0, x];
    const tinted = `#${components.map(value => Math.round((value + min) * 255).toString(16).padStart(2, '0')).join('')}`;
    tintedColors.set(key, tinted);
    return tinted;
  }
  function rect(x, y, w, h, color) { ctx.fillStyle = tintedColor(color); ctx.fillRect(Math.round(x), Math.round(y), w, h); }
  function pixelSegment(x1, y1, x2, y2, width, color) {
    const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1));
    for (let i = 0; i <= steps; i += 3) {
      const t = steps ? i / steps : 0;
      rect(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, width, width, color);
    }
  }
  function drawCrawlLegs(e, recoilX, recoilY, tilt) {
    const small = e.type === 'swarmling';
    const palette = state.worldIndex === 1 ? ['#263d37', '#638a78', '#b7c8a9', '#8ca894'] :
      state.worldIndex === 2 ? ['#2b1d35', '#795b7e', '#d2a9bf', '#a881a0'] :
      ['#382321', '#88574b', '#d6b398', '#b17f6b'];
    for (const leg of e.legs) {
      const hipY = small ? [-5, 5][leg.index] : e.type === 'spitter' ? [-8, 8][leg.index] : [-11, 0, 10][leg.index];
      const hipOffset = rotatedOffset(leg.side * (small ? 5 : 9), hipY, e.heading + tilt);
      const bend = rotatedOffset(leg.side * (small ? 4 : 7), -4, e.heading + tilt);
      const hip = { x: e.x + recoilX + hipOffset.x, y: e.y + recoilY + hipOffset.y };
      const foot = { x: leg.x, y: leg.y - leg.lift };
      const knee = { x: (hip.x + foot.x) / 2 + bend.x, y: (hip.y + foot.y) / 2 + bend.y - leg.lift * .3 };
      rect(leg.x - 2, leg.y, small ? 4 : 6, 3, 'rgba(0,0,0,.4)');
      pixelSegment(hip.x, hip.y, knee.x, knee.y, small ? 4 : 6, palette[0]);
      pixelSegment(knee.x, knee.y, foot.x, foot.y, small ? 3 : 4, palette[1]);
      pixelSegment(knee.x, knee.y, foot.x, foot.y, 1, palette[2]);
      rect(knee.x, knee.y, small ? 3 : 4, small ? 3 : 4, palette[3]);
      pixelSegment(foot.x, foot.y, foot.x + bend.x * .7, foot.y + bend.y * .7, small ? 2 : 3, palette[2]);
    }
  }
  function drawWorldEnemy(e, player, recoilX, recoilY, tilt) {
    const drowned = state.worldIndex === 1;
    const sway = Math.sin(e.phase * .6) * 4;
    ctx.save();
    ctx.translate(Math.round(e.x + recoilX), Math.round(e.y + recoilY));
    ctx.rotate((hasCrawlingLegs(e) ? e.heading : Math.atan2(player.y - e.y, player.x - e.x) + Math.PI / 2) + tilt);
    if (drowned && e.type === 'swarmling') {
      pixelSegment(0, 7, sway, 22, 4, '#244846');
      pixelSegment(sway, 22, -sway, 30, 2, '#749b88');
      rect(-7, -11, 14, 20, '#273f3e'); rect(-5, -12, 10, 17, e.hit ? '#f3e5d0' : '#81a99b');
      rect(-4, -10, 8, 8, '#172b2a'); rect(-2, -8, 4, 5, '#d6d2a4');
    } else if (drowned && e.type === 'crawler') {
      for (const side of [-1, 1]) {
        pixelSegment(side * 11, -11, side * 28, -21 + sway, 6, '#526f62');
        rect(side * 28 - 5, -27 + sway, 10, 10, '#9caa85');
        rect(side * 28 - 2, -24 + sway, 4, 4, '#263e39');
      }
      rect(-18, -15, 36, 28, '#213d39'); rect(-15, -20, 30, 29, e.hit ? '#f3e5d0' : '#698e7e');
      rect(-11, -16, 22, 20, '#9db4a0'); rect(-9, 1, 18, 12, '#263d37');
      pixelSegment(-16, -14, -23, -5, 3, '#b7c4a8'); pixelSegment(15, -14, 22, -5, 3, '#b7c4a8');
      rect(-13, -3, 5, 8, '#38564b'); rect(9, -6, 4, 10, '#38564b');
      for (let x = -7; x <= 5; x += 6) { rect(x, -13, 4, 4, '#d8d1ae'); rect(x, -12, 2, 2, '#324f43'); }
      for (let x = -7; x <= 5; x += 4) rect(x, 3, 2, 6, '#e3d4b8');
    } else if (drowned && e.type === 'brute') {
      for (const side of [-1, 1]) {
        pixelSegment(side * 16, -9, side * 32, 2 + sway, 10, '#304944');
        pixelSegment(side * 32, 2 + sway, side * 39, 20, 7, '#789484');
        rect(side * 38 - 5, 15, 10, 10, '#a3b29a');
      }
      rect(-23, -25, 46, 50, '#233c38'); rect(-19, -31, 38, 57, e.hit ? '#f3e5d0' : '#68857a');
      rect(-15, -22, 30, 27, '#b1b8a0'); rect(-12, -20, 24, 21, '#263f3d');
      rect(-9, -17, 18, 15, '#79aaa2'); rect(-6, -13, 12, 8, '#1a3132');
      rect(-3, -11, 6, 4, '#e1d3a8'); rect(-13, 8, 26, 13, '#3a5146');
      for (let i = 0; i < 3; i++) {
        pixelSegment(-17, -2 + i * 6, -11, 1 + i * 6, 2, '#cad2b6');
        pixelSegment(16, -2 + i * 6, 10, 1 + i * 6, 2, '#cad2b6');
      }
      for (let x = -9; x <= 7; x += 8) { rect(x, 10, 5, 8, '#a9af91'); rect(x + 1, 12, 2, 4, '#3d594d'); }
    } else if (drowned) {
      for (let i = -2; i <= 2; i++) {
        pixelSegment(i * 5, 7, i * 7 + sway, 25 + (i % 2) * 5, 3, '#6d9989');
        rect(i * 7 + sway, 24 + (i % 2) * 5, 3, 4, '#c6c6a5');
      }
      rect(-20, -8, 40, 15, '#304e49'); rect(-17, -17, 34, 19, '#648f80');
      rect(-12, -22, 24, 19, e.hit ? '#f3e5d0' : '#a6c1a8');
      rect(-22, -4, 5, 11, '#456b60'); rect(17, -4, 5, 11, '#456b60');
      rect(-7, -21, 3, 4, '#e2d6b7'); rect(5, -19, 3, 4, '#d8d3b3');
      rect(-9, -14, 18, 11, '#35564f'); rect(-5, -11, 10, 6, '#e3cf9b');
      rect(-2, -10, 4, 5, '#1c3532');
    } else if (e.type === 'swarmling') {
      pixelSegment(0, -18, 9 + sway, 4, 4, '#725884');
      pixelSegment(9 + sway, 4, 0, 16, 4, '#a184ae');
      pixelSegment(0, 16, -9 + sway, 4, 4, '#4b3b62');
      pixelSegment(-9 + sway, 4, 0, -18, 4, '#b9a2c2');
      rect(-4, -5, 8, 10, e.hit ? '#f3e5d0' : '#2c1f3a');
      rect(-2, -2, 4, 4, '#eed4ce');
    } else if (e.type === 'crawler') {
      rect(-13, -17, 26, 32, '#241a30'); rect(-9, -22, 18, 39, e.hit ? '#f3e5d0' : '#70567f');
      rect(-16, -8, 32, 13, '#4c385f'); rect(-10, -6, 20, 10, '#c09ab9');
      rect(-6, -4, 12, 6, '#20162b'); rect(-2, -4, 4, 6, '#f2d5cb');
      for (let i = -1; i <= 1; i++) rect(i * 6 - 1, 9, 3, 12, '#b591b1');
    } else if (e.type === 'brute') {
      for (const side of [-1, 1]) {
        pixelSegment(side * 12, -12, side * 31, -22 + sway, 8, '#382c49');
        pixelSegment(side * 31, -22 + sway, side * 40, 13, 6, '#82688d');
        pixelSegment(side * 40, 13, side * 48, 23, 3, '#ccb2c6');
      }
      rect(-22, -25, 44, 49, '#241b30'); rect(-16, -35, 32, 60, e.hit ? '#f3e5d0' : '#59466e');
      rect(-10, -41, 20, 10, '#8e7196'); rect(-12, -25, 24, 43, '#96799a');
      rect(-11, -10, 22, 13, '#221728'); rect(-7, -7, 14, 7, e.attack < .6 && dist(e, player) < 350 ? '#ffb68f' : '#e5c1d5');
      rect(-2, -7, 4, 7, '#221728');
      for (const x of [-19, -10, 8, 17]) rect(x, 8, 4, 17, '#c5a6bf');
      rect(-3, 20, 6, 14, '#2b1d32');
    } else {
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2 + e.phase * .12;
        const x = Math.cos(a) * 25, y = Math.sin(a) * 25;
        pixelSegment(x * .7, y * .7, x * 1.3, y * 1.3, 5, '#a17da7');
        rect(x - 2, y - 2, 4, 4, '#e2c4d7');
      }
      rect(-16, -13, 32, 26, '#34243e'); rect(-12, -17, 24, 34, e.hit ? '#f3e5d0' : '#8c6b92');
      rect(-16, -8, 32, 16, '#b797b5'); rect(-10, -6, 20, 12, '#201628');
      rect(-3, -7, 6, 14, '#f1d2d7'); rect(-1, -4, 2, 8, '#43263f');
    }
    const flesh = drowned ? '#74534e' : '#754654';
    const wound = drowned ? '#2b171b' : '#241323';
    const bone = drowned ? '#e5d3b6' : '#e1c4cb';
    const pulse = Math.round((Math.sin(e.phase * .85) + 1) * 2);
    if (e.type === 'swarmling') {
      rect(-5, 0, 10, 7 + pulse, wound);
      rect(-3, 2, 6, 4 + pulse, flesh);
      for (const x of [-4, 2]) rect(x, 0, 2, 4, bone);
      rect(-1, 5 + pulse, 2, 6, flesh);
    } else if (e.type === 'crawler') {
      rect(-12, -3, 24, 16 + pulse, wound);
      rect(-9, 0, 18, 11 + pulse, flesh);
      rect(-7, 3, 14, 7 + pulse, wound);
      for (let x = -9; x <= 7; x += 4) {
        rect(x, -2, 2, 5 + (x + 9) % 3, bone);
        rect(x + 1, 9 + pulse, 2, 4, bone);
      }
      pixelSegment(-11, 5, -19 - pulse, 15, 3, flesh);
      pixelSegment(11, 5, 19 + pulse, 15, 3, flesh);
      rect(-2, 10 + pulse, 4, 8, '#ac7065');
      for (const [x, y] of [[-12,-12],[-4,-17],[5,-15],[11,-10]]) {
        rect(x - 1, y - 1, 4, 4, wound); rect(x, y, 2, 2, bone);
      }
    } else if (e.type === 'brute') {
      rect(-15, 3, 30, 20 + pulse, wound);
      rect(-11, 6, 22, 14 + pulse, flesh);
      rect(-8, 8, 16, 10 + pulse, wound);
      for (let x = -10; x <= 8; x += 5) {
        rect(x, 4, 3, 7, bone); rect(x + 1, 16 + pulse, 3, 5, bone);
      }
      rect(-2, 15 + pulse, 4, 12, '#a26563');
      for (const [x, y] of [[-15,-19],[-7,-27],[2,-22],[10,-16]]) {
        rect(x - 2, y - 2, 7, 7, wound); rect(x, y, 3, 3, bone); rect(x + 1, y + 1, 1, 2, wound);
      }
    } else {
      rect(-12, 4, 24, 12 + pulse, wound);
      rect(-9, 7, 18, 7 + pulse, flesh);
      for (let x = -8; x <= 7; x += 4) rect(x, 4, 2, 5, bone);
      for (const [x, y] of [[-15,-10],[-8,-19],[6,-19],[13,-8]]) {
        rect(x - 2, y - 2, 6, 6, wound); rect(x, y, 2, 2, bone);
      }
    }
    if (e.type === 'spitter' && e.attack < .6 && dist(e, player) < 480) {
      rect(-3, -6, 6, 6, '#ffd2a5');
    }
    ctx.restore();
  }
  function drawBoss(e, player) {
    const form = bossForms[e.bossForm], giant = e.bossForm === 3;
    const scale = form.radius / 40;
    ctx.save();
    ctx.translate(Math.round(e.x), Math.round(e.y));
    ctx.rotate(Math.atan2(player.y - e.y, player.x - e.x) + Math.PI / 2);
    ctx.scale(scale, scale);
    for (let i = 0; i < form.tendrils; i++) {
      const root = (i - (form.tendrils - 1) / 2) * (giant ? 4.5 : 6);
      const length = 61 + (i * 17 % 31) + (giant ? 16 : 0);
      let x = root, y = 5;
      for (let part = 1; part <= 5; part++) {
        const nextX = root * (1 + part * .16) + Math.sin(e.phase * .55 + i * 1.6 - part * .8) * (2 + part * 2);
        const nextY = 5 + length * part / 5 + Math.sin(e.phase * .35 + i + part) * 2;
        pixelSegment(x, y, nextX, nextY, part < 2 ? 6 : part < 4 ? 4 : 2, part < 3 ? '#211e1d' : '#383331');
        if (part === 2 || part === 3) pixelSegment(x + 1, y, nextX + 1, nextY, 1, '#716b60');
        x = nextX; y = nextY;
      }
    }
    rect(-32, -14, 64, 32, '#191a18');
    rect(-37, -8, 74, 16, '#292a25');
    rect(-29, -23, 58, 35, '#544d45');
    rect(-24, -27, 48, 34, '#8a8070');
    rect(-31, -19, 62, 18, e.hit ? '#fff1db' : '#b4aa98');
    rect(-26, -25, 52, 12, e.hit ? '#fff7e7' : '#ded4be');
    rect(-19, -28, 38, 6, '#eee3cd');
    rect(-24, -21, 18, 3, '#f4e9d4');
    rect(9, -23, 10, 2, '#fff0d6');
    rect(-31, -4, 62, 8, '#5b5048');
    rect(-23, 2, 46, 11, '#312a28');
    rect(-17, 7, 34, 8, '#1b1818');
    for (const [x, y, size] of [[-21,-9,4],[-11,-6,3],[2,-9,3],[14,-7,4],[22,-11,2]]) {
      rect(x - 1, y - 1, size + 2, size + 2, '#3a302d');
      rect(x, y, size, size, '#c2aa91');
      rect(x + 1, y + 1, 1, 1, '#211919');
    }
    pixelSegment(-28, -5, -22, 9, 3, '#ad8d7a');
    pixelSegment(28, -5, 23, 11, 3, '#9e7e70');
    if (e.bossForm === 1) {
      rect(-3, -23, 5, 22, '#695b52');
      rect(-1, -18, 2, 14, '#342c29');
      pixelSegment(-15, 8, -24, 21, 3, '#b49d89');
      pixelSegment(14, 8, 24, 19, 3, '#b49d89');
    } else if (e.bossForm === 2) {
      for (let x = -15; x <= 15; x += 6) {
        rect(x, -18, 3, 10, '#59463e');
        rect(x, 6, 3, 7, '#c4aa8e');
      }
      rect(-6, -6, 12, 14, '#211a19');
      rect(-3, -3, 6, 7, '#9a5344');
    } else if (giant) {
      rect(-32, -22, 8, 9, '#c8bda8');
      rect(24, -24, 8, 11, '#c8bda8');
      for (const x of [-23, -12, 0, 11, 22]) {
        rect(x - 2, -33 - (x === 0 ? 6 : 0), 4, 11 + (x === 0 ? 6 : 0), '#c8bba4');
        rect(x - 1, -33 - (x === 0 ? 6 : 0), 2, 6, '#f0e2c9');
      }
      rect(-13, 1, 26, 13, '#1a1515');
      for (let x = -11; x <= 9; x += 5) rect(x, 2, 2, 5 + (x + 11) % 4, '#dfc6a9');
      rect(-3, 10, 6, 14, '#8e3f36');
    }
    if (state.worldIndex > 0) {
      const hue = renderHue;
      renderHue = 0;
      const flesh = state.worldIndex === 1 ? '#789486' : '#967391';
      const shadow = state.worldIndex === 1 ? '#263c35' : '#302033';
      for (const [x, y, size] of [[-25,-18,5],[-15,-24,4],[-3,-20,6],[9,-25,4],[20,-17,5]]) {
        rect(x - 2, y - 2, size + 4, size + 4, shadow);
        rect(x, y, size, size, flesh);
        rect(x + 1, y + 1, 2, 2, '#e8d4c2');
        rect(x + 2, y + 2, 1, 2, shadow);
      }
      for (let x = -17; x <= 15; x += 5) rect(x, 5, 2, 5 + (x + 17) % 4, '#e0cab2');
      pixelSegment(-12, 12, -16 + Math.sin(e.phase) * 4, 25, 3, flesh);
      pixelSegment(9, 12, 15 + Math.cos(e.phase) * 4, 27, 3, flesh);
      renderHue = hue;
    }
    ctx.restore();
  }
  function drawFloor(camera) {
    rect(0, 0, W, H, '#131b17');
    const tile = 80;
    const startX = Math.floor(camera.x / tile) * tile, startY = Math.floor(camera.y / tile) * tile;
    for (let y = startY; y < camera.y + H + tile; y += tile) {
      for (let x = startX; x < camera.x + W + tile; x += tile) {
        const sx = x - camera.x, sy = y - camera.y;
        const hash = Math.abs((x * 73 + y * 127 + x * y * 3) % 29);
        rect(sx + 1, sy + 1, 78, 78, hash < 7 ? '#202b25' : hash < 16 ? '#1c2822' : '#1a2620');
        rect(sx + 2, sy + 2, 76, 1, '#344036');
        rect(sx + 3, sy + 4, 2, 2, '#4b5548'); rect(sx + 74, sy + 4, 2, 2, '#4b5548');
        rect(sx + 3, sy + 74, 2, 2, '#101912'); rect(sx + 74, sy + 74, 2, 2, '#101912');
        if (hash < 7) {
          rect(sx + 15, sy + 25, 19, 2, '#0f1914'); rect(sx + 32, sy + 27, 2, 10, '#0f1914');
          rect(sx + 33, sy + 35, 10, 2, '#0f1914'); rect(sx + 41, sy + 37, 2, 11, '#0f1914');
          rect(sx + 53, sy + 54, 4, 2, '#465044');
        }
        if (hash === 8 || hash === 19) {
          rect(sx + 18, sy + 38, 42, 16, '#302321'); rect(sx + 27, sy + 30, 25, 30, '#392522');
          rect(sx + 53, sy + 47, 15, 5, '#452723'); rect(sx + 12, sy + 56, 6, 4, '#51302a');
          rect(sx + 45, sy + 26, 4, 5, '#59332b'); rect(sx + 62, sy + 59, 3, 3, '#4b2c27');
        }
        if (hash === 12) {
          rect(sx + 12, sy + 15, 55, 49, '#101914'); rect(sx + 15, sy + 18, 49, 43, '#354138');
          for (let n = 0; n < 6; n++) rect(sx + 18 + n * 8, sy + 21, 4, 37, '#151e19');
          rect(sx + 16, sy + 19, 47, 2, '#556052');
        }
        if (hash === 15) {
          rect(sx + 24, sy + 29, 22, 16, '#777a64'); rect(sx + 26, sy + 31, 18, 12, '#a29d82');
          rect(sx + 29, sy + 34, 11, 1, '#555d50'); rect(sx + 29, sy + 37, 13, 1, '#555d50');
          rect(sx + 29, sy + 40, 8, 1, '#8e5446');
        }
      }
    }
    ctx.save(); ctx.translate(-camera.x, -camera.y);
    rect(0, 0, world.w, 28, '#485248'); rect(0, world.h - 28, world.w, 28, '#485248');
    rect(0, 0, 28, world.h, '#485248'); rect(world.w - 28, 0, 28, world.h, '#485248');
    rect(0, 20, world.w, 8, '#222b25'); rect(0, world.h - 28, world.w, 8, '#222b25');
    for (let x = 70; x < world.w; x += 38) { rect(x, 36, 20, 5, '#8c7042'); rect(x, world.h - 41, 20, 5, '#8c7042'); }
    for (let y = 70; y < world.h; y += 38) { rect(36, y, 5, 20, '#8c7042'); rect(world.w - 41, y, 5, 20, '#8c7042'); }
    for (const [x, y] of [[420, 400], [1510, 380], [470, 1190], [1530, 1130], [2040, 680], [950, 1540]]) {
      rect(x - 67, y - 67, 134, 134, '#161e19');
      rect(x - 62, y - 62, 124, 124, '#50594b');
      rect(x - 56, y - 56, 112, 112, '#27332b');
      rect(x - 45, y - 45, 90, 90, '#35443a');
      rect(x - 40, y - 40, 80, 80, '#1a251e');
      for (let i = -30; i <= 30; i += 15) rect(x + i, y - 34, 5, 68, '#344238');
      rect(x - 54, y - 54, 5, 5, '#a4a48a'); rect(x + 49, y - 54, 5, 5, '#a4a48a');
      rect(x - 54, y + 49, 5, 5, '#a4a48a'); rect(x + 49, y + 49, 5, 5, '#a4a48a');
    }
    for (const [x, y] of [[730, 780], [1740, 720], [880, 1270], [1890, 1390]]) {
      rect(x - 65, y - 43, 130, 86, '#151e18');
      rect(x - 60, y - 38, 120, 76, '#4d574b');
      rect(x - 54, y - 32, 108, 64, '#29372e');
      rect(x - 49, y - 27, 98, 54, '#111c17');
      rect(x - 42, y - 20, 84, 40, '#273b2f');
      rect(x - 39, y - 17, 78, 34, '#1b3025');
      rect(x - 57, y - 35, 4, 70, '#777a63'); rect(x + 53, y - 35, 4, 70, '#777a63');
      rect(x - 32, y - 8, 64, 15, '#364b38');
      rect(x - 20, y - 4, 40, 6, '#52654b');
    }
    ctx.fillStyle = '#596656'; ctx.font = 'bold 24px monospace'; ctx.fillText('SECTOR 13', 1085, 590);
    ctx.font = '11px monospace'; ctx.fillText('BIOHAZARD  /  RESTRICTED ACCESS  /  LEVEL 04', 1010, 608);
    for (let x = 1020; x < 1380; x += 26) rect(x, 620, 14, 4, '#786d42');
    ctx.restore();
  }

  function draw() {
    const s = state, p = s.player;
    const camera = { x: p.x - W / 2 - s.cameraLagX, y: p.y - H / 2 - s.cameraLagY };
    ctx.save();
    if (s.shake) ctx.translate(rand(-s.shake, s.shake), rand(-s.shake, s.shake));
    renderHue = worlds[s.worldIndex].hue;
    drawFloor(camera);
    renderHue = 0;
    ctx.save(); ctx.translate(-Math.round(camera.x), -Math.round(camera.y));
    for (const stain of s.stains) {
      rect(stain.x - stain.radius, stain.y - stain.radius / 2, stain.radius * 2, stain.radius, stain.color);
      rect(stain.x - stain.radius / 2, stain.y - stain.radius, stain.radius, stain.radius * 2, stain.color);
      rect(stain.x - stain.radius * 1.5, stain.y + 3, stain.radius / 2, 4, '#412320');
      rect(stain.x + stain.radius, stain.y - stain.radius, 5, 6, '#502722');
      rect(stain.x + 3, stain.y + stain.radius, 3, stain.radius * .7, '#4b2723');
      for (const fleck of stain.flecks) rect(stain.x + fleck.x, stain.y + fleck.y, fleck.size, fleck.size * .7, stain.color);
    }
    for (const piece of s.remains) {
      rect(piece.x - 2, piece.y + 3, piece.size + 3, 3, '#241512');
      rect(piece.x, piece.y, piece.size, piece.size * .7, piece.color);
      rect(piece.x + 1, piece.y, Math.max(2, piece.size / 2), 2, '#c78d75');
    }
    for (let i = 0; i < 45; i++) {
      const x = ((i * 197 + s.time * (3 + i % 4)) % (W + 80)) + camera.x - 40;
      const y = ((i * 113 + Math.sin(s.time * .5 + i) * 8 + H) % H) + camera.y;
      ctx.globalAlpha = .12 + (i % 3) * .04;
      rect(x, y, i % 4 === 0 ? 2 : 1, i % 4 === 0 ? 2 : 1, '#c8c0a5');
    }
    ctx.globalAlpha = 1;
    for (const kit of s.medkits) {
      if (kit.respawn > 0) continue;
      const bob = Math.sin(s.time * 3 + kit.x) * 2;
      ctx.globalAlpha = .15 + (Math.sin(s.time * 4 + kit.x) + 1) * .035;
      rect(kit.x - 19, kit.y - 17 + bob, 38, 34, '#a2e8ad');
      ctx.globalAlpha = 1;
      rect(kit.x - 14, kit.y + 11, 28, 4, '#101912');
      rect(kit.x - 12, kit.y - 10 + bob, 24, 21, '#203e31');
      rect(kit.x - 10, kit.y - 12 + bob, 20, 20, '#a7cbb0');
      rect(kit.x - 8, kit.y - 10 + bob, 16, 16, '#e1e9cf');
      rect(kit.x - 3, kit.y - 8 + bob, 6, 12, '#a7352c');
      rect(kit.x - 6, kit.y - 5 + bob, 12, 6, '#a7352c');
    }
    for (const drop of s.drops) {
      const bob = Math.sin(drop.phase) * 2;
      if (drop.kind === 'armor') {
        rect(drop.x - 12, drop.y - 12 + bob, 24, 24, '#443723');
        rect(drop.x - 9, drop.y - 9 + bob, 18, 18, '#b3915b');
        rect(drop.x - 6, drop.y - 6 + bob, 12, 12, '#eee0aa');
        rect(drop.x - 2, drop.y - 5 + bob, 4, 10, '#4d624c');
        rect(drop.x - 5, drop.y - 2 + bob, 10, 4, '#4d624c');
      } else {
        rect(drop.x - 6, drop.y - 6 + bob, 12, 12, '#3a5036');
        rect(drop.x - 3, drop.y - 3 + bob, 6, 6, '#c3e89b');
        rect(drop.x - 1, drop.y - 5 + bob, 2, 2, '#efffd5');
      }
    }
    for (const e of s.enemies) {
      renderHue = worlds[s.worldIndex].hue;
      const r = e.radius, wobble = Math.sin(e.phase) * 3;
      rect(e.x - r - 8, e.y + r - 3, r * 2 + 16, 10, 'rgba(0,0,0,.4)');
      const flinch = Math.sin(e.flinch / enemyFlinchDuration * Math.PI);
      const recoil = flinch * (e.type === 'boss' ? 4 : e.type === 'brute' ? 5 : e.type === 'swarmling' ? 4 : 8);
      const recoilX = Math.cos(e.flinchAngle) * recoil, recoilY = Math.sin(e.flinchAngle) * recoil;
      const tilt = flinch * (e.type === 'boss' ? .06 : .16) * (Math.cos(e.flinchAngle) + Math.sin(e.flinchAngle) >= 0 ? 1 : -1);
      const crawling = hasCrawlingLegs(e);
      ctx.save();
      if (crawling) {
        renderHue = 0;
        drawCrawlLegs(e, recoilX, recoilY, tilt);
      }
      if (!crawling && (s.worldIndex === 0 || e.type === 'boss')) {
        ctx.translate(e.x + recoilX, e.y + recoilY);
        ctx.rotate(tilt);
        ctx.translate(-e.x, -e.y);
      }
      if (e.type === 'boss') {
        if (e.attack < .8 && dist(e, p) < 550) {
          for (const a of bossVolleyAngles(e)) {
            const distance = e.radius + 28;
            rect(e.x + Math.cos(a) * distance - 4, e.y + Math.sin(a) * distance - 4, 8, 8, '#d66c4e');
            rect(e.x + Math.cos(a) * distance - 2, e.y + Math.sin(a) * distance - 2, 4, 4, '#ffd1a1');
          }
        }
        drawBoss(e, p);
      } else if (s.worldIndex > 0) {
        renderHue = 0;
        drawWorldEnemy(e, p, recoilX, recoilY, tilt);
      } else if (e.type === 'swarmling') {
        ctx.save(); ctx.translate(Math.round(e.x + recoilX), Math.round(e.y + recoilY)); ctx.rotate(e.heading + tilt);
        rect(-8, -8, 16, 16, '#201413');
        rect(-6, -11, 12, 19, e.hit ? '#f3d9bd' : '#7b453e');
        rect(-4, -9, 8, 16, '#aa7966');
        rect(-6, -3, 12, 9, '#21100f');
        rect(-3, -2, 6, 6, '#773027');
        rect(-5, -3, 2, 4, '#ddc1a0'); rect(3, -3, 2, 4, '#ddc1a0');
        rect(-3, 4, 2, 3, '#ddc1a0'); rect(1, 4, 2, 3, '#ddc1a0');
        rect(-3, -8, 2, 2, '#efdcc1'); rect(2, -7, 2, 2, '#efdcc1');
        rect(-1, 7, 2, 4 + Math.round((Math.sin(e.phase * 2) + 1)), '#9d4237');
        ctx.restore();
      } else if (e.type === 'crawler') {
        ctx.save(); ctx.translate(Math.round(e.x + recoilX), Math.round(e.y + recoilY)); ctx.rotate(e.heading + tilt);
        const jaw = Math.round((Math.sin(e.phase * 1.4) + 1) * 2);
        rect(-17, -15, 34, 29, '#211513');
        rect(-13, -21, 26, 38, e.hit ? '#f3d9bd' : '#6e463e');
        rect(-10, -19, 20, 33, '#a17462');
        rect(-15, -9, 5, 13, '#5d302b'); rect(11, -13, 5, 15, '#4d2925');
        rect(-7, -17, 3, 14, '#d2ac91'); rect(4, -20, 4, 15, '#c39a80');
        rect(-8, -13, 5, 5, '#281514'); rect(4, -14, 6, 5, '#281514');
        rect(-7, -12, 2, 2, '#e8d2b1'); rect(6, -13, 2, 2, '#e8d2b1');
        rect(-10, -5, 20, 18 + jaw, '#260f0f');
        rect(-7, -2, 14, 13 + jaw, '#641f1b');
        rect(-5, 1, 10, 8 + jaw, '#130a0b');
        for (let tooth = -7; tooth <= 6; tooth += 4) {
          rect(tooth, -4, 2, 5 + (tooth + 7) % 3, '#e2c7a5');
          rect(tooth + 1, 9 + jaw, 2, 4, '#cbb092');
        }
        pixelSegment(-10, 3, -16 - jaw, 12, 3, '#a67160');
        pixelSegment(10, 3, 16 + jaw, 10, 3, '#a67160');
        rect(-2, 12 + jaw, 4, 7 + jaw, '#a83d32');
        rect(0, 15 + jaw, 1, 5, '#db8a70');
        ctx.restore();
      } else if (e.type === 'brute') {
        pixelSegment(e.x - 18, e.y - 8, e.x - 38, e.y + 4 + wobble, 12, '#382522');
        pixelSegment(e.x - 38, e.y + 4 + wobble, e.x - 43, e.y + 21 + wobble, 7, '#906052');
        pixelSegment(e.x + 14, e.y - 12, e.x + 32, e.y - 19 - wobble, 14, '#3d2623');
        pixelSegment(e.x + 32, e.y - 19 - wobble, e.x + 43, e.y - 4 - wobble, 8, '#9c6453');
        for (let i = 0; i < 3; i++) {
          pixelSegment(e.x - 43 + i * 4, e.y + 20 + wobble, e.x - 48 + i * 4, e.y + 30 + wobble, 3, '#d3b39a');
          pixelSegment(e.x + 40 + i * 3, e.y - 5 - wobble, e.x + 49 + i * 2, e.y + 3 - wobble, 3, '#d3b39a');
        }
        rect(e.x - 23, e.y - 21, 45, 40, '#382320');
        rect(e.x - 17, e.y - 27, 34, 52, e.hit ? '#f3d9bd' : '#755048');
        rect(e.x - 11, e.y - 23, 24, 40, '#9a7062');
        rect(e.x - 13, e.y - 9, 27, 26, '#321b1a');
        rect(e.x - 9, e.y - 6, 19, 18, '#731f1c');
        for (let tooth = -8; tooth <= 8; tooth += 5) {
          rect(e.x + tooth, e.y - 8, 3, 8, '#dfc7a5');
          rect(e.x + tooth + 1, e.y + 9, 3, 7, '#cbb291');
        }
        for (const [ox, oy] of [[-11,-18],[-3,-22],[5,-17],[11,-13],[-6,-14]]) {
          rect(e.x + ox - 2, e.y + oy - 2, 6, 6, '#2a1b19');
          rect(e.x + ox, e.y + oy, 2, 2, '#f0d7b1');
        }
        rect(e.x + 3, e.y + 16, 4, 12, '#aa493b');
        for (let i = 0; i < 3; i++) {
          pixelSegment(e.x - 19, e.y - 5 + i * 8, e.x - 12, e.y - 1 + i * 8, 3, '#d1ac90');
          pixelSegment(e.x + 18, e.y - 9 + i * 8, e.x + 11, e.y - 4 + i * 8, 3, '#c49b81');
        }
        rect(e.x - 7, e.y - 3, 14, 14, '#1b0c0c');
        rect(e.x - 3, e.y + 3, 6, 11 + Math.round((Math.sin(e.phase) + 1) * 2), '#a63b31');
        rect(e.x - 6, e.y - 3, 2, 5, '#e8d0b1'); rect(e.x + 3, e.y - 3, 2, 5, '#e8d0b1');
        rect(e.x - 19, e.y - 22, 6, 4, '#b38b76'); rect(e.x + 13, e.y - 23, 5, 6, '#c49b81');
        rect(e.x - 36, e.y + 7 + wobble, 4, 10, '#c1937a');
        rect(e.x + 30, e.y - 16 - wobble, 5, 8, '#b68772');
      } else {
        ctx.translate(e.x + recoilX, e.y + recoilY);
        ctx.rotate(e.heading + tilt);
        ctx.translate(-e.x, -e.y);
        rect(e.x - 17, e.y - 15, 34, 30, '#362c27');
        rect(e.x - 12, e.y - 23, 24, 44, e.hit ? '#f3d9bd' : '#8d7964');
        rect(e.x - 9, e.y - 17, 18, 25, '#bba182');
        rect(e.x - 8, e.y - 12, 16, 14, '#3b2521');
        rect(e.x - 6, e.y - 10, 12, 10, '#c4a274');
        rect(e.x - 2, e.y - 10, 4, 10, '#191310');
        rect(e.x, e.y - 9, 2, 3, '#f7d8a4');
        rect(e.x - 8, e.y + 8, 16, 10, '#321b19');
        for (let tooth = -6; tooth <= 5; tooth += 4) rect(e.x + tooth, e.y + 8, 2, 5, '#ddc5a6');
        rect(e.x - 2, e.y + 15, 3, 10, '#a74f39');
        const swelling = e.attack < .8 && dist(e, p) < 480 ? Math.round((.8 - Math.max(0, e.attack)) * 5) : Math.round((Math.sin(e.phase) + 1) * 1.5);
        rect(e.x - 7 - swelling, e.y + 2, 14 + swelling * 2, 13 + swelling, '#47201c');
        rect(e.x - 9 - swelling, e.y + 5, 18 + swelling * 2, 7 + swelling, '#47201c');
        rect(e.x - 5 - swelling, e.y + 4, 10 + swelling * 2, 9 + swelling, '#984638');
        rect(e.x - 7 - swelling, e.y + 7, 14 + swelling * 2, 4 + swelling, '#984638');
        rect(e.x - 3, e.y + 6, 7, 6 + swelling, '#c7775b');
        rect(e.x - 3, e.y + 8, 2, 2, '#e2af88'); rect(e.x + 5, e.y + 10, 2, 3, '#5d2520');
        pixelSegment(e.x - 7, e.y - 12, e.x - 12, e.y - 3, 2, '#694338');
        pixelSegment(e.x + 6, e.y - 13, e.x + 12, e.y - 4, 2, '#694338');
        rect(e.x - 3, e.y - 9, 6, 10, '#221310');
        rect(e.x - 1, e.y - 8, 2, 5, '#e2ba90');
      }
      ctx.restore();
      renderHue = 0;
      if (e.type !== 'boss' && e.hp < e.maxHp) { rect(e.x - r, e.y - r - 9, r * 2, 3, '#4b3833'); rect(e.x - r, e.y - r - 9, r * 2 * e.hp / e.maxHp, 3, '#da8b70'); }
    }
    for (const b of s.bullets) {
      rect(b.x - b.vx * .018, b.y - b.vy * .018, 7, 4, '#8e9162');
      rect(b.x - 3, b.y - 2, 7, 4, '#f7e6ac');
    }
    for (const b of s.hostile) { rect(b.x - 6, b.y - 6, 12, 12, '#65543e'); rect(b.x - 3, b.y - 3, 6, 6, '#e2ad76'); }
    for (const part of s.particles) {
      ctx.globalAlpha = part.kind === 'dust' ? Math.min(.38, part.life / part.max * .5) : Math.min(1, part.life * 4);
      if (part.kind === 'gore') {
        rect(part.x, part.y, part.size, 2, '#271714');
        rect(part.x, part.y - Math.max(0, part.height), part.size, part.size * .75, part.color);
        rect(part.x + 1, part.y - Math.max(0, part.height), Math.max(2, part.size / 2), 2, '#e2b69a');
      } else {
        if (part.kind === 'blood' || part.kind === 'spark') {
          rect(part.x - part.vx * .025, part.y - part.vy * .025, Math.max(2, part.size * .6), Math.max(2, part.size * .6), part.color);
        }
        rect(part.x, part.y, part.size, part.size, part.color);
      }
    }
    ctx.globalAlpha = 1;
    for (const blade of orbitPositions(p.kunai, 54, s.time * 3.2)) {
      ctx.save(); ctx.translate(Math.round(blade.x), Math.round(blade.y)); ctx.rotate(blade.angle);
      rect(-10, -2, 7, 4, '#795e4c');
      rect(-5, -4, 8, 8, '#454b45');
      rect(1, -3, 11, 6, '#bac6b2');
      rect(5, -2, 10, 4, '#e8ead5');
      rect(13, -1, 5, 2, '#ffffff');
      rect(-7, -1, 4, 2, '#d39974');
      ctx.restore();
    }
    for (const shield of activeShields()) {
      ctx.save(); ctx.translate(Math.round(shield.x), Math.round(shield.y)); ctx.rotate(shield.angle);
      rect(-5, -14, 9, 28, '#42665f');
      rect(-3, -12, 7, 24, '#8fc6b4');
      rect(1, -9, 4, 18, '#d2f3d8');
      rect(-7, -8, 3, 16, '#456b61');
      ctx.restore();
    }
    if (p.abilityPulse > 0) {
      ctx.save();
      ctx.globalAlpha = p.abilityPulse / .4 * .8;
      ctx.strokeStyle = s.agentIndex === 2 ? '#e2a8d7' : '#a9e3da';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, (s.agentIndex === 0 ? 170 : 55) * (1 - p.abilityPulse / .4), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.save(); ctx.translate(Math.round(p.x), Math.round(p.y)); ctx.rotate(p.angle + Math.PI / 2);
    const step = p.moving ? Math.round(Math.sin(p.stride) * 4) : 0;
    const flashing = p.invuln > 0 && Math.floor(p.invuln * 15) % 2;
    const mutations = Object.values(s.mods).reduce((total, count) => total + count, 0);
    const mutationStage = mutations >= 10 ? 4 : mutations >= 6 ? 3 : mutations >= 3 ? 2 : mutations >= 1 ? 1 : 0;
    const twitch = Math.round(Math.sin(s.time * 4) * 3);
    if (mutationStage >= 1) {
      rect(-22, -5, 13, 16, '#54413b');
      rect(-21, -8, 10, 15, '#9b7162');
      rect(-24, -2, 8, 9, '#bd9480');
    }
    if (mutationStage >= 2) {
      pixelSegment(-17, 7, -27, 15 + twitch, 7, '#674840');
      pixelSegment(-27, 15 + twitch, -31, 25 - twitch, 5, '#a97d6b');
      pixelSegment(-31, 25 - twitch, -36, 29 - twitch, 2, '#dac3a5');
      rect(10, 10, 10, 13, '#73534a');
      rect(15, 13, 5, 9, '#bf9680');
    }
    if (mutationStage >= 3) {
      for (const [x, height] of [[-19, 12], [-14, 17], [-8, 10]]) {
        pixelSegment(x, -10, x - 5, -10 - height, 5, '#806054');
        pixelSegment(x - 5, -10 - height, x - 7, -15 - height, 2, '#dec5a6');
      }
      pixelSegment(14, 15, 23, 24 - twitch, 6, '#735148');
      pixelSegment(23, 24 - twitch, 29, 21 + twitch, 3, '#c19c84');
    }
    if (mutationStage >= 4) {
      pixelSegment(-20, 4, -35, -1 + twitch, 7, '#60443e');
      pixelSegment(-35, -1 + twitch, -42, -13 + twitch, 5, '#a87c6c');
      pixelSegment(-42, -13 + twitch, -36, -21 + twitch, 3, '#d7b79d');
      pixelSegment(-17, 16, -24, 29 - twitch, 5, '#9d7062');
      pixelSegment(-24, 29 - twitch, -17, 35 - twitch, 3, '#d2ad98');
    }
    rect(-16, 10, 32, 13, '#101713');
    for (const [side, offset] of [[-1, step], [1, -step]]) {
      const x = side < 0 ? -11 : 3;
      rect(x - 1, 8 + offset, 9, 14, '#161e1a');
      rect(x, 9 + offset, 7, 10, '#4a5a4d');
      rect(x + 1, 10 + offset, 2, 7, '#768477');
      rect(x - 1, 17 + offset, 9, 7, '#202a24');
      rect(x, 18 + offset, 7, 3, '#657162');
      rect(x - 1, 22 + offset, 9, 2, '#111913');
    }
    rect(-14, -4, 28, 22, '#151e19');
    rect(-12, -7, 24, 23, '#3c4d40');
    rect(-10, -5, 20, 20, flashing ? '#e5d7bc' : '#6e806d');
    rect(-8, 3, 16, 10, '#293b30');
    rect(-6, 4, 12, 7, '#53695a');
    rect(-5, 5, 10, 2, '#9aab93');
    rect(-3, 9, 6, 2, '#27382d');
    rect(-13, 10, 26, 4, '#202c24');
    rect(-11, 11, 5, 4, '#85917b'); rect(6, 11, 5, 4, '#85917b');
    rect(-2, 11, 4, 3, '#b9b29a');
    rect(-18, -5, 7, 16, '#24352a'); rect(11, -5, 7, 16, '#24352a');
    rect(-17, -4, 5, 8, '#8a9a82'); rect(12, -4, 5, 8, '#8a9a82');
    rect(-16, -3, 3, 2, '#c5c6a9'); rect(13, -3, 3, 2, '#c5c6a9');
    rect(-18, 4, 6, 6, '#526b57'); rect(12, 4, 6, 6, '#526b57');
    rect(-17, 8, 5, 5, '#222e25'); rect(12, 8, 5, 5, '#222e25');
    rect(-8, -22, 16, 2, '#26342a');
    rect(-12, -20, 24, 4, '#26342a');
    rect(-14, -16, 28, 12, '#26342a');
    rect(-12, -4, 24, 5, '#26342a');
    rect(-8, 1, 16, 2, '#26342a');
    rect(-8, -20, 16, 2, '#98a895');
    rect(-11, -18, 22, 4, '#879a87');
    rect(-12, -14, 24, 9, flashing ? '#e5d7bc' : '#718774');
    rect(-10, -5, 20, 4, '#617764');
    rect(-7, -1, 14, 2, '#536b59');
    rect(-7, -17, 14, 3, '#adbaa6');
    rect(-9, -13, 3, 6, '#98ac98'); rect(6, -13, 3, 6, '#566e5c');
    rect(-4, -15, 8, 10, '#879c88');
    rect(-3, -13, 6, 7, '#9cad98');
    rect(-3, -22, 6, 4, '#202d25');
    rect(-2, -21, 4, 2, '#536a59');
    rect(-5, -3, 10, 2, '#344c3e');
    if (s.agentIndex === 1) {
      rect(-14, -5, 5, 17, '#708d98'); rect(9, -5, 5, 17, '#708d98');
      rect(-8, -18, 16, 3, '#c2d5ce'); rect(-7, 5, 14, 3, '#98b7bf');
    } else if (s.agentIndex === 2) {
      rect(-12, -16, 3, 12, '#a479a4'); rect(9, -16, 3, 12, '#a479a4');
      rect(-6, -19, 12, 3, '#dfbed2'); rect(-6, 5, 12, 3, '#b88bb0');
    }
    if (mutationStage > 0) {
      rect(-18, -3, 6, 11, '#b58a78');
      rect(-17, -2, 3, 7, '#d2a892');
      if (mutationStage >= 2) {
        rect(-12, 0, 5, 12, '#865f55');
        rect(-11, 3, 3, 5, '#d4a591');
      }
      if (mutationStage >= 3) {
        rect(8, 7, 5, 9, '#a77b69');
        rect(9, 8, 2, 4, '#e2b9a2');
      }
      rect(-4, 3, 8, 8, '#173e39');
      rect(-1, 4, 2, 6, '#a3f4db');
      rect(-3, 6, 6, 2, '#a3f4db');
      rect(-8, -14, 16, 2, '#8cebd6');
    }
    rect(10, -25, 7, 25, '#17231c');
    rect(11, -26, 5, 21, '#687a6b');
    rect(12, -28, 3, 17, '#aab6a3');
    rect(10, -12, 8, 5, '#26352b');
    rect(12, -10, 4, 5, '#a59880');
    rect(12, -29, 3, 2, '#d8d2b2');
    ctx.restore();
    for (const text of s.texts) {
      ctx.globalAlpha = Math.min(1, text.life * 2);
      ctx.fillStyle = '#d7f0cc';
      ctx.font = 'bold 15px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(text.text, text.x, text.y);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'start';
    ctx.restore();
    const gradient = ctx.createRadialGradient(W / 2, H / 2, 80, W / 2, H / 2, Math.max(W, H) * .68);
    gradient.addColorStop(0, 'rgba(0,0,0,0)'); gradient.addColorStop(.55, 'rgba(2,7,4,.28)'); gradient.addColorStop(1, 'rgba(0,3,1,.85)');
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, W, H);
    if (s.threat > .01) {
      const dangerGlow = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * .25, W / 2, H / 2, Math.max(W, H) * .65);
      dangerGlow.addColorStop(0, 'rgba(80,0,0,0)');
      dangerGlow.addColorStop(1, `rgba(140,12,8,${s.threat * (.12 + (Math.sin(s.time * 8) + 1) * .025)})`);
      ctx.fillStyle = dangerGlow; ctx.fillRect(0, 0, W, H);
    }
    const pulse = .035 + (Math.sin(s.time * 2.2) + 1) * .018;
    const alarm = ctx.createRadialGradient(W * .12, H * .14, 5, W * .12, H * .14, 350);
    alarm.addColorStop(0, `rgba(204,45,24,${pulse * 2})`); alarm.addColorStop(1, 'rgba(120,12,4,0)');
    ctx.fillStyle = alarm; ctx.fillRect(0, 0, W, H);
    if (s.flash > 0) { ctx.fillStyle = `rgba(190,65,46,${s.flash * .35})`; ctx.fillRect(0, 0, W, H); }
    if (s.blinkFlash > 0) { ctx.fillStyle = `rgba(165,240,207,${s.blinkFlash * .7})`; ctx.fillRect(0, 0, W, H); }
    ctx.restore();
  }

  function frame(timestamp) {
    const dt = Math.min((timestamp - (lastTime || timestamp)) / 1000, .033);
    lastTime = timestamp;
    if (state.mode === 'playing') update(dt);
    updateSwarmSound(dt);
    if (gameAudio.clips) {
      const death = gameAudio.clips.playerDeath[0];
      if (!death.paused) death.volume = .8 * Math.min(1, death.currentTime / .45);
    }
    draw();
    requestAnimationFrame(frame);
  }

  function start() {
    initializeAudio();
    reset();
    state.mode = 'playing';
    startAmbience();
    startMusic();
    $('overlay').classList.add('hidden');
  }
  $('startButton').addEventListener('click', start);
  $('restartButton').addEventListener('click', start);
  $('dossierButton').addEventListener('click', () => { renderDossier(); showScreen('dossierScreen'); $('dossierTitle').focus(); });
  $('dossierBack').addEventListener('click', () => { showScreen('startScreen'); $('dossierButton').focus(); });
  $('armoryButton').addEventListener('click', () => { renderArmory(); showScreen('armoryScreen'); $('armoryTitle').focus(); });
  $('armoryBack').addEventListener('click', () => { showScreen('startScreen'); $('armoryButton').focus(); });
  function toggleSound() {
    gameAudio.enabled = !gameAudio.enabled;
    if (gameAudio.enabled) { gameAudio.swarmBlocked = false; initializeAudio(); }
    if (gameAudio.master) gameAudio.master.gain.value = gameAudio.enabled ? .35 : 0;
    if (gameAudio.clips) Object.values(gameAudio.clips).flat().forEach(clip => { clip.muted = !gameAudio.enabled; });
    if (gameAudio.enabled) startMusic();
    else pauseMusic();
    if (gameAudio.enabled && state.mode !== 'start') startAmbience();
    updateAudioStatus();
  }
  $('loadoutButton').addEventListener('click', () => {
    if (gameAudio.clips) gameAudio.clips.ambience[0].pause();
    pauseMusic();
    reset();
    showScreen('startScreen');
  });
  document.querySelectorAll('.weapon-option').forEach(button => {
    button.addEventListener('click', () => {
      selectedWeapon = button.dataset.weapon;
      document.querySelectorAll('.weapon-option').forEach(option => {
        const selected = option === button;
        option.classList.toggle('selected', selected);
        option.setAttribute('aria-pressed', String(selected));
      });
    });
  });
  window.addEventListener('keydown', event => {
    const key = event.key.toLowerCase();
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key) || (key === ' ' && event.target.tagName !== 'BUTTON')) event.preventDefault();
    keys.add(key);
    if (key === 'm' && !event.repeat) toggleSound();
    if (key === 'e' && !event.repeat && state.mode === 'playing') activateAbility();
    if ((key === ' ' || key === 'q') && !event.repeat && state.mode === 'playing') {
      const p = state.player;
      if ((key === ' ' && p.dashCooldown > 0) || (key === 'q' && p.blinkCooldown > 0)) return;
      let dx = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0);
      let dy = (keys.has('s') || keys.has('arrowdown') ? 1 : 0) - (keys.has('w') || keys.has('arrowup') ? 1 : 0);
      const length = Math.hypot(dx, dy);
      if (!length) { dx = Math.cos(p.angle); dy = Math.sin(p.angle); }
      else { dx /= length; dy /= length; }
      if (key === ' ') {
        playSound('dash');
        p.dashX = dx; p.dashY = dy; p.dashTime = .16; p.dashCooldown = p.dashMax;
        p.vx = 0; p.vy = 0;
        particles(p.x, p.y, '#b9d1a6', 10, 90, 4);
      } else {
        const x = clamp(p.x + dx * 280, 28, world.w - 28), y = clamp(p.y + dy * 280, 28, world.h - 28);
        if (Math.hypot(x - p.x, y - p.y) < 2) return;
        playSound('blink');
        for (let i = 0; i <= 5; i++) particles(p.x + (x - p.x) * i / 5, p.y + (y - p.y) * i / 5, '#a9d8bd', 5, 65, 4);
        state.cameraLagX = clamp(state.cameraLagX + x - p.x, -Math.max(0, W / 2 - 30), Math.max(0, W / 2 - 30));
        state.cameraLagY = clamp(state.cameraLagY + y - p.y, -Math.max(0, H / 2 - 30), Math.max(0, H / 2 - 30));
        p.x = x; p.y = y; p.dashTime = 0; p.invuln = Math.max(p.invuln, .3); p.blinkCooldown = p.blinkMax;
        p.vx = 0; p.vy = 0;
        state.blinkFlash = .18;
        state.texts.push({ x: p.x, y: p.y - 30, text: 'PHASE SHIFT', life: .8 });
        burst(p.x, p.y, 'dust', 12);
        state.shake = Math.max(state.shake, 3);
      }
    }
  });
  window.addEventListener('keyup', event => keys.delete(event.key.toLowerCase()));
  window.addEventListener('blur', () => { keys.clear(); mouse.firing = false; mouse.queued = false; });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && gameAudio.clips) {
      gameAudio.clips.swarm[0].pause();
      gameAudio.swarmVolume = 0;
      pauseMusic();
    }
    if (!document.hidden) startMusic();
    if (document.hidden) { mouse.firing = false; mouse.queued = false; }
  });
  function aimAtPointer(event) {
    const bounds = canvas.getBoundingClientRect();
    mouse.x = (event.clientX - bounds.left) / bounds.width * W;
    mouse.y = (event.clientY - bounds.top) / bounds.height * H;
    mouse.active = true;
  }
  canvas.addEventListener('pointermove', aimAtPointer);
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || state.mode !== 'playing') return;
    aimAtPointer(event);
    mouse.firing = true;
    mouse.queued = true;
    event.preventDefault();
  });
  window.addEventListener('pointerup', event => { if (event.button === 0) mouse.firing = false; });
  window.addEventListener('pointercancel', () => { mouse.firing = false; mouse.queued = false; });
  canvas.addEventListener('pointerleave', () => { mouse.active = false; mouse.firing = false; mouse.queued = false; });
  loadProgress();
  renderDossier();
  reset();
  showScreen('startScreen');
  requestAnimationFrame(frame);
})();
