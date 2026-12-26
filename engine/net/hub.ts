import { hashState } from '../../shared/hash.ts';
import type { AnimationDefinition } from '../../shared/animation.ts';
import {
  areaEffectViewOf,
  type AreaEffectView,
} from '../../shared/area-effect.ts';
import type { CampaignSummary } from '../../shared/catalog.ts';
import {
  conditionViewOf,
  type ConditionView,
} from '../../shared/condition.ts';
import type { FogView } from '../../shared/fog.ts';
import type { MapView } from '../../shared/map.ts';
import {
  PROTOCOL_VERSION,
  type ClientMessageBody,
  type JoinPayload,
  type RejectedPayload,
  type ResultPayload,
  type ServerMessageBody,
} from '../../shared/protocol.ts';
import {
  REPLAY_FORMAT_VERSION,
  type CommandLogEntry,
  type ReplayFile,
  type ReplayStep,
} from '../../shared/replay.ts';
import { RULES_VERSION, SCENARIO_VERSION, contentHash } from '../../shared/ruleset.ts';
import type {
  Command,
  GameEvent,
  GameState,
  LegalActions,
  Prompt,
  Ruleset,
  UnitState,
} from '../../shared/state.ts';
import type { BattleEngine, BattleResult } from '../core/loop/engine.ts';
import type { AreaEffectRegistry } from '../core/areas/contract.ts';
import type { ConditionRegistry } from '../core/conditions/contract.ts';

export type GameEngine = BattleEngine<
  GameState,
  Command,
  GameEvent,
  LegalActions,
  Prompt,
  Record<string, unknown>
>;

export interface HubOptions {
  seed: number;
  ruleset: Ruleset;
  roomCode: string;
  mode: 'solo' | 'host';
  campaign: CampaignSummary;
  engine: GameEngine;
  createEncounter: (seed: number, ruleset: Ruleset) => {
    state: GameState;
    events: GameEvent[];
    campaignId: string;
  };
  mapView?: (state: GameState) => MapView | null;
  animations?: AnimationDefinition[];
  conditions?: ConditionRegistry;
  areaEffects?: AreaEffectRegistry;
}

interface Peer {
  id: string;
  seatId: string;
  send: (message: ServerMessageBody) => void;
}

export type JoinOutcome =
  | { ok: true; seatId: string }
  | { ok: false; rejected: RejectedPayload };

/**
 * 传输无关的游戏会话：座位、命令结算、幂等、广播、重同步。
 * 不碰 socket、不读文件，便于用内存 peer 做 CI 测试。
 */
export class GameHub {
  private state: GameState;
  private stateHash: string;
  private readonly seed: number;
  private readonly ruleset: Ruleset;
  private readonly roomCode: string;
  private readonly mode: 'solo' | 'host';
  private readonly campaign: CampaignSummary;
  private readonly engine: GameEngine;
  private readonly mapViewProvider: ((state: GameState) => MapView | null) | undefined;
  private readonly animations: AnimationDefinition[];
  private readonly conditionViews: ConditionView[];
  private readonly areaEffectViews: AreaEffectView[];
  private readonly peers = new Map<string, Peer>();
  private readonly commandLog: CommandLogEntry[] = [];
  private readonly results = new Map<string, ResultPayload>();
  private readonly initialSnapshot: GameState;
  private readonly initialEvents: GameEvent[];
  private readonly campaignId: string;
  private readonly steps: ReplayStep[] = [];

  constructor(options: HubOptions) {
    this.seed = options.seed;
    this.ruleset = options.ruleset;
    this.roomCode = options.roomCode;
    this.mode = options.mode;
    this.campaign = options.campaign;
    this.engine = options.engine;
    this.mapViewProvider = options.mapView;
    this.animations = [...(options.animations ?? [])];
    this.conditionViews = (options.conditions?.ids() ?? [])
      .map((id) => options.conditions?.get(id))
      .filter((definition): definition is NonNullable<typeof definition> => definition !== undefined)
      .map(conditionViewOf);
    this.areaEffectViews = (options.areaEffects?.ids() ?? [])
      .map((id) => options.areaEffects?.get(id))
      .filter((definition): definition is NonNullable<typeof definition> => definition !== undefined)
      .map(areaEffectViewOf);
    const started = options.createEncounter(options.seed, options.ruleset);
    this.state = started.state;
    this.initialSnapshot = started.state;
    this.initialEvents = [...started.events];
    this.campaignId = started.campaignId;
    this.stateHash = hashState(this.state);
  }

  getState(): GameState {
    return this.state;
  }

  getStateHash(): string {
    return this.stateHash;
  }

  getCommandLog(): CommandLogEntry[] {
    return [...this.commandLog];
  }

