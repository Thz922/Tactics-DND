import Phaser from 'phaser';

import type {
  DerivedSheet,
  GameEvent,
  GameState,
  LegalActions,
  Position,
  Prompt,
  UnitState,
} from '../../shared/state.ts';

const CELL = 44;
const COLS = 12;
const ROWS = 12;
const BOARD_PX = COLS * CELL;

export interface BoardFrame {
  snapshot: GameState;
  legal: LegalActions;
  prompt: Prompt | null;
  sheets: DerivedSheet[];
}

interface UnitView {
  container: Phaser.GameObjects.Container;
  body: Phaser.GameObjects.Arc;
  hpBar: Phaser.GameObjects.Rectangle;
}

const PC_COLOR = 0x4a7bd0;
const NPC_COLOR = 0xc05050;
const HP_COLOR = 0x62d47a;
const DEAD_COLOR = 0x565660;

function cellCenter(position: Position): { x: number; y: number } {
  return {
    x: position.x * CELL + CELL / 2,
    y: position.y * CELL + CELL / 2,
  };
}

/**
 * 棋盘与动画。只消费引擎给出的快照/合法动作/事件，不推导任何规则。
 */
export class BoardScene extends Phaser.Scene {
  onCellClick: (position: Position) => void = () => {};
  onUnitClick: (unitId: string) => void = () => {};

  private ready = false;
  private readyResolvers: Array<() => void> = [];
  private pendingFrame: BoardFrame | null = null;
  private enabled = true;

  private readonly views = new Map<string, UnitView>();
  private readonly units = new Map<string, UnitState>();
  private readonly sheets = new Map<string, DerivedSheet>();
  private highlights: Phaser.GameObjects.Rectangle[] = [];
  private rings: Phaser.GameObjects.Arc[] = [];

  constructor() {
    super('Board');
  }

  create(): void {
    this.cameras.main.setBackgroundColor('#121216');
    this.drawGrid();
    this.ready = true;
    for (const resolve of this.readyResolvers) {
      resolve();
    }
    this.readyResolvers = [];

    if (this.pendingFrame) {
      const frame = this.pendingFrame;
      this.pendingFrame = null;
      this.applyFrame(frame);
    }
  }

  private drawGrid(): void {
    for (let row = 0; row < ROWS; row += 1) {
      for (let col = 0; col < COLS; col += 1) {
        const fill = (col + row) % 2 === 0 ? 0x23232b : 0x1c1c22;
        const cell = this.add
          .rectangle(col * CELL + CELL / 2, row * CELL + CELL / 2, CELL - 2, CELL - 2, fill)
          .setStrokeStyle(1, 0x3a3a48)
          .setDepth(0)
          .setInteractive();

        cell.on('pointerdown', () => {
          if (this.enabled) {
            this.onCellClick({ x: col, y: row });
          }
        });
      }
    }
  }

