/* Transition steps and Milestones stay two modules, tied by hand (spec
   "Two modules, closely tied"). A tick only ticks; a milestone is made from a step's
   sheet through the milestone form, which stores the link; and the one milestone
   template that names a step asks before ticking it (ADR-0045). */

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import assert from 'node:assert/strict';
import { journalWithBuiltIns } from '../../../src/lib/data/journal/test-support.ts';
import { DEVICE_LOCAL_KEYS, isPreferenceKey } from '../../../src/lib/data/prefs/catalogue.ts';
import { portablePreferencePatch } from '../../../src/lib/data/prefs/portableShape.ts';
import { OFFERS, answerOffer } from '../../../src/lib/data/offers.ts';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const read = (path: string) => readFileSync(root + path, 'utf8');

describe('ticking a step does only that', () => {
  it('has no milestone offer to switch: the preference is gone', () => {
    expect(isPreferenceKey('roadmapMilestoneSyncEnabled')).toBe(false);
    expect(DEVICE_LOCAL_KEYS as readonly string[]).not.toContain('roadmapMilestoneSyncEnabled');
  });

  it('restores an archive whose preferences still name it, leaving it out', () => {
    /* It was device-local, so no archive should carry it, and a stray row left in a
       device's pref table is skipped on read (isPreferenceKey). */
    const patch = portablePreferencePatch({ roadmapMilestoneSyncEnabled: false, theme: 'dark' } as never);
    expect(Object.keys(patch)).not.toContain('roadmapMilestoneSyncEnabled');
    expect(patch.theme).toBe('dark');
  });

  it('opens no sheet on a tick', () => {
    const screen = read('src/routes/transition/roadmap/+page.svelte');
    expect(existsSync(root + 'src/lib/components/RoadmapMilestonePromptSheet.svelte')).toBe(false);
    expect(screen).not.toContain('RoadmapMilestonePromptSheet');
    expect(screen).not.toContain('offerMilestone');
    expect(screen).not.toContain('answerOffer(');
  });

  it('says a tick worked, with the way to the milestone form while the step has none', () => {
    const screen = read('src/routes/transition/roadmap/+page.svelte');
    expect(screen).toContain('toast(m.roadmap_step_ticked()');
    expect(screen).toContain('const made = stepMilestone(vocabulary.milestones, goalKey, pack.renamed);');
    expect(screen).toContain('actionLabel: m.roadmap_add_as_milestone()');
  });

  it('leaves a step\'s milestone alone when the step is unticked', async () => {
    const { journal } = await journalWithBuiltIns();
    await journal.roadmap.setGoalStatus('pl', 'pl-legal-court-fee', 'checked');
    const id = await journal.milestones.upsertMilestone({ name: 'Court fee paid', epochDay: 20200, roadmapGoalKey: 'pl-legal-court-fee' });

    await journal.roadmap.setGoalStatus('pl', 'pl-legal-court-fee', 'unchecked');

    const found = (await journal.milestones.getMilestones()).find((milestone) => milestone.id === id);
    assert.ok(found);
    expect(found.roadmapGoalKey).toBe('pl-legal-court-fee');
  });

  it('leaves a step ticked when its milestone is deleted', async () => {
    const { journal } = await journalWithBuiltIns();
    await journal.roadmap.setGoalStatus('pl', 'pl-legal-court-fee', 'checked');
    const id = await journal.milestones.upsertMilestone({ name: 'Court fee paid', epochDay: 20200, roadmapGoalKey: 'pl-legal-court-fee' });

    await journal.milestones.deleteMilestone(id);

    expect((await journal.milestones.getMilestones()).some((milestone) => milestone.id === id)).toBe(false);
    expect((await journal.roadmap.getGoalStatuses('pl'))['pl-legal-court-fee']).toBe('checked');
  });
});