  getReplay(): ReplayFile {
    const steps = this.steps.map((step) => ({
      ...step,
      entry: { ...step.entry },
      events: [...step.events],
    }));
    return {
      formatVersion: REPLAY_FORMAT_VERSION,
      meta: {
        seed: this.seed,
        ruleset: this.ruleset,
        campaignId: this.campaignId,
        roomCode: this.roomCode,
        contentHash: contentHash(this.ruleset),
        rulesVersion: RULES_VERSION,
        scenarioVersion: SCENARIO_VERSION,
      },
      initial: {
        snapshot: this.initialSnapshot,
        events: [...this.initialEvents],
      },
      steps,
      finalSnapshot: this.state,
      events: [...this.initialEvents, ...steps.flatMap((step) => step.events)],
    };
  }

  join(peerId: string, send: (message: ServerMessageBody) => void, payload: JoinPayload): JoinOutcome {
    if (this.peers.has(peerId)) {
      return { ok: false, rejected: this.rejection('BAD_TOKEN', 'already joined') };
    }
    if (payload.protocolVersion !== PROTOCOL_VERSION) {
      return {
        ok: false,
        rejected: this.rejection('VERSION_MISMATCH', `host=${PROTOCOL_VERSION} client=${payload.protocolVersion}`),
      };
    }
    if (payload.ruleset !== this.ruleset) {
      return {
        ok: false,
        rejected: this.rejection('RULESET_MISMATCH', `host=${this.ruleset} client=${payload.ruleset}`),
      };
    }
    if (payload.contentHash !== contentHash(this.ruleset)) {
      return {
        ok: false,
        rejected: this.rejection('CONTENT_MISMATCH', 'content hash differs'),
      };
    }

    const seatId = this.allocateSeat();
    if (!seatId) {
      return { ok: false, rejected: this.rejection('ROOM_FULL') };
    }

    const peer: Peer = { id: peerId, seatId, send };
    this.peers.set(peerId, peer);
    send({
      kind: 'Welcome',
      payload: {
        protocolVersion: PROTOCOL_VERSION,
        seatId,
        snapshot: this.state,
        map: this.currentMapView(),
        seed: this.seed,
        commandLog: [...this.commandLog],
        contentHash: contentHash(this.ruleset),
        roomCode: this.roomCode,
        campaign: this.campaign,
        ruleset: this.ruleset,
        pendingPrompt: this.engine.prompt(this.state),
        legal: this.engine.legal(this.state),
        sheets: this.engine.sheets(this.state) as ResultPayload['sheets'],
        animations: this.animations,
        conditions: this.conditionViews,
        areaEffects: this.areaEffectViews,
        fog: this.fogView(),
      },
    });

    return { ok: true, seatId };
  }

  removePeer(peerId: string): void {
    this.peers.delete(peerId);
  }

  handle(peerId: string, message: ClientMessageBody): void {
    const peer = this.peers.get(peerId);
    if (!peer) {
      return;
    }

    switch (message.kind) {
      case 'Command':
        this.handleCommand(peer, message.payload.commandId, message.payload.command);
        break;
      case 'Resync':
        peer.send({
          kind: 'Snapshot',
          payload: {
            snapshot: this.state,
            snapshotHash: this.stateHash,
            map: this.currentMapView(),
            pendingPrompt: this.engine.prompt(this.state),
            legal: this.engine.legal(this.state),
            sheets: this.engine.sheets(this.state) as ResultPayload['sheets'],
            fog: this.fogView(),
          },
        });
        break;
      case 'Respond':
        this.handleRespond(peer, message.payload.promptId, message.payload.optionId);
        break;
      case 'GetReplay':
        peer.send({ kind: 'Replay', payload: { replay: this.getReplay() } });
        break;
      case 'Ping':
        peer.send({ kind: 'Pong', payload: message.payload });
        break;
      case 'Bye':
        this.removePeer(peerId);
        break;
      case 'Join':
        break;
    }
  }

  private handleCommand(peer: Peer, commandId: string, command: Command): void {
    const cached = this.results.get(commandId);
    if (cached) {
      peer.send({ kind: 'Result', payload: cached });
      return;
    }

    const unit = this.state.units.find((candidate) => candidate.id === command.unitId);
    if (!unit || !this.canControl(peer, unit)) {
      const payload = this.rejectedResult(commandId, 'NOT_YOUR_UNIT');
      this.results.set(commandId, payload);
      peer.send({ kind: 'Result', payload });
      return;
    }

    const previousState = this.state;
    const result = this.engine.applyCommand(this.state, command);
    if (result.accepted) {
      const fogEvents =
        this.engine.ruleset.fogEvents?.(
          previousState,
          result.state,
          result.events,
        ) ?? result.events;
      this.state = result.state;
      this.stateHash = result.hash;
      const entry: CommandLogEntry = {
        kind: 'Command',
        commandId,
        seatId: peer.seatId,
        command,
      };
      this.commandLog.push(entry);
      this.steps.push({
        index: this.steps.length,
        commandId,
        seatId: peer.seatId,
        entry,
        events: [...result.events],
        snapshotHash: result.hash,
      });

      const payload = this.resultPayload(commandId, result, previousState, fogEvents);
      this.results.set(commandId, payload);
      this.broadcast({ kind: 'Result', payload });
      return;
    }

    const payload = this.resultPayload(commandId, result, previousState);
    this.results.set(commandId, payload);
    peer.send({ kind: 'Result', payload });
  }

