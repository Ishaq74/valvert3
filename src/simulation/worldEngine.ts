import { soundEngine } from '../engine/audio';
import type { BuiltInterior } from '../engine/interiors';
import type { WorldData } from '../engine/worldData';
import type {
  ActiveDialogue,
  GameState,
  IncomingCallState,
  InteractionTarget,
  ProtagonistId,
  SceneId,
  SeasonId,
  UiMode,
} from '../types/game';
import { formatPhoneClock, PHONE_REPLY_OPTIONS, PROTAGONISTS } from './storyData';
import { advanceWorldTime } from './time';

interface NpcTravelState {
  patrolIndex: number;
  path: number[];
  cursor: number;
}

export interface EngineCallbacks {
  onSubtitle: (text: string, durationMs?: number) => void;
  onDialogue: (dlg: ActiveDialogue | null) => void;
  onModeChange: (mode: UiMode) => void;
  onSceneTransition: (targetScene: SceneId, applyFn: () => void) => void;
}

export class NarrativeWorldEngine {
  public state: GameState;
  private world: WorldData;
  private interiors: Record<'apartment' | 'classroom' | 'claireHome', BuiltInterior>;
  private cb: EngineCallbacks;
  private nextRingBeepAt = 0;
  private callElapsedMs = 0;
  private lastCallId: string | null = null;
  private lastNotifiedMinute = -1;
  private lastUiNotifyMs = 0;
  private rngState = 1;
  private messageSeq = 0;
  private npcTravel = new Map<string, NpcTravelState>();
  private uiMode: UiMode = 'menu';
  private listeners = new Set<() => void>();
  private revision = 0;

  constructor(
    initialState: GameState,
    world: WorldData,
    interiors: Record<'apartment' | 'classroom' | 'claireHome', BuiltInterior>,
    callbacks: EngineCallbacks,
  ) {
    this.state = initialState;
    if (!this.state.season) this.state.season = 'autumn';
    this.rngState = (this.state.rngSeed || 1) >>> 0;
    this.world = world;
    this.interiors = interiors;
    this.cb = callbacks;
    this.lastNotifiedMinute = Math.floor(initialState.worldTimeSec / 60);
  }

  /** Abonnement minimal : React re-rend quand la révision change, sans tick forcé. */
  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getRevision(): number {
    return this.revision;
  }

  /** PRNG xorshift32 : même graine + mêmes actions = même scénario. */
  private rand(): number {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 4294967296;
  }

  private notify(): void {
    this.state.rngSeed = this.rngState;
    this.revision += 1;
    this.listeners.forEach((listener) => listener());
  }

  /** Le mode reste possédé par App ; le moteur en reçoit seulement une copie. */
  public setUiMode(mode: UiMode): void {
    this.uiMode = mode;
  }

  public replaceState(nextState: GameState): void {
    this.state = { ...nextState, incomingCall: nextState.incomingCall ?? null };
    this.npcTravel.clear();
    if (!this.state.season) this.state.season = 'autumn';
    this.rngState = (this.state.rngSeed || 1) >>> 0;
    Object.values(this.state.npcs).forEach((npc) => {
      npc.talking = false;
    });
    this.lastNotifiedMinute = Math.floor(nextState.worldTimeSec / 60);
    this.cb.onDialogue(null);
    soundEngine.setScene(this.getActivePose().scene);
    if (this.state.incomingCall) {
      if (this.callElapsed() >= this.state.incomingCall.durationSec) {
        this.resolveIncomingCall('missed');
        return;
      }
      this.nextRingBeepAt = performance.now();
    }
    this.notify();
  }

  public getActivePose() {
    return this.state.characters[this.state.activeProtagonist];
  }

  public getSeason(): SeasonId {
    return this.state.season ?? 'autumn';
  }

  public setSeason(season: SeasonId): void {
    this.state.season = season;
    this.notify();
  }

  public setWorldTimeMinutes(minutes: number): void {
    const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
    this.state.worldTimeSec = wrapped * 60;
    this.lastNotifiedMinute = wrapped;
    this.evaluateWorldEvents();
    this.notify();
  }

  public teleportActive(scene: SceneId, x: number, z: number, yaw?: number): void {
    const pose = this.getActivePose();
    const sceneChanged = pose.scene !== scene;
    pose.scene = scene;
    pose.x = x;
    pose.z = z;
    if (yaw !== undefined) pose.yaw = yaw;
    pose.seatedId = null;
    pose.crouched = false;
    if (sceneChanged) {
      soundEngine.setScene(scene);
    }
    this.notify();
  }

  public getIncomingCall(): IncomingCallState | null {
    return this.state.incomingCall ?? null;
  }

  /** Temps écoulé depuis le début de la sonnerie, même quand l'horloge est bloquée. */
  private callElapsed(): number {
    return this.callElapsedMs / 1000;
  }

  private updateGarnierHeardCall(call: IncomingCallState): void {
    if (call.targetProtagonist !== 'karim' || this.state.facts.garnierHeardCall) return;
    const karim = this.state.characters.karim;
    const garnier = this.state.npcs.garnier;
    if (karim.scene !== 'exterior' || !garnier || garnier.scene !== 'exterior') return;
    if (Math.hypot(garnier.x - karim.x, garnier.z - karim.z) < 14) {
      this.state.facts.garnierHeardCall = true;
    }
  }

