// 回放记录与目录 CLI 冒烟：
//   npm run smoke:replay
import { execFileSync } from 'node:child_process';

import { createBattleEngine } from '../engine/core/loop/engine.ts';
import { buildEngineCatalog } from '../engine/content/catalog.ts';
import { loadBuiltinContent } from '../engine/content/pack-content.ts';
import { buildMapView } from '../engine/core/map/contract.ts';
import { GameHub } from '../engine/net/hub.ts';
import { createDnd2024Ruleset } from '../engine/rulesets/dnd2024/index.ts';
import { dnd2024Probes } from '../engine/rulesets/dnd2024/probes/index.ts';
import { createEncounterStart } from '../engine/scenarios/demo-duel.ts';
import { EngineCatalogSchema } from '../shared/catalog.ts';
import { PROTOCOL_VERSION } from '../shared/protocol.ts';
import { REPLAY_FORMAT_VERSION, ReplayFileSchema } from '../shared/replay.ts';
import { RULESET, contentHash } from '../shared/ruleset.ts';
import { hashState } from '../shared/hash.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`REPLAY SMOKE FAILED: ${message}`);
  }
}

// 1) 目录 CLI
{
  const output = execFileSync(process.execPath, ['engine/main.ts', '--catalog'], {
    encoding: 'utf8',
  });
  const parsed = EngineCatalogSchema.parse(JSON.parse(output.trim()));
  assert(parsed.campaigns.length >= 1, 'catalog contains campaigns');
  assert(
    parsed.campaigns.some((campaign) => campaign.id === parsed.defaultCampaignId),
    'catalog default campaign exists',
  );
  assert(
    parsed.campaigns.every((campaign) => campaign.victoryObjective.kind.length > 0),
    'catalog victory objectives present',
  );
  console.log('catalog:', parsed.campaigns.map((campaign) => campaign.id).join(', '));
}