describe('"Add as a milestone" on a step\'s sheet', () => {
  it('links to the milestone form with the step, or shows the step\'s milestone', () => {
    const screen = read('src/routes/transition/roadmap/+page.svelte');
    expect(screen).toContain('data-add-step-milestone');
    expect(screen).toContain('m.roadmap_add_as_milestone()');
    expect(screen).toContain("'/transition/milestones?step='");
    expect(screen).toContain('stepMilestone(vocabulary.milestones, selectedGoal.key, pack.renamed)');
  });

  it('prefills the milestone form from the step and saves the link', () => {
    const screen = read('src/routes/transition/milestones/+page.svelte');
    expect(screen).toContain("page.url.searchParams.get('step')");
    expect(screen).toContain('roadmapGoalKey: draft.roadmapGoalKey');
  });

  it('stores and keeps roadmapGoalKey through an edit', async () => {
    const { journal } = await journalWithBuiltIns();
    const id = await journal.milestones.upsertMilestone({ name: 'Initial name', epochDay: 20100, roadmapGoalKey: 'pl-legal-birth-certificate' });
    await journal.milestones.upsertMilestone({ id, name: 'Updated name', epochDay: 20105, roadmapGoalKey: 'pl-legal-birth-certificate' });

    const found = (await journal.milestones.getMilestones()).find((milestone) => milestone.id === id);
    assert.ok(found);
    expect([found.name, found.epochDay, found.roadmapGoalKey]).toEqual(['Updated name', 20105, 'pl-legal-birth-certificate']);
  });
});

describe('a milestone template asks before ticking its step (ADR-0045)', () => {
  it('ticks the step only on Tick', async () => {
    const { journal } = await journalWithBuiltIns();
    const offer = OFFERS['template-step-tick'];

    expect(await answerOffer(offer, { packKey: 'pl', goalKey: 'pl-legal-name-usc', formerKeys: [] }, 'decline', journal)).toBe(false);
    expect((await journal.roadmap.getGoalStatuses('pl'))['pl-legal-name-usc']).toBe(undefined);

    expect(await answerOffer(offer, { packKey: 'pl', goalKey: 'pl-legal-name-usc', formerKeys: [] }, 'confirm', journal)).toBe(true);
    expect((await journal.roadmap.getGoalStatuses('pl'))['pl-legal-name-usc']).toBe('checked');
  });

  it('asks after a template milestone is saved on the Milestones screen', () => {
    const screen = read('src/routes/transition/milestones/+page.svelte');
    expect(screen).toContain("OFFERS['template-step-tick']");
    expect(screen).toContain('templateStepToTick(');
    expect(screen).toContain('data-confirm-step-tick');
  });
});

describe('copy', () => {
  it('has the new words in English and Polish, and none of the old offer\'s', () => {
    const en = JSON.parse(read('messages/en.json'));
    const pl = JSON.parse(read('messages/pl.json'));
    expect([en.roadmap_title, pl.roadmap_title]).toEqual(['Transition steps', 'Kroki tranzycji']);
    expect([en.hub_group_transition, pl.hub_group_transition]).toEqual(['Transition', 'Tranzycja']);
    expect([en.roadmap_add_as_milestone, pl.roadmap_add_as_milestone]).toEqual(['Add as a milestone', 'Dodaj jako kamień milowy']);
    expect([en.ms_intro, pl.ms_intro]).toEqual([undefined, undefined]);
    for (const key of ['template_step_tick_q', 'template_step_tick_confirm', 'template_step_tick_sheet', 'roadmap_step_ticked']) {
      expect(en[key], `en.${key}`).toBeDefined();
      expect(pl[key], `pl.${key}`).toBeDefined();
    }
    for (const key of ['roadmap_milestone_prompt_sheet_title', 'roadmap_milestone_prompt_title', 'roadmap_milestone_sync_title', 'roadmap_milestone_sync_sub']) {
      expect(en[key], `en.${key}`).toBeUndefined();
      expect(pl[key], `pl.${key}`).toBeUndefined();
    }
  });
});
