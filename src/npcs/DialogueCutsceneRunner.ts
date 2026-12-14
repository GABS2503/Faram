import type { EventBus, GameEvents } from '../core/EventBus';
import type {
  GiftReaction,
  Milestone56Events,
  NPCExpression,
} from '../core/Milestone56Events';
import type { PlayerController } from '../player/PlayerController';
import type { RuntimeNPC, VillageNPCManager } from './VillageNPCManager';

type CombinedEvents = GameEvents & Milestone56Events;

interface CutsceneStep {
  speaker: string;
  expression: NPCExpression;
  line: string;
  choices?: { label: string; affinityDelta: number; replyExpression: NPCExpression; replyLine: string }[];
}

export class DialogueCutsceneRunner {
  private overlayEl: HTMLDivElement | null = null;
  private activeNpc: RuntimeNPC | null = null;

  constructor(
    private readonly npcManager: VillageNPCManager,
    private readonly player: PlayerController,
    private readonly events: EventBus<CombinedEvents>
  ) {}

  public isOpen(): boolean {
    return this.overlayEl !== null;
  }

  public openConversation(npc: RuntimeNPC): void {
    this.close();
    this.activeNpc = npc;
    this.player.setInputEnabled(false);
    this.events.emit('npc:dialogueOpened', { npcId: npc.profile.id });

    const hearts = Math.floor(npc.affinity / 100);
    // Check if an unviewed Heart Event Cutscene triggers (2, 5, or 8 hearts)
    const milestoneHeart = [2, 5, 8].find((h) => hearts >= h && !npc.seenHeartEvents.has(h));
    if (milestoneHeart) {
      npc.seenHeartEvents.add(milestoneHeart);
      this.runHeartEventCutscene(npc, milestoneHeart);
      return;
    }

    const greeting = npc.isMarried
      ? `Welcome back, love! The homestead feels so lively with us together.`
      : hearts >= 7
        ? `Hey there! I was actually hoping you'd stop by today.`
        : `Good day! Wonderful weather around the village square, isn't it?`;

    this.renderDialogueUI(
      npc,
      hearts >= 7 ? 'blush' : 'happy',
      greeting,
      null
    );
  }

  private runHeartEventCutscene(npc: RuntimeNPC, heartTier: number): void {
    const steps: CutsceneStep[] =
      heartTier === 2
        ? [
            {
              speaker: npc.profile.name,
              expression: 'surprised',
              line: `Oh! You caught me taking a quiet break from my ${npc.profile.role} duties.`,
            },
            {
              speaker: npc.profile.name,
              expression: 'happy',
              line: `Since you moved to the old farm, the whole valley has felt brighter. Do you enjoy life out here?`,
              choices: [
                {
                  label: 'It feels like home already.',
                  affinityDelta: 35,
                  replyExpression: 'blush',
                  replyLine: `Hearing that makes me really happy. Let's keep making great memories here!`,
                },
                {
                  label: 'It is a lot of hard work!',
                  affinityDelta: 15,
                  replyExpression: 'happy',
                  replyLine: `Haha, fair enough! Don't forget to rest and visit the square whenever you need a breather.`,
                },
              ],
            },
          ]
        : heartTier === 5
          ? [
              {
                speaker: npc.profile.name,
                expression: 'blush',
                line: `I kept something special aside to thank you for always helping out around town...`,
              },
              {
                speaker: npc.profile.name,
                expression: 'happy',
                line: `You've become my closest friend in the valley. I'm glad I can always count on you!`,
              },
            ]
          : [
              {
                speaker: npc.profile.name,
                expression: 'blush',
                line: `Every time I see you walking into the square, my heart skips a beat...`,
              },
              {
                speaker: npc.profile.name,
                expression: 'blush',
                line: `Whatever the future holds for our little town, I want to be right there beside you.`,
              },
            ];

    let stepIndex = 0;

    const showStep = (): void => {
      const step = steps[stepIndex];
      if (!step) {
        this.renderDialogueUI(npc, 'blush', `Thanks for spending that moment with me!`, null);
        return;
      }

      this.renderDialogueUI(
        npc,
        step.expression,
        `[★ ${heartTier}-Heart Event] ${step.line}`,
        step.choices
          ? step.choices.map((c) => ({
              label: c.label,
              onSelect: () => {
                npc.affinity = Math.min(1000, npc.affinity + c.affinityDelta);
                this.events.emit('npc:affinityChanged', {
                  npcId: npc.profile.id,
                  hearts: Math.floor(npc.affinity / 100),
                });
                stepIndex++;
                this.renderDialogueUI(npc, c.replyExpression, c.replyLine, [
                  { label: 'Continue →', onSelect: showStep },
                ]);
              },
            }))
          : [
              {
                label: stepIndex + 1 < steps.length ? 'Next →' : 'Finish Cutscene',
                onSelect: () => {
                  stepIndex++;
                  showStep();
                },
              },
            ]
      );
    };

    showStep();
  }