  private handleRespond(peer: Peer, promptId: string, optionId: string): void {
    const prompt = this.engine.prompt(this.state);
    const commandId = `respond:${promptId}`;

    if (!prompt) {
      peer.send({ kind: 'Result', payload: this.rejectedResult(commandId, 'PROMPT_NONE') });
      return;
    }
    if (this.mode !== 'solo' && prompt.seat !== peer.seatId) {
      peer.send({ kind: 'Result', payload: this.rejectedResult(commandId, 'NOT_YOUR_PROMPT') });
      return;
    }

    const previousState = this.state;
    const result = this.engine.respond(this.state, promptId, optionId);
    if (!result.accepted) {
      peer.send({ kind: 'Result', payload: this.resultPayload(commandId, result, previousState) });
      return;
    }
    const fogEvents =
      this.engine.ruleset.fogEvents?.(previousState, result.state, result.events) ?? result.events;

    this.state = result.state;
    this.stateHash = result.hash;
    const entry: CommandLogEntry = {
      kind: 'Respond',
      promptId,
      optionId,
      seatId: peer.seatId,
    };
    this.commandLog.push(entry);
    this.steps.push({
      index: this.steps.length,
      commandId,
      seatId: peer.seatId,
      entry,
      events: [...result.events],
      snapshotHash: result.hash,
    });

    const payload = this.resultPayload(commandId, result, previousState, fogEvents);
    this.broadcast({ kind: 'Result', payload });
  }

  private resultPayload(
    commandId: string,
    result: BattleResult<GameState, GameEvent, Prompt>,
    previousState: GameState,
    fogEvents?: GameEvent[],
  ): ResultPayload {
    if (result.accepted) {
      const projected =
        fogEvents ??
        this.engine.ruleset.fogEvents?.(previousState, result.state, result.events) ??
        result.events;
      return {
        commandId,
        accepted: true,
        snapshot: result.state,
        snapshotHash: result.hash,
        map: this.currentMapView(),
        events: result.events,
        pendingPrompt: result.pendingPrompt,
        legal: this.engine.legal(result.state),
        sheets: this.engine.sheets(result.state) as ResultPayload['sheets'],
        fog: this.fogView(result.state),
        fogEvents: projected,
      };
    }

    return this.rejectedResult(commandId, result.reason);
  }

  private rejectedResult(commandId: string, reason: string): ResultPayload {
    return {
      commandId,
      accepted: false,
      reason,
      snapshotHash: this.stateHash,
      map: this.currentMapView(),
      events: [],
      pendingPrompt: this.engine.prompt(this.state),
      legal: this.engine.legal(this.state),
      sheets: this.engine.sheets(this.state) as ResultPayload['sheets'],
      fog: this.fogView(),
      fogEvents: [],
    };
  }

  private fogView(state: GameState = this.state): FogView {
    return (
      this.engine.ruleset.fogView?.(state) ?? {
        cells: [],
        units: [],
        objects: [],
        areas: [],
        knownInitiative: [],
        revealedInitiative: [],
      }
    );
  }

  private currentMapView(): MapView | null {
    return this.mapViewProvider ? this.mapViewProvider(this.state) : null;
  }

  private canControl(peer: Peer, unit: UnitState): boolean {
    if (this.mode === 'solo') {
      return true;
    }
    return unit.control.seatId === peer.seatId;
  }

  private allocateSeat(): string | null {
    const capacity = this.mode === 'solo' ? 1 : 2;
    const taken = new Set([...this.peers.values()].map((peer) => peer.seatId));
    for (let index = 1; index <= capacity; index += 1) {
      const seatId = `seat-${index}`;
      if (!taken.has(seatId)) {
        return seatId;
      }
    }
    return null;
  }

  private broadcast(message: ServerMessageBody): void {
    for (const peer of this.peers.values()) {
      peer.send(message);
    }
  }

  private rejection(reason: RejectedPayload['reason'], detail?: string): RejectedPayload {
    return { reason, mismatches: [], ...(detail === undefined ? {} : { detail }) };
  }
}