  public stepSimulation(dt: number, paused: boolean, timeScale = 12, timePaused = false): void {
    if (paused) return;
    if (!timePaused) {
      // Le récit se déroule sur une soirée : on s'arrête à 23 h 59 plutôt que de
      // reboucler minuit en laissant les événements journaliers désactivés.
      this.state.worldTimeSec = advanceWorldTime(this.state.worldTimeSec, dt * timeScale);
      const currentMinute = Math.floor(this.state.worldTimeSec / 60);
      if (currentMinute !== this.lastNotifiedMinute) {
        const nowMs = performance.now();
        if (nowMs - this.lastUiNotifyMs >= 160) {
          this.lastNotifiedMinute = currentMinute;
          this.lastUiNotifyMs = nowMs;
          this.notify();
        }
      }
    }
    this.stepNpcs(dt);
    this.evaluateWorldEvents();

    const call = this.state.incomingCall;
    if (call?.id !== this.lastCallId) {
      this.lastCallId = call?.id ?? null;
      this.callElapsedMs = call
        ? ((this.state.worldTimeSec - call.startedAtWorldSec + 86400) % 86400) * 1000
        : 0;
    }
    if (call) {
      const worldElapsedMs = ((this.state.worldTimeSec - call.startedAtWorldSec + 86400) % 86400) * 1000;
      if (worldElapsedMs > this.callElapsedMs + 1500) this.callElapsedMs = worldElapsedMs;
      this.callElapsedMs += dt * (timePaused ? 0 : timeScale) * 1000;
      this.updateGarnierHeardCall(call);
      const now = performance.now();
      if (this.callElapsed() >= call.durationSec) {
        this.resolveIncomingCall('missed');
      } else if (now > this.nextRingBeepAt) {
        const phone = this.state.phones[call.targetProtagonist];
        if (!phone.silentMode) {
          soundEngine.playRingBeep();
          setTimeout(() => soundEngine.playRingBeep(), 220);
        }
        this.nextRingBeepAt = now + 1500;
      }
    }
  }