  private renderDialogueUI(
    npc: RuntimeNPC,
    expression: NPCExpression,
    text: string,
    customChoices: { label: string; onSelect: () => void }[] | null
  ): void {
    if (!this.overlayEl) {
      const div = document.createElement('div');
      div.style.cssText =
        'position:fixed;inset:0;background:rgba(10,15,25,0.52);display:flex;align-items:flex-end;justify-content:center;padding-bottom:28px;z-index:1300;font-family:system-ui,sans-serif;';
      document.body.appendChild(div);
      this.overlayEl = div;
    }

    const hearts = Math.floor(npc.affinity / 100);
    const heartMeter = Array.from({ length: 10 }, (_, i) => (i < hearts ? '❤️' : '🤍')).join('');
    const portraitSvg = this.buildPortraitSVG(npc, expression);

    const giftButtonsHtml = !customChoices
      ? `
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px;">
        <button data-gift="apple" style="padding:6px 10px;border-radius:7px;border:1px solid #38bdf8;background:#0f172a;color:#e2e8f0;cursor:pointer;font-size:12px;">Gift Apple</button>
        <button data-gift="honey" style="padding:6px 10px;border-radius:7px;border:1px solid #38bdf8;background:#0f172a;color:#e2e8f0;cursor:pointer;font-size:12px;">Gift Honey</button>
        <button data-gift="ruby" style="padding:6px 10px;border-radius:7px;border:1px solid #38bdf8;background:#0f172a;color:#e2e8f0;cursor:pointer;font-size:12px;">Gift Ruby</button>
        <button data-gift="weed" style="padding:6px 10px;border-radius:7px;border:1px solid #64748b;background:#0f172a;color:#94a3b8;cursor:pointer;font-size:12px;">Gift Weed</button>
        ${
          npc.profile.romanceable && !npc.isDating && hearts >= 6
            ? `<button id="npc-date" style="padding:6px 10px;border-radius:7px;border:none;background:#ec4899;color:white;cursor:pointer;font-size:12px;font-weight:600;">💐 Offer Bouquet (Date)</button>`
            : ''
        }
        ${
          npc.profile.romanceable && npc.isDating && !npc.isMarried && hearts >= 9
            ? `<button id="npc-marry" style="padding:6px 10px;border-radius:7px;border:none;background:#f59e0b;color:#0f172a;cursor:pointer;font-size:12px;font-weight:700;">💍 Propose Marriage</button>`
            : ''
        }
      </div>`
      : '';

    const choicesHtml = customChoices
      ? `<div style="display:flex;flex-direction:column;gap:6px;margin-top:10px;">
          ${customChoices
            .map(
              (c, idx) =>
                `<button data-choice="${idx}" style="text-align:left;padding:8px 12px;border-radius:8px;border:1px solid #38bdf8;background:#0f172a;color:#f8fafc;cursor:pointer;font-size:13px;">${c.label}</button>`
            )
            .join('')}
        </div>`
      : '';

    this.overlayEl.innerHTML = `
      <div style="width:740px;max-width:94vw;background:linear-gradient(180deg,#1e293b,#0f172a);border:2px solid #38bdf8;border-radius:16px;padding:18px;display:flex;gap:18px;color:#f8fafc;box-shadow:0 24px 50px rgba(0,0,0,0.6);">
        <div style="width:128px;height:128px;flex-shrink:0;border-radius:12px;overflow:hidden;border:2px solid #475569;background:#bae6fd;">
          ${portraitSvg}
        </div>
        <div style="flex:1;display:flex;flex-direction:column;justify-content:space-between;">
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <div>
                <span style="font-size:18px;font-weight:700;color:#7dd3fc;">${npc.profile.name}</span>
                <span style="font-size:12px;color:#94a3b8;margin-left:8px;">${npc.profile.role}${
                  npc.isMarried ? ' • Spouse 💍' : npc.isDating ? ' • Partner 💕' : ''
                }</span>
              </div>
              <button id="npc-close" style="background:#334155;border:none;color:#f8fafc;border-radius:6px;padding:5px 10px;cursor:pointer;font-size:12px;">Goodbye [ESC]</button>
            </div>
            <div style="font-size:12px;margin-bottom:8px;letter-spacing:1px;">${heartMeter}</div>
            <p style="margin:0;font-size:15px;line-height:1.45;color:#f1f5f9;">${text}</p>
          </div>
          ${choicesHtml}
          ${giftButtonsHtml}
        </div>
      </div>
    `;

    this.overlayEl.querySelector('#npc-close')?.addEventListener('click', () => this.close());

    if (customChoices) {
      this.overlayEl.querySelectorAll<HTMLButtonElement>('button[data-choice]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.choice);
          customChoices[idx]?.onSelect();
        });
      });
    } else {
      this.overlayEl.querySelectorAll<HTMLButtonElement>('button[data-gift]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const itemId = btn.dataset.gift ?? 'apple';
          const reaction = this.npcManager.applyGift(npc.profile.id, itemId);
          if (!reaction) {
            this.renderDialogueUI(
              npc,
              'neutral',
              `You've already given me a gift today—save the rest for tomorrow!`,
              null
            );
            return;
          }
          const reactionReplies: Record<GiftReaction, { expr: NPCExpression; msg: string }> = {
            Loved: { expr: 'blush', msg: `Oh wow, this is my absolute favorite! Thank you so much!!` },
            Liked: { expr: 'happy', msg: `Hey, this is really thoughtful! I love it.` },
            Neutral: { expr: 'neutral', msg: `Thank you for thinking of me.` },
            Disliked: { expr: 'sad', msg: `Oh... um, I appreciate the gesture, I suppose...` },
          };
          const reply = reactionReplies[reaction];
          this.renderDialogueUI(npc, reply.expr, `[Gift: ${reaction}!] ${reply.msg}`, null);
        });
      });

      this.overlayEl.querySelector('#npc-date')?.addEventListener('click', () => {
        if (this.npcManager.startDating(npc.profile.id)) {
          this.renderDialogueUI(
            npc,
            'blush',
            `A bouquet?! I've felt the exact same way about you... Yes, let's be together! 💕`,
            null
          );
        }
      });

      this.overlayEl.querySelector('#npc-marry')?.addEventListener('click', () => {
        if (this.npcManager.marryVillager(npc.profile.id)) {
          this.renderDialogueUI(
            npc,
            'blush',
            `Yes! A thousand times yes! I'll move into the farmhouse with you right away! 💍`,
            null
          );
        }
      });
    }
  }

  private buildPortraitSVG(npc: RuntimeNPC, expr: NPCExpression): string {
    const blush =
      expr === 'blush'
        ? `<ellipse cx="42" cy="76" rx="8" ry="4" fill="#fb7185" opacity="0.65"/><ellipse cx="86" cy="76" rx="8" ry="4" fill="#fb7185" opacity="0.65"/>`
        : '';

    const mouth =
      expr === 'happy' || expr === 'blush'
        ? `<path d="M52 84 Q64 95 76 84" stroke="#7f1d1d" stroke-width="3.2" fill="none" stroke-linecap="round"/>`
        : expr === 'surprised'
          ? `<circle cx="64" cy="86" r="5.5" fill="#7f1d1d"/>`
          : expr === 'sad'
            ? `<path d="M54 90 Q64 82 74 90" stroke="#7f1d1d" stroke-width="3" fill="none" stroke-linecap="round"/>`
            : `<line x1="55" y1="86" x2="73" y2="86" stroke="#7f1d1d" stroke-width="3" stroke-linecap="round"/>`;

    return `
      <svg viewBox="0 0 128 128" width="128" height="128" xmlns="http://www.w3.org/2000/svg">
        <rect width="128" height="128" fill="#e0f2fe"/>
        <ellipse cx="64" cy="126" rx="44" ry="28" fill="${npc.profile.outfitHex}"/>
        <circle cx="64" cy="64" r="34" fill="${npc.profile.hairHex}"/>
        <circle cx="64" cy="68" r="28" fill="#f3c6a5"/>
        <path d="M36 58 Q64 34 92 58" fill="${npc.profile.hairHex}"/>
        <circle cx="52" cy="66" r="3.6" fill="#1e293b"/>
        <circle cx="76" cy="66" r="3.6" fill="#1e293b"/>
        ${blush}
        ${mouth}
      </svg>
    `;
  }

  public close(): void {
    if (this.overlayEl) {
      this.overlayEl.remove();
      this.overlayEl = null;
    }
    if (this.activeNpc) {
      const id = this.activeNpc.profile.id;
      this.activeNpc = null;
      this.player.setInputEnabled(true);
      this.events.emit('npc:dialogueClosed', { npcId: id });
    }
  }
}