// 2) Hub 记录初始事件 / accepted 命令 / rejected 命令 / Respond / GetReplay
{
  const content = loadBuiltinContent({ probes: dnd2024Probes });
  const catalog = buildEngineCatalog(content);
  const campaign = catalog.campaigns.find(
    (entry) => entry.id === catalog.defaultCampaignId,
  );
  assert(Boolean(campaign), 'default campaign summary available');
  const engine = createBattleEngine(
    createDnd2024Ruleset({
      maps: content.maps,
      spells: content.spells,
      effects: content.effects,
    }),
    { effects: content.effects },
  );
  const hub = new GameHub({
    seed: 20261212,
    ruleset: RULESET,
    roomCode: 'TEST',
    mode: 'solo',
    campaign,
    engine,
    createEncounter: (seed, ruleset) => createEncounterStart(seed, ruleset, content),
    mapView: (state) => {
      const map = content.maps.get(state.map.id);
      return map ? buildMapView(map) : null;
    },
    animations: content.animations,
  });

  const inbox = [];
  const joined = hub.join(
    'local',
    (message) => inbox.push(message),
    {
      protocolVersion: PROTOCOL_VERSION,
      clientVersion: 'smoke',
      contentHash: contentHash(RULESET),
      ruleset: RULESET,
      playerName: 'smoke',
    },
  );
  assert(joined.ok, 'join succeeded');
  assert(inbox[0]?.kind === 'Welcome', 'Welcome received');
  assert(inbox[0]?.payload?.campaign?.id === campaign.id, 'Welcome includes campaign summary');
  assert(
    Array.isArray(inbox[0]?.payload?.animations) && inbox[0].payload.animations.length > 0,
    'Welcome includes animation definitions',
  );
  assert(
    Array.isArray(inbox[0]?.payload?.fog?.cells) &&
      inbox[0].payload.fog.cells.length > 0 &&
      Array.isArray(inbox[0].payload.fog.units),
    'Welcome includes fog view projection',
  );

  const initialReplay = hub.getReplay();
  assert(initialReplay.formatVersion === REPLAY_FORMAT_VERSION, 'format version');
  assert(initialReplay.steps.length === 0, 'no steps before commands');
  assert(initialReplay.initial.events.some((event) => event.kind === 'EncounterStarted'), 'initial EncounterStarted');
  assert(initialReplay.initial.events.some((event) => event.kind === 'InitiativeRolled'), 'initial InitiativeRolled');
  assert(initialReplay.initial.events.some((event) => event.kind === 'TurnStarted'), 'initial TurnStarted');
  assert(initialReplay.meta.campaignId === 'dnd_5e.campaign.goblin_warren', 'campaign meta');

  // 接受：英雄移动到哥布林旁
  hub.handle('local', {
    kind: 'Command',
    payload: { commandId: 'c1', command: { kind: 'Move', unitId: 'pc.hero', to: { x: 4, y: 5 } } },
  });
  // 拒绝：攻击不在射程内的目标（不应进入 steps）
  hub.handle('local', {
    kind: 'Command',
    payload: { commandId: 'bad1', command: { kind: 'Attack', unitId: 'pc.hero', target: { x: 9, y: 2 } } },
  });
  // 接受：结束英雄回合
  hub.handle('local', {
    kind: 'Command',
    payload: { commandId: 'c2', command: { kind: 'EndTurn', unitId: 'pc.hero' } },
  });

  const firstResult = inbox.find(
    (message) => message.kind === 'Result' && message.payload?.commandId === 'c1',
  );
  assert(
    firstResult &&
      Array.isArray(firstResult.payload.fog?.cells) &&
      Array.isArray(firstResult.payload.fogEvents),
    'Result includes fog view and fog-projected events',
  );

  let replay = hub.getReplay();
  assert(replay.steps.length === 2, `rejected command not recorded (got ${replay.steps.length})`);
  assert(replay.steps[0].commandId === 'c1' && replay.steps[1].commandId === 'c2', 'step ordering');
  assert(replay.steps[0].events.some((event) => event.kind === 'Moved'), 'move event recorded');
  assert(replay.events.length === initialReplay.events.length + replay.steps.flatMap((step) => step.events).length, 'flat events complete');
  assert(hashState(replay.finalSnapshot) === hub.getStateHash(), 'final snapshot equals current state');
  assert(replay.steps[1].snapshotHash === hub.getStateHash(), 'step hash matches state hash');

  // 让当前哥布林离开英雄触及，触发借机攻击 Prompt，再用 Respond 接受
  const goblinMove = {
    kind: 'Command',
    payload: { commandId: 'c3', command: { kind: 'Move', unitId: 'npc.goblin', to: { x: 7, y: 7 } } },
  };
  hub.handle('local', goblinMove);
  const afterMove = inbox.filter((message) => message.kind === 'Result').at(-1);
  assert(afterMove?.payload?.pendingPrompt?.kind === 'OpportunityAttack', 'opportunity prompt opened');
  const promptId = afterMove.payload.pendingPrompt.id;
  hub.handle('local', { kind: 'Respond', payload: { promptId, optionId: 'accept' } });
  replay = hub.getReplay();
  const respondStep = replay.steps.at(-1);
  assert(respondStep?.entry.kind === 'Respond', 'respond step recorded');
  assert(respondStep.events.some((event) => event.kind === 'AttackRolled'), 'opportunity attack events recorded');

  // GetReplay 消息响应
  inbox.length = 0;
  hub.handle('local', { kind: 'GetReplay', payload: {} });
  assert(inbox.length === 1 && inbox[0].kind === 'Replay', 'Replay message returned');
  const parsedReplay = ReplayFileSchema.parse(JSON.parse(JSON.stringify(inbox[0].payload.replay)));
  assert(parsedReplay.steps.length === replay.steps.length, 'Replay payload matches hub replay');
  assert(parsedReplay.events.length === replay.events.length, 'Replay payload flat events');

  console.log(
    'replay steps:',
    replay.steps.map((step) => `${step.index}:${step.entry.kind}`).join(', '),
    'events:',
    replay.events.length,
  );
}

console.log('REPLAY SMOKE OK');