  private whenReady(): Promise<void> {
    if (this.ready) {
      return Promise.resolve();
    }
    return new Promise((resolve) => this.readyResolvers.push(resolve));
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  applyFrame(frame: BoardFrame): void {
    if (!this.ready) {
      this.pendingFrame = frame;
      return;
    }

    this.units.clear();
    for (const unit of frame.snapshot.units) {
      this.units.set(unit.id, unit);
    }
    this.sheets.clear();
    for (const sheet of frame.sheets) {
      this.sheets.set(sheet.unitId, sheet);
    }

    this.syncUnits(frame.snapshot);
    this.drawHighlights(frame);
  }

  private syncUnits(snapshot: GameState): void {
    const present = new Set<string>();

    for (const unit of snapshot.units) {
      present.add(unit.id);
      const view = this.views.get(unit.id) ?? this.createView(unit);
      const center = cellCenter(unit.position);

      const active = unit.status === 'active';
      const party = unit.faction === 'party';

      view.container.setPosition(center.x, center.y);
      view.container.setAlpha(active ? 1 : 0.35);
      view.body.setFillStyle(active ? (party ? PC_COLOR : NPC_COLOR) : DEAD_COLOR);

      const maxHp = this.sheets.get(unit.id)?.maxHp.final ?? unit.baseMaxHp;
      const ratio = maxHp > 0 ? Math.max(0, unit.hp / maxHp) : 0;
      view.hpBar.displayWidth = Math.max(0, 32 * ratio);
      view.hpBar.setFillStyle(ratio > 0.5 ? HP_COLOR : ratio > 0.25 ? 0xd4b562 : 0xe06c6c);
    }

    for (const [id, view] of this.views) {
      if (!present.has(id)) {
        view.container.destroy(true);
        this.views.delete(id);
      }
    }
  }

  private createView(unit: UnitState): UnitView {
    const center = cellCenter(unit.position);
    const container = this.add.container(center.x, center.y).setDepth(3);

    const body = this.add
      .circle(0, 0, 15, unit.faction === 'party' ? PC_COLOR : NPC_COLOR)
      .setStrokeStyle(2, 0xffffff, 0.65);

    const label = this.add
      .text(0, -1, unit.name.slice(0, 1).toUpperCase(), {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '13px',
        color: '#ffffff',
      })
      .setOrigin(0.5);

    const hpBg = this.add.rectangle(0, 20, 32, 5, 0x000000, 0.65);
    const hpBar = this.add.rectangle(-16, 20, 32, 5, HP_COLOR).setOrigin(0, 0.5);
    const hit = this.add.zone(0, 0, 38, 38).setInteractive();

    container.add([body, label, hpBg, hpBar, hit]);
    hit.on('pointerdown', () => {
      if (this.enabled) {
        this.onUnitClick(unit.id);
      }
    });

    const view: UnitView = { container, body, hpBar };
    this.views.set(unit.id, view);
    return view;
  }

  private drawHighlights(frame: BoardFrame): void {
    for (const highlight of this.highlights) {
      highlight.destroy();
    }
    this.highlights = [];

    for (const ring of this.rings) {
      ring.destroy();
    }
    this.rings = [];

    for (const cell of frame.legal.moveCells) {
      const center = cellCenter(cell);
      const rect = this.add
        .rectangle(center.x, center.y, CELL - 4, CELL - 4, 0x3d6bd8, 0.22)
        .setStrokeStyle(1, 0x5b8dff, 0.5)
        .setDepth(1);
      this.highlights.push(rect);
    }

    for (const targetId of frame.legal.attackTargets) {
      const unit = this.units.get(targetId);
      if (!unit) {
        continue;
      }
      const center = cellCenter(unit.position);
      const ring = this.add
        .circle(center.x, center.y, 20)
        .setStrokeStyle(2, 0xe06c6c, 0.95)
        .setDepth(2);
      this.rings.push(ring);
    }

    const actor = frame.legal.actorId;
    if (actor) {
      const unit = this.units.get(actor);
      if (unit) {
        const center = cellCenter(unit.position);
        const ring = this.add
          .circle(center.x, center.y, 21)
          .setStrokeStyle(2, 0xf0c75e, 0.95)
          .setDepth(2);
        this.rings.push(ring);
      }
    }
  }

  async playEvent(event: GameEvent): Promise<void> {
    await this.whenReady();

    switch (event.kind) {
      case 'Moved':
        await this.moveAlong(event.unitId, event.path);
        return;
      case 'AttackRolled':
        await this.showAttack(event.attackerId, event.targetId, event.total, event.ac, event.hit, event.critical);
        return;
      case 'DamageDealt':
        await this.showDamage(event.targetId, event.amount, event.hpAfter);
        return;
      case 'UnitDied':
        await this.showDeath(event.unitId);
        return;
      case 'TurnStarted':
        await this.wait(180);
        return;
      case 'TurnEnded':
      case 'RoundStarted':
        await this.wait(120);
        return;
    }
  }

  private moveAlong(unitId: string, path: Position[]): Promise<void> {
    const view = this.views.get(unitId);
    if (!view) {
      return this.wait(100);
    }

    return new Promise((resolve) => {
      let index = 0;
      const step = (): void => {
        const next = path[index];
        index += 1;
        if (!next) {
          resolve();
          return;
        }
        const center = cellCenter(next);
        this.tweens.add({
          targets: view.container,
          x: center.x,
          y: center.y,
          duration: 90,
          ease: 'Linear',
          onComplete: step,
        });
      };
      step();
    });
  }

  private showAttack(
    attackerId: string,
    targetId: string,
    total: number,
    ac: number,
    hit: boolean,
    critical: boolean,
  ): Promise<void> {
    const attacker = this.units.get(attackerId);
    const target = this.units.get(targetId);
    if (!attacker || !target) {
      return this.wait(200);
    }

    const from = cellCenter(attacker.position);
    const to = cellCenter(target.position);
    const line = this.add.graphics().setDepth(5);
    line.lineStyle(2, hit ? 0xf0c75e : 0x8888a0, 0.9);
    line.lineBetween(from.x, from.y, to.x, to.y);

    const label = this.add
      .text(to.x, to.y - 30, `${total} vs AC ${ac}${critical ? ' 暴击!' : hit ? ' 命中' : ' 未命中'}`, {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '12px',
        color: hit ? '#f0c75e' : '#aaaacc',
        backgroundColor: '#121216cc',
        padding: { x: 4, y: 2 },
      })
      .setOrigin(0.5)
      .setDepth(6);

    this.time.delayedCall(700, () => {
      line.destroy();
      label.destroy();
    });

    return this.wait(260);
  }

  private showDamage(targetId: string, amount: number, hpAfter: number): Promise<void> {
    const unit = this.units.get(targetId);
    const view = this.views.get(targetId);
    if (!unit || !view) {
      return this.wait(150);
    }

    const maxHp = this.sheets.get(targetId)?.maxHp.final ?? unit.baseMaxHp;
    if (maxHp > 0) {
      const ratio = Math.max(0, hpAfter / maxHp);
      view.hpBar.displayWidth = Math.max(0, 32 * ratio);
    }

    const center = cellCenter(unit.position);
    const text = this.add
      .text(center.x, center.y - 18, `-${amount}`, {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '16px',
        color: '#ff7b7b',
        fontStyle: 'bold',
      })
      .setOrigin(0.5)
      .setDepth(7);

    this.tweens.add({
      targets: text,
      y: center.y - 44,
      alpha: 0,
      duration: 650,
      onComplete: () => text.destroy(),
    });

    return this.wait(300);
  }

  private showDeath(unitId: string): Promise<void> {
    const view = this.views.get(unitId);
    if (!view) {
      return this.wait(150);
    }
    view.container.setAlpha(0.35);
    view.body.setFillStyle(DEAD_COLOR);
    return this.wait(350);
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.time.delayedCall(ms, resolve);
    });
  }
}

export { BOARD_PX };