  private stepNpcs(dt: number): void {
    // Les PNJ d'Annecy suivent les polylignes piétonnes réelles (graphe A*).
    // L'ancien monde conserve son comportement de transition si aucun graphe
    // de navigation n'est fourni par WorldData.
    const npcList = Object.values(this.state.npcs);
    for (const npc of npcList) {
      if (npc.scene !== 'exterior' || npc.talking) continue;
      if (npc.wait > 0) {
        npc.wait = Math.max(0, npc.wait - dt);
        continue;
      }

      const patrol = this.world.npcPatrols?.[npc.id];
      if (patrol?.length && this.world.findPath && this.world.waypoints.length) {
        let travel = this.npcTravel.get(npc.id);
        if (!travel) {
          travel = { patrolIndex: 0, path: [], cursor: 0 };
          this.npcTravel.set(npc.id, travel);
        }

        const destination = patrol[travel.patrolIndex % patrol.length];
        if (!travel.path.length) {
          travel.path = this.world.findPath([npc.x, npc.z], destination);
          travel.cursor = travel.path.length > 1 ? 1 : 0;
          if (!travel.path.length) {
            npc.wait = 2;
            travel.patrolIndex = (travel.patrolIndex + 1) % patrol.length;
            continue;
          }
          if (travel.path.length === 1 && Math.hypot(npc.x - destination[0], npc.z - destination[1]) < 0.8) {
            npc.wait = npc.id === 'garnier' ? 1.5 + this.rand() * 2.5 : 5 + this.rand() * 5;
            travel.patrolIndex = (travel.patrolIndex + 1) % patrol.length;
            travel.path = [];
            continue;
          }
        }

        let moved = false;
        while (travel.cursor < travel.path.length) {
          const waypoint = this.world.waypoints[travel.path[travel.cursor]];
          if (!waypoint) {
            travel.path = [];
            break;
          }
          const dx = waypoint[0] - npc.x;
          const dz = waypoint[1] - npc.z;
          const distance = Math.hypot(dx, dz);
          if (distance < 0.38) {
            npc.x = waypoint[0];
            npc.z = waypoint[1];
            travel.cursor++;
            continue;
          }

          const speed = npc.id === 'garnier' ? 1.32 : npc.id === 'marc' ? 1.18 : 1.24;
          const step = Math.min(distance, speed * Math.min(0.05, dt));
          const steps = Math.max(1, Math.ceil(step / 0.22));
          let blocked = false;
          for (let part = 1; part <= steps; part++) {
            const t = part / steps;
            const nextX = npc.x + (dx / distance) * step * t;
            const nextZ = npc.z + (dz / distance) * step * t;
            if (this.world.isBlocked(nextX, nextZ)) {
              blocked = true;
              break;
            }
          }
          if (blocked) {
            // Le réseau peut contenir un segment inaccessible à pied (par
            // exemple une voie longeant un mur ou une rive) : replanifie depuis
            // la position réellement atteinte au lieu de traverser l'obstacle.
            travel.path = [];
            npc.wait = 0.35;
            break;
          }

          npc.x += (dx / distance) * step;
          npc.z += (dz / distance) * step;
          npc.yaw = Math.atan2(dx, dz);
          moved = true;
          if (step >= distance - 0.02) {
            npc.x = waypoint[0];
            npc.z = waypoint[1];
            travel.cursor++;
          }
          break;
        }

        if (travel.path.length && travel.cursor >= travel.path.length) {
          const remaining = Math.hypot(npc.x - destination[0], npc.z - destination[1]);
          if (remaining < 2.2) {
            npc.wait = npc.id === 'garnier' ? 1.8 + this.rand() * 2.4 : 5 + this.rand() * 6;
            travel.patrolIndex = (travel.patrolIndex + 1) % patrol.length;
          }
          travel.path = [];
          travel.cursor = 0;
        }
        if (!moved && travel.path.length === 0 && npc.wait <= 0) npc.wait = 0.3;
        continue;
      }

      // Compatibilité pour les scènes de test et les anciennes cartes qui
      // n'ont pas encore un graphe piéton géographique.
      const wp = this.world.waypoints[npc.wpIdx];
      if (!wp) continue;
      const dx = wp[0] - npc.x;
      const dz = wp[1] - npc.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.45) {
        npc.wait = npc.id === 'garnier' ? 1.5 + this.rand() * 2.5 : 6 + this.rand() * 6;
        const adj = this.world.adj[npc.wpIdx] || [];
        if (adj.length) npc.wpIdx = adj[(this.rand() * adj.length) | 0];
      } else {
        const speed = npc.id === 'garnier' ? 1.35 : 1.15;
        const step = Math.min(dist, speed * Math.min(0.05, dt));
        const nextX = npc.x + (dx / dist) * step;
        const nextZ = npc.z + (dz / dist) * step;
        if (!this.world.isBlocked(nextX, nextZ)) {
          npc.x = nextX;
          npc.z = nextZ;
          npc.yaw = Math.atan2(dx, dz);
        } else {
          npc.wait = 0.6;
        }
      }
    }
  }

  private evaluateWorldEvents(): void {
    const t = this.state.worldTimeSec;
    const done = this.state.doneEvents;
    const active = this.state.activeProtagonist;

    // 19:00 (68400s) : Appel de Nadia (Maman) à Karim
    if (!done.karimCall1900 && t >= 68400) {
      if (active === 'karim') {
        this.startIncomingCall('karim', 'Maman', 'Appel entrant · Maison');
      } else {
        // Si le joueur incarne Claire ou Rachid à 19h00, Karim gère l'appel de manière crédible en arrière-plan
        this.state.facts.karimCallStatus = 'answered';
        this.state.facts.karimPromise = 'soon';
        this.state.phones.karim.calls.unshift({
          id: 'c-k-1900',
          contactName: 'Maman',
          contactId: 'maman',
          time: '19:00',
          direction: 'incoming',
          status: 'answered',
          note: 'A promis de rentrer d’ici un quart d’heure.',
        });
      }
      done.karimCall1900 = true;
      this.notify();
    }

    // 19:10 (69000s) : SMS de relance de Maman si Karim a manqué ou refusé l'appel
    if (
      !done.karimSms1910 &&
      t >= 69000 &&
      (this.state.facts.karimCallStatus === 'missed' || this.state.facts.karimCallStatus === 'refused')
    ) {
      this.pushSms(
        'karim',
        'maman',
        'Maman',
        'Tu as vu mon appel ? Rappelle-moi ou dis-moi à quelle heure tu rentres.',
        'karim_maman_missed',
      );
      done.karimSms1910 = true;
    }

    // 19:30 (70200s) : SMS de Papa à Karim selon sa promesse
    if (!done.karimSms1930 && t >= 70200 && this.state.facts.karimCallStatus) {
      const text =
        this.state.facts.karimPromise === 'soon'
          ? 'On t’attend pour passer à table.'
          : this.state.facts.karimPromise === 'later'
            ? 'Ta mère m’a dit que tu prenais l’air. On garde ton assiette au chaud.'
            : 'Ta mère s’inquiète : elle n’a pas eu de réponse de ta part. Tout va bien ?';
      this.pushSms(
        'karim',
        'papa',
        'Papa',
        text,
        this.state.facts.karimPromise ? undefined : 'karim_papa_check',
      );
      done.karimSms1930 = true;
    }

    // 19:15 (69300s) : SMS à Claire si elle est encore en classe tard.
    // Le flag n'est posé que si la condition est remplie : on réessaie plus tard.
    if (!done.profSms1915 && t >= 69300 && this.state.characters.prof.scene === 'classroom') {
      this.pushSms(
        'prof',
        'marc',
        'Marc (Collègue)',
        'Les lumières du Bâtiment B restent allumées, ne t’éternise pas trop ce soir.',
      );
      done.profSms1915 = true;
    }
  }

  private pushSms(
    protagonist: ProtagonistId,
    contactId: string,
    from: string,
    text: string,
    replyKind?: string,
  ): void {
    const phone = this.state.phones[protagonist];
    phone.messages.push({
      id: `sms-${Math.floor(this.state.worldTimeSec)}-${this.messageSeq++}`,
      from,
      contactId,
      time: formatPhoneClock(this.state.worldTimeSec),
      text,
      incoming: true,
      replyKind,
      repliedText: null,
    });
    const visible = this.state.activeProtagonist === protagonist;
    // Un message reçu alors que le téléphone est ouvert ne doit pas créer de badge fantôme.
    if (!visible || this.uiMode !== 'phone') {
      phone.unreadCount += 1;
    }
    if (visible && this.uiMode !== 'phone') {
      if (!phone.silentMode) soundEngine.playSmsChime();
      this.cb.onSubtitle(`Nouveau message de ${from}.`);
    }
    this.notify();
  }

  private startIncomingCall(targetProtagonist: ProtagonistId, callerName: string, callerLabel: string): void {
    const now = performance.now();
    this.state.incomingCall = {
      id: `ring-${Math.floor(this.state.worldTimeSec)}-${this.messageSeq++}`,
      targetProtagonist,
      callerName,
      callerLabel,
      startedAtWorldSec: this.state.worldTimeSec,
      durationSec: 180, // 15 s réelles à la vitesse par défaut (×12)
    };
    this.nextRingBeepAt = now;
    this.notify();
  }

  public resolveIncomingCall(outcome: 'answered' | 'missed' | 'refused'): void {
    const call = this.state.incomingCall;
    if (!call) return;
    const target = call.targetProtagonist;
    const callerName = call.callerName;
    this.state.incomingCall = null;

    if (target === 'karim') {
      this.state.facts.karimCallStatus = outcome;
      this.state.phones.karim.calls.unshift({
        id: `call-${Math.floor(this.state.worldTimeSec)}-${this.messageSeq++}`,
        contactName: callerName,
        contactId: 'maman',
        time: formatPhoneClock(this.state.worldTimeSec),
        direction: 'incoming',
        status: outcome,
      });

      if (outcome === 'answered') {
        this.openDialogue({
          speaker: 'Maman',
          speakerRole: 'Au téléphone',
          text: 'Karim ? Tu rentres bientôt ? Ton père est revenu de sa tournée et a préparé le dîner.',
          choices: [
            {
              label: 'J’arrive dans un quart d’heure.',
              action: () => {
                this.state.facts.karimPromise = 'soon';
                this.openDialogue({
                  speaker: 'Maman',
                  speakerRole: 'Au téléphone',
                  text: 'D’accord, fais attention en traversant vers l’immeuble. À tout de suite.',
                  choices: [{ label: 'Raccrocher', action: () => this.closeDialogue() }],
                });
              },
            },
            {
              label: 'J’ai besoin de marcher un peu, je rentre plus tard.',
              action: () => {
                this.state.facts.karimPromise = 'later';
                this.openDialogue({
                  speaker: 'Maman',
                  speakerRole: 'Au téléphone',
                  text: 'Je comprends… Écris-moi si quelque chose ne va pas. On garde ton assiette.',
                  choices: [{ label: 'Raccrocher', action: () => this.closeDialogue() }],
                });
              },
            },
          ],
        });
      } else {
        this.cb.onSubtitle(
          outcome === 'refused' ? 'Vous avez refusé l’appel.' : 'Le téléphone cesse de sonner.',
        );
      }
    }
    this.notify();
  }

  /** Raccourci clavier : répond au dernier SMS en attente du protagoniste actif. */
  public replyToPendingSms(optionIndex: number): void {
    const phone = this.state.phones[this.state.activeProtagonist];
    const pending = [...phone.messages].reverse().find((m) => m.replyKind && !m.repliedText);
    if (pending) this.replyToSms(pending.id, optionIndex);
  }

  public replyToSms(messageId: string, optionIndex: number): void {
    const active = this.state.activeProtagonist;
    const phone = this.state.phones[active];
    const msg = phone.messages.find((m) => m.id === messageId);
    if (!msg || !msg.replyKind || msg.repliedText) return;
    const opts = PHONE_REPLY_OPTIONS[msg.replyKind];
    const picked = opts?.[optionIndex];
    if (!picked) return;

    msg.repliedText = picked.label;
    phone.messages.push({
      id: `sms-out-${Math.floor(this.state.worldTimeSec)}-${this.messageSeq++}`,
      from: 'Vous',
      contactId: msg.contactId,
      time: formatPhoneClock(this.state.worldTimeSec),
      text: picked.label,
      incoming: false,
    });

    const facts = this.state.facts;
    switch (picked.effectKey) {
      case 'karim_soon':
      case 'yanis_home':
        facts.karimPromise = 'soon';
        break;
      case 'karim_later':
      case 'yanis_stay':
        facts.karimPromise = 'later';
        break;
      case 'claire_soon':
      case 'claire_late':
        facts.claireLeavingSchool = true;
        break;
      case 'rachid_home':
        facts.rachidPreparedDinner = true;
        break;
      case 'rachid_look':
        facts.rachidLookingForKarim = true;
        break;
    }
    this.notify();
  }

  public toggleSilentMode(): void {
    const active = this.state.activeProtagonist;
    this.state.phones[active].silentMode = !this.state.phones[active].silentMode;
    this.notify();
  }

  public markPhoneRead(): void {
    this.state.phones[this.state.activeProtagonist].unreadCount = 0;
    this.notify();
  }

  public switchProtagonist(nextId: ProtagonistId, onApplied?: () => void): void {
    if (nextId === this.state.activeProtagonist) {
      onApplied?.();
      return;
    }
    this.closeDialogue();
    const targetScene = this.state.characters[nextId].scene;
    this.cb.onSceneTransition(targetScene, () => {
      this.state.activeProtagonist = nextId;
      soundEngine.setScene(targetScene);
      const meta = PROTAGONISTS[nextId];
      this.cb.onSubtitle(`${meta.firstName} · ${meta.role}.`, 4500);
      this.notify();
      onApplied?.();
    });
  }

  public sitOn(seatId: string, x: number, z: number, ry: number): void {
    const pose = this.getActivePose();
    pose.seatedId = seatId;
    pose.x = x;
    pose.z = z;
    pose.yaw = ry + Math.PI;
    pose.pitch = 0;
    pose.crouched = false;
    this.cb.onSubtitle('Assis. Prenez le temps d’observer ou appuyez sur [E] pour vous relever.', 3800);
    this.notify();
  }

  public standUp(): void {
    const pose = this.getActivePose();
    if (!pose.seatedId) return;
    if (pose.scene === 'exterior') {
      const bench = this.world.benches.find((b) => b.id === pose.seatedId);
      if (bench) {
        const sx = bench.x + Math.sin(bench.ry) * 1.25;
        const sz = bench.z + Math.cos(bench.ry) * 1.25;
        if (!this.world.isBlocked(sx, sz)) {
          pose.x = sx;
          pose.z = sz;
        } else {
          pose.x = bench.x - Math.sin(bench.ry) * 1.25;
          pose.z = bench.z - Math.cos(bench.ry) * 1.25;
        }
      }
    } else if (pose.scene === 'apartment') {
      if (pose.seatedId === 'apt-sofa') {
        pose.x = -2.2;
        pose.z = -1.1;
      } else {
        pose.x = 2.95;
        pose.z = 1.35;
      }
    } else if (pose.scene === 'classroom') {
      if (pose.seatedId === 'class-teacher-chair') {
        pose.x = 0.1;
        pose.z = -3.2;
      } else {
        pose.x = 1.15;
        pose.z = 0.45;
      }
    } else if (pose.scene === 'claireHome') {
      if (pose.seatedId === 'claire-home-sofa') {
        pose.x = -2.25;
        pose.z = -0.15;
      } else {
        pose.x = -0.15;
        pose.z = 1.9;
      }
    }
    pose.seatedId = null;
    this.notify();
  }

  public waitFifteenMinutes(): void {
    this.state.worldTimeSec = Math.min(86399, this.state.worldTimeSec + 15 * 60);
    this.evaluateWorldEvents();
    this.cb.onSubtitle(`Il est maintenant ${formatPhoneClock(this.state.worldTimeSec)}.`, 3200);
    this.notify();
  }

  public getInteractionTargets(): InteractionTarget[] {
    const pose = this.getActivePose();
    const list: InteractionTarget[] = [];

    if (pose.scene === 'exterior') {
      // Bancs du parc
      this.world.benches.forEach((b) => {
        list.push({
          id: b.id,
          label: 'S’asseoir sur le banc',
          x: b.x,
          z: b.z,
          scene: 'exterior',
          maxDist: 2.6,
          execute: () => this.sitOn(b.id, b.x, b.z, b.ry),
        });
      });

      // Chaque protagoniste possède son propre logement géolocalisé.
      const claireIsActive = this.state.activeProtagonist === 'prof' && Boolean(this.world.claireHomeDoor);
      const homeDoor = claireIsActive ? this.world.claireHomeDoor! : this.world.aptDoor;
      list.push({
        id: claireIsActive ? 'door-claire-home' : 'door-karim-home',
        label: claireIsActive
          ? 'Entrer chez Claire — 5 rue du Val Vert'
          : 'Entrer chez Karim — 9 rue du Val Vert',
        x: homeDoor.x,
        z: homeDoor.z,
        scene: 'exterior',
        maxDist: 3.4,
        execute: () => this.enterInterior(claireIsActive ? 'claireHome' : 'apartment'),
      });

      // Porte de la salle de classe (Lycée)
      list.push({
        id: 'door-school',
        label: 'Entrer au lycée Gabriel Fauré (Salle de classe)',
        x: this.world.schoolDoor.x,
        z: this.world.schoolDoor.z,
        scene: 'exterior',
        maxDist: 3.4,
        execute: () => this.enterInterior('classroom'),
      });

      // PNJ présents en extérieur
      Object.values(this.state.npcs).forEach((npc) => {
        if (npc.scene !== 'exterior') return;
        list.push({
          id: `npc-${npc.id}`,
          label: `Parler à ${npc.name}`,
          x: npc.x,
          z: npc.z,
          scene: 'exterior',
          maxDist: 3.0,
          execute: () => this.talkToNpc(npc.id),
        });
      });
    } else {
      const interior = this.interiors[pose.scene];
      interior.seats.forEach((s) => {
        list.push({
          id: s.id,
          label: s.label,
          x: s.x,
          z: s.z,
          scene: pose.scene,
          maxDist: 2.2,
          execute: () => this.sitOn(s.id, s.x, s.z, s.ry),
        });
      });

      interior.props.forEach((p) => {
        list.push({
          id: p.id,
          label: p.label,
          x: p.x,
          z: p.z,
          scene: pose.scene,
          maxDist: p.maxDist ?? 2.3,
          execute: () => this.interactWithProp(p.id),
        });
      });
    }

    // Autres protagonistes non-actifs présents dans la même scène !
    (['karim', 'prof', 'pere'] as ProtagonistId[]).forEach((pid) => {
      if (pid === this.state.activeProtagonist) return;
      const other = this.state.characters[pid];
      if (other.scene !== pose.scene) return;
      list.push({
        id: `protag-${pid}`,
        label: `Parler à ${PROTAGONISTS[pid].firstName}`,
        x: other.x,
        z: other.z,
        scene: pose.scene,
        maxDist: 2.8,
        execute: () => this.talkToProtagonist(pid),
      });
    });

    return list;
  }

  public findBestInteraction(): InteractionTarget | null {
    const pose = this.getActivePose();
    if (pose.seatedId) return null;
    let best: InteractionTarget | null = null;
    let bestScore = Infinity;

    for (const target of this.getInteractionTargets()) {
      const maxD = target.maxDist ?? 2.8;
      const dx = target.x - pose.x;
      const dz = target.z - pose.z;
      const dist = Math.hypot(dx, dz);
      if (dist > maxD) continue;
      const dot = (-Math.sin(pose.yaw) * dx - Math.cos(pose.yaw) * dz) / Math.max(0.001, dist);
      if (dist < 1.35 || dot > 0.25) {
        if (dist < bestScore) {
          bestScore = dist;
          best = target;
        }
      }
    }
    return best;
  }

  private enterInterior(target: 'apartment' | 'classroom' | 'claireHome'): void {
    soundEngine.playDoorSound();
    this.cb.onSceneTransition(target, () => {
      const pose = this.getActivePose();
      const interior = this.interiors[target];
      pose.scene = target;
      pose.x = interior.spawn.x;
      pose.z = interior.spawn.z;
      pose.yaw = interior.spawn.yaw;
      pose.pitch = 0;
      pose.seatedId = null;

      if (target === 'apartment' && this.state.activeProtagonist === 'karim') {
        this.state.facts.karimEnteredApt = true;
        const dinnerItem = this.state.phones.karim.agenda.find((a) => a.id === 'ka-2');
        if (dinnerItem) dinnerItem.done = true;
      }
      soundEngine.setScene(target);
      this.cb.onSubtitle(
        target === 'apartment'
          ? 'Chez Karim, 9 rue du Val Vert — l’odeur du repas flotte depuis la cuisine.'
          : target === 'claireHome'
            ? 'Chez Claire, 5 rue du Val Vert — les copies attendent encore sur le bureau.'
            : 'Salle de classe du lycée Gabriel Fauré — le silence de la fin de journée après les cours.',
        4500,
      );
      this.notify();
    });
  }

  private exitInterior(from: 'apartment' | 'classroom' | 'claireHome'): void {
    soundEngine.playDoorSound();
    this.cb.onSceneTransition('exterior', () => {
      const pose = this.getActivePose();
      pose.scene = 'exterior';
      pose.seatedId = null;
      pose.pitch = 0;
      if (from === 'apartment') {
        pose.x = this.world.aptDoor.exitX;
        pose.z = this.world.aptDoor.exitZ;
        pose.yaw = this.world.aptDoor.exitYaw + Math.PI;
      } else if (from === 'claireHome') {
        const door = this.world.claireHomeDoor ?? this.world.aptDoor;
        pose.x = door.exitX;
        pose.z = door.exitZ;
        pose.yaw = door.exitYaw + Math.PI;
      } else {
        pose.x = this.world.schoolDoor.exitX;
        pose.z = this.world.schoolDoor.exitZ;
        pose.yaw = this.world.schoolDoor.exitYaw + Math.PI;
        if (this.state.activeProtagonist === 'prof') {
          this.state.facts.claireLeavingSchool = true;
        }
      }
      soundEngine.setScene('exterior');
      this.cb.onSubtitle('Dehors, l’air frais d’Annecy au crépuscule.', 3600);
      this.notify();
    });
  }

  private interactWithProp(propId: string): void {
    const active = this.state.activeProtagonist;
    if (propId === 'apt-exit') {
      this.exitInterior('apartment');
      return;
    }
    if (propId === 'class-exit') {
      this.exitInterior('classroom');
      return;
    }
    if (propId === 'claire-home-exit') {
      this.exitInterior('claireHome');
      return;
    }
    if (propId === 'claire-home-grades') {
      this.state.facts.claireGradedCopies = true;
      this.openDialogue({
        speaker: 'Copies de 2nde 4',
        text: 'Les copies du lycée Gabriel Fauré sont enfin rangées. Claire peut souffler quelques minutes avant de préparer le lendemain.',
        choices: [{ label: 'Fermer le dossier et prendre une pause', action: () => this.closeDialogue() }],
      });
      return;
    }
    if (propId === 'claire-home-books') {
      this.openDialogue({
        speaker: 'Bibliothèque de Claire',
        text: 'Romans, essais et quelques dossiers de cours occupent les étagères. Le dossier de Karim est rangé à part, prêt pour le prochain cours.',
        choices: [{ label: 'Refermer le dossier', action: () => this.closeDialogue() }],
      });
      return;
    }

    if (propId === 'apt-bills') {
      if (active === 'karim') {
        this.state.facts.karimSawBills = true;
        this.openDialogue({
          speaker: 'Courrier sur la table',
          text: 'Une facture du garage pour l’utilitaire (384 €) et un avis d’échéance EDF posés à côté d’un vieux stylo. Ton père les a triés soigneusement.',
          choices: [{ label: 'Reposer les enveloppes sans les froisser', action: () => this.closeDialogue() }],
        });
      } else if (active === 'pere') {
        this.state.facts.rachidCheckedBills = true;
        const item = this.state.phones.pere.agenda.find((a) => a.id === 'ra-1');
        if (item) item.done = true;
        this.openDialogue({
          speaker: 'Courrier et factures',
          text: '384 € au garage plus la régularisation d’électricité. Il faudra étaler le paiement vendredi, sans gâcher la soirée de Karim.',
          choices: [{ label: 'Ranger les factures dans le tiroir', action: () => this.closeDialogue() }],
        });
      } else {
        this.openDialogue({
          speaker: 'Table du séjour',
          text: 'Des papiers administratifs posés en pile ordonnée. Cela ne vous concerne pas.',
          choices: [{ label: 'Fermer', action: () => this.closeDialogue() }],
        });
      }
      return;
    }

    if (propId === 'apt-note') {
      if (active === 'karim') this.state.facts.karimReadKitchenNote = true;
      if (active === 'pere') this.state.facts.rachidPreparedDinner = true;
      this.openDialogue({
        speaker: 'Mot sur le comptoir',
        text:
          active === 'pere'
            ? 'Note de Nadia : « Pâtes et légumes prêts dans la casserole. Je finis le service à 19 h 45. Fais manger Karim s’il rentre avant moi. »'
            : 'Écriture de ta mère : « Dîner au chaud sur le feu doux. Je rentre vers 19 h 45. Bisous — Maman. »',
        choices: [{ label: 'Compris', action: () => this.closeDialogue() }],
      });
      return;
    }

    if (propId === 'apt-desk') {
      this.openDialogue({
        speaker: 'Bureau de Karim',
        text:
          active === 'karim'
            ? 'Ton classeur de français est ouvert sur le devoir à rendre vendredi pour Mme Vasseur.'
            : 'Le bureau de Karim : quelques cahiers, une lampe de poche et son devoir de français en cours.',
        choices: [{ label: 'Laisser en place', action: () => this.closeDialogue() }],
      });
      return;
    }

    if (propId === 'class-copies') {
      if (active === 'prof') {
        this.state.facts.claireGradedCopies = true;
        const item = this.state.phones.prof.agenda.find((a) => a.id === 'pa-1');
        if (item) item.done = true;
        this.openDialogue({
          speaker: 'Paquet de copies · 2nde 4',
          text: 'Il ne reste plus que trois dissertations à annoter. La classe progresse, malgré la fatigue de novembre.',
          choices: [
            {
              label: 'Terminer les trois dernières annotations',
              action: () => {
                this.state.worldTimeSec = advanceWorldTime(this.state.worldTimeSec, 10 * 60);
                this.openDialogue({
                  speaker: 'Bureau professoral',
                  text: 'Le paquet est bouclé et glissé dans le cartable. Tu peux enfin souffler ou quitter l’établissement.',
                  choices: [{ label: 'Fermer', action: () => this.closeDialogue() }],
                });
              },
            },
            { label: 'Remettre le reste à demain matin', action: () => this.closeDialogue() },
          ],
        });
      } else {
        this.openDialogue({
          speaker: 'Paquet de copies',
          text: 'Des copies annotées au stylo vert sur le bureau de la professeure.',
          choices: [{ label: 'Ne pas toucher', action: () => this.closeDialogue() }],
        });
      }
      return;
    }

    if (propId === 'class-dossier') {
      if (active === 'prof') {
        this.state.facts.claireReviewedKarimFile = true;
        this.openDialogue({
          speaker: 'Fiche de suivi · Karim Benali',
          text: 'Bons résultats à l’oral, mais deux retards le matin cette semaine et une fatigue visible en fin de journée.',
          choices: [{ label: 'Refermer le dossier', action: () => this.closeDialogue() }],
        });
      } else {
        this.openDialogue({
          speaker: 'Classeur administratif',
          text: 'Un dossier de classe fermé posé sur le bureau.',
          choices: [{ label: 'Laisser fermé', action: () => this.closeDialogue() }],
        });
      }
      return;
    }

    if (propId === 'class-board') {
      this.openDialogue({
        speaker: 'Tableau de la salle 14',
        text: '« Séance 4 — L’espace quotidien dans le récit contemporain. Lecture pour vendredi. »',
        choices: [{ label: 'Continuer', action: () => this.closeDialogue() }],
      });
    }
  }

  private talkToNpc(npcId: string): void {
    const npc = this.state.npcs[npcId];
    if (!npc) return;
    npc.talking = true;
    const active = this.state.activeProtagonist;
    const finish = () => {
      npc.talking = false;
      this.closeDialogue();
    };

    if (npcId === 'garnier') {
      if (active === 'karim') {
        const f = this.state.facts;
        const choices = [{ label: 'Oui, une bonne soirée pour marcher.', action: finish }];

        if (f.karimCallStatus && !f.garnierKnowsCall) {
          choices.unshift({
            label: 'Je viens d’avoir un appel de ma mère.',
            action: () => {
              f.garnierKnowsCall = true;
              this.openDialogue({
                speaker: 'M. Garnier',
                speakerRole: 'Voisin du quartier',
                npcId,
                text:
                  f.karimCallStatus === 'answered'
                    ? 'C’est bien de décrocher tout de suite, Karim. Ça rassure toujours une mère.'
                    : 'Tu devrais peut-être la rappeler avant de rentrer. Elle doit se faire du souci.',
                choices: [{ label: 'Merci, bonne soirée monsieur.', action: finish }],
              });
            },
          });
        }

        if (f.garnierHeardCall && !f.garnierSpokeKarim) {
          f.garnierSpokeKarim = true;
          this.openDialogue({
            speaker: 'M. Garnier',
            speakerRole: 'Voisin du quartier',
            npcId,
            text: 'Bonsoir Karim. Ton téléphone a sonné tout à l’heure, non ? Enfin, ça ne me regarde pas.',
            choices,
          });
          return;
        }

        f.garnierSpokeKarim = true;
        this.openDialogue({
          speaker: 'M. Garnier',
          speakerRole: 'Voisin du quartier',
          npcId,
          text: f.garnierKnowsCall
            ? 'Prends soin de toi, Karim. Il commence à faire frais sous les arbres.'
            : 'Bonsoir Karim. Belle soirée tranquille dans le Val Vert, hein ?',
          choices: f.garnierKnowsCall ? [{ label: 'À bientôt.', action: finish }] : choices,
        });
        return;
      }

      if (active === 'pere') {
        const f = this.state.facts;
        f.garnierSpokeRachid = true;
        const heard = f.garnierHeardCall || f.garnierKnowsCall || f.rachidLookingForKarim;
        const heardLine = heard
          ? 'J’ai croisé votre fils vers les allées du parc tout à l’heure, son téléphone sonnait.'
          : 'Bonne soirée Rachid. Le quartier est calme ce soir, je fais mon tour avant la nuit.';
        this.openDialogue({
          speaker: 'M. Garnier',
          speakerRole: 'Voisin du quartier',
          npcId,
          text: heardLine,
          choices: [
            {
              label: heard
                ? 'Merci du mot, on va manger ensemble.'
                : 'Merci monsieur Garnier, vous n’auriez pas vu Karim ?',
              action: () => {
                if (!heard) {
                  this.openDialogue({
                    speaker: 'M. Garnier',
                    speakerRole: 'Voisin du quartier',
                    npcId,
                    text: 'Non, je n’ai pas fait attention de ce côté-là. Il doit être vers les bancs ou déjà rentré.',
                    choices: [{ label: 'Bonne soirée.', action: finish }],
                  });
                } else {
                  finish();
                }
              },
            },
          ],
        });
        return;
      }

      // Claire
      this.openDialogue({
        speaker: 'M. Garnier',
        speakerRole: 'Habitant de Seynod',
        npcId,
        text: 'Bonsoir madame. Les journées raccourcissent vite en cette saison, pas vrai ?',
        choices: [{ label: 'Oui, il fait vite nuit. Bonne soirée.', action: finish }],
      });
      return;
    }

    if (npcId === 'yanis') {
      if (active === 'karim') {
        this.state.facts.karimMetYanis = true;
        this.openDialogue({
          speaker: 'Yanis',
          speakerRole: 'Camarade de lycée',
          npcId,
          text: 'Alors Karim, tu souffles un peu après la journée ? Mme Vasseur a encore filé un commentaire pour vendredi.',
          choices: [
            {
              label: 'Ouais, je rentre bientôt manger chez moi.',
              action: () => {
                this.openDialogue({
                  speaker: 'Yanis',
                  speakerRole: 'Camarade de lycée',
                  npcId,
                  text: 'Ça roule, on se voit demain matin au portail.',
                  choices: [{ label: 'À demain.', action: finish }],
                });
              },
            },
            {
              label: 'Je prends juste un peu l’air avant de rentrer.',
              action: finish,
            },
          ],
        });
        return;
      }

      if (active === 'prof') {
        this.openDialogue({
          speaker: 'Yanis',
          speakerRole: 'Élève de 2nde 4',
          npcId,
          text: 'Oh, bonsoir madame Vasseur ! Je ne m’attendais pas à vous croiser dehors si tard.',
          choices: [
            {
              label: 'Bonsoir Yanis. Rentre tranquillement, il commence à faire froid.',
              action: finish,
            },
          ],
        });
        return;
      }

      this.openDialogue({
        speaker: 'Yanis',
        speakerRole: 'Lycéen',
        npcId,
        text: 'Bonsoir monsieur.',
        choices: [{ label: 'Bonsoir.', action: finish }],
      });
      return;
    }

    if (npcId === 'marc') {
      if (active === 'prof') {
        this.state.facts.claireTalkedMarc = true;
        this.openDialogue({
          speaker: 'Marc',
          speakerRole: 'Collègue d’histoire-géo',
          npcId,
          text: this.state.facts.claireLeavingSchool
            ? 'Tu descendais déjà ? Bon retour vers le centre, Claire — préviens si tu rentres tard.'
            : this.state.facts.claireGradedCopies
              ? 'Tu as réussi à finir ton paquet de copies ? Tu devrais rentrer te reposer maintenant, Claire.'
              : 'Tu as encore du travail en salle 14 ? Ne rentre pas trop tard non plus, on a une grosse semaine.',
          choices: [
            {
              label: 'Oui, je vais prendre le chemin du retour.',
              action: finish,
            },
            {
              label: 'Je passe encore marcher cinq minutes dans le parc.',
              action: finish,
            },
          ],
        });
        return;
      }

      this.openDialogue({
        speaker: 'Marc',
        speakerRole: 'Professeur au lycée',
        npcId,
        text: 'Bonsoir. Le bâtiment ferme bientôt ses grilles.',
        choices: [{ label: 'Merci, bonne soirée.', action: finish }],
      });
    }
  }

  private talkToProtagonist(targetId: ProtagonistId): void {
    const active = this.state.activeProtagonist;
    const f = this.state.facts;

    if ((active === 'karim' && targetId === 'pere') || (active === 'pere' && targetId === 'karim')) {
      f.rachidTalkedKarim = true;
      const inApt = this.state.characters.karim.scene === 'apartment';
      const billHint =
        active === 'karim' && f.karimSawBills
          ? 'Tu t’inquiètes pour la facture du garage sur la table ?'
          : null;

      const choices = [
        {
          label:
            active === 'karim'
              ? inApt
                ? 'Ça va papa, je viens d’arriver.'
                : 'Je suis dehors, je rentre dans quelques minutes.'
              : 'Maman rentre à 19 h 45, on mange dès qu’on est posés.',
          action: () => this.closeDialogue(),
        },
      ];

      if (billHint) {
        choices.unshift({
          label: billHint,
          action: () => {
            this.openDialogue({
              speaker: 'Rachid',
              speakerRole: 'Père de Karim',
              text: 'Ne t’occupe pas de ça ce soir, Karim. Je gère le garage demain. Pense surtout à ton lycée et viens manger chaud.',
              choices: [{ label: 'D’accord papa.', action: () => this.closeDialogue() }],
            });
          },
        });
      }

      this.openDialogue({
        speaker: PROTAGONISTS[targetId].firstName,
        speakerRole: PROTAGONISTS[targetId].role,
        text:
          active === 'karim'
            ? inApt
              ? 'Tu es rentré, Karim. Ta mère a laissé les pâtes sur le feu doux, tu as faim ?'
              : 'Karim ? Qu’est-ce que tu fais encore dans le parc à cette heure ?'
            : 'Salut papa. Je ne voulais pas te faire attendre.',
        choices,
      });
      return;
    }

    if ((active === 'prof' && targetId === 'karim') || (active === 'karim' && targetId === 'prof')) {
      f.claireSpokeKarim = true;
      this.openDialogue({
        speaker: PROTAGONISTS[targetId].firstName,
        speakerRole: PROTAGONISTS[targetId].role,
        text:
          active === 'prof'
            ? f.claireReviewedKarimFile
              ? 'Bonsoir Karim. Tout va bien en ce moment ? Je t’ai trouvé un peu fatigué en cours cette semaine.'
              : 'Bonsoir Karim, tu rentres chez toi par le parc ?'
            : 'Bonsoir madame Vasseur ! Vous venez de finir votre journée ?',
        choices: [
          {
            label:
              active === 'prof'
                ? 'Rentre tranquillement et repose-toi pour vendredi.'
                : 'Oui, je rentre manger avec mon père. Bonne soirée madame !',
            action: () => this.closeDialogue(),
          },
        ],
      });
      return;
    }

    this.openDialogue({
      speaker: PROTAGONISTS[targetId].firstName,
      speakerRole: PROTAGONISTS[targetId].role,
      text: 'Bonsoir. La soirée tombe vite sur Seynod.',
      choices: [{ label: 'Bonne soirée.', action: () => this.closeDialogue() }],
    });
  }

  private openDialogue(dlg: ActiveDialogue): void {
    this.cb.onDialogue(dlg);
    this.cb.onModeChange('dialogue');
  }

  public closeDialogue(): void {
    Object.values(this.state.npcs).forEach((n) => {
      n.talking = false;
    });
    this.cb.onDialogue(null);
    this.cb.onModeChange('play');
  }
}
