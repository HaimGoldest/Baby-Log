import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isolated } from '../testing/fakes';
import type { NonEmpty } from './diff';
import { formatPush, toFcmData } from './formatter';
import type { BabyItem, EventItem, MeasurementItem, MilestoneItem } from './model';

const BABY_ID = 'baby-1';
const NAME = 'נועה';

function event(uid: string, categoryValue = 'האכלה', comment = ''): EventItem {
  return { kind: 'event', uid, createdByUid: 'author', categoryValue, comment };
}

function measurement(
  uid: string,
  values: Partial<Pick<MeasurementItem, 'weight' | 'height' | 'headMeasure'>> = {},
): MeasurementItem {
  return {
    kind: 'measurement',
    uid,
    createdByUid: 'author',
    weight: values.weight ?? null,
    height: values.height ?? null,
    headMeasure: values.headMeasure ?? null,
  };
}

function milestone(uid: string, description = 'צעד ראשון'): MilestoneItem {
  return { kind: 'milestone', uid, createdByUid: 'author', description };
}

function one(item: BabyItem): NonEmpty<BabyItem> {
  return [item];
}

describe('formatPush, one item', () => {
  it('formats an event without a note', () => {
    assert.deepEqual(formatPush(BABY_ID, NAME, one(event('e1'))), {
      title: `${isolated(NAME)} • האכלה`,
      body: 'נוסף אירוע: האכלה',
      route: '/baby-events?babyId=baby-1',
      babyId: BABY_ID,
      tag: 'event-e1',
      type: 'event',
    });
  });

  it('adds the note in parentheses, isolated from the Hebrew around it', () => {
    const push = formatPush(BABY_ID, NAME, one(event('e1', 'האכלה', 'bottle 120ml')));

    assert.equal(push.body, `נוסף אירוע: האכלה (${isolated('bottle 120ml')})`);
  });

  it('lists only the measurements that were taken', () => {
    const weightOnly = formatPush(BABY_ID, NAME, one(measurement('m1', { weight: 3.45 })));
    assert.deepEqual(weightOnly, {
      title: `${isolated(NAME)} • מעקב גדילה`,
      body: 'נוספה מדידה חדשה: משקל 3.45 ק"ג',
      route: '/growth-tracking?babyId=baby-1',
      babyId: BABY_ID,
      tag: 'measurement-m1',
      type: 'measurement',
    });

    const all = formatPush(
      BABY_ID,
      NAME,
      one(measurement('m2', { weight: 4, height: 52.5, headMeasure: 35.123 })),
    );
    assert.equal(all.body, 'נוספה מדידה חדשה: משקל 4 ק"ג, גובה 52.5 ס"מ, היקף ראש 35.12 ס"מ');

    const heightAndHead = formatPush(BABY_ID, NAME, one(measurement('m3', { height: 50, headMeasure: 34 })));
    assert.equal(heightAndHead.body, 'נוספה מדידה חדשה: גובה 50 ס"מ, היקף ראש 34 ס"מ');

    const none = formatPush(BABY_ID, NAME, one(measurement('m4')));
    assert.equal(none.body, 'נוספה מדידה חדשה');
  });

  it('formats a milestone, with a fallback when it has no description', () => {
    assert.deepEqual(formatPush(BABY_ID, NAME, one(milestone('s1'))), {
      title: `${isolated(NAME)} • אבן דרך חדשה`,
      body: isolated('צעד ראשון'),
      route: '/milestones?babyId=baby-1',
      babyId: BABY_ID,
      tag: 'milestone-s1',
      type: 'milestone',
    });

    assert.equal(formatPush(BABY_ID, NAME, one(milestone('s2', ''))).body, 'נוספה אבן דרך חדשה');
  });

  it('copes with a missing baby name or category', () => {
    assert.equal(formatPush(BABY_ID, '', one(event('e1'))).title, 'האכלה');
    const noCategory = formatPush(BABY_ID, NAME, one(event('e2', '')));
    assert.equal(noCategory.title, isolated(NAME));
    assert.equal(noCategory.body, 'נוסף אירוע חדש');
  });

  it('shortens a very long name and encodes the baby id in the route', () => {
    const longName = 'א'.repeat(80);
    const push = formatPush('id with/slash', longName, one(event('e1')));

    assert.equal(push.title, `${isolated(`${'א'.repeat(49)}…`)} • האכלה`);
    assert.equal(push.route, '/baby-events?babyId=id%20with%2Fslash');
  });
});

describe('formatPush, several items', () => {
  it('summarises items of one kind with that kind’s page', () => {
    const events = formatPush(BABY_ID, NAME, [event('e1'), event('e2')]);
    assert.equal(events.title, isolated(NAME));
    assert.equal(events.body, 'נוספו 2 אירועים חדשים');
    assert.equal(events.type, 'event');
    assert.equal(events.route, '/baby-events?babyId=baby-1');

    const measurements = formatPush(BABY_ID, NAME, [measurement('m1'), measurement('m2'), measurement('m3')]);
    assert.equal(measurements.body, 'נוספו 3 מדידות חדשות');
    assert.equal(measurements.route, '/growth-tracking?babyId=baby-1');

    const milestones = formatPush(BABY_ID, NAME, [milestone('s1'), milestone('s2')]);
    assert.equal(milestones.body, 'נוספו 2 אבני דרך חדשות');
    assert.equal(milestones.route, '/milestones?babyId=baby-1');
  });

  it('summarises mixed kinds as updates on the home page', () => {
    const push = formatPush(BABY_ID, NAME, [event('e1'), measurement('m1'), milestone('s1')]);

    assert.equal(push.body, 'נוספו 3 עדכונים חדשים');
    assert.equal(push.type, 'mixed');
    assert.equal(push.route, '/baby-events?babyId=baby-1');
  });

  it('gives the same items the same tag in any order, and other items another', () => {
    const tag = formatPush(BABY_ID, NAME, [event('e1'), milestone('s1')]).tag;

    assert.match(tag, /^batch-[0-9a-f]{32}$/);
    assert.equal(formatPush(BABY_ID, NAME, [milestone('s1'), event('e1')]).tag, tag);
    assert.notEqual(formatPush(BABY_ID, NAME, [event('e1'), milestone('s2')]).tag, tag);
  });

  it('falls back to the app name when the baby has none', () => {
    assert.equal(formatPush(BABY_ID, '', [event('e1'), event('e2')]).title, 'BabyLog');
  });
});

describe('toFcmData', () => {
  it('maps every field to a string and nothing else', () => {
    const push = formatPush(BABY_ID, NAME, one(event('e1')));
    const data = toFcmData(push);

    assert.deepEqual(Object.keys(data).sort(), ['babyId', 'body', 'route', 'tag', 'title', 'type']);
    assert.ok(Object.values(data).every((value) => typeof value === 'string'));
    assert.deepEqual(data, { ...push });
  });
});
