import { DatabaseSync } from 'node:sqlite';
import { jpeg } from './picture-fixture';
// The API end to end, against the real Worker and a fresh local database: who's signed
// in, their profile and settings, exchange rates, their accounts and categories and the
// changes saved to them, and the safeguards every write passes.

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { LocalWorker } from './local-worker';
import { startLocalWorker } from './local-worker';
import { DEFAULT_CATEGORIES } from '../../shared/categories';
import { parseCsv, readExportRows } from '../../shared/csv-import';
import { rateDay } from '../../shared/rates';

let api: LocalWorker;
let n = 0;
// Fresh accounts for each test, so tests don't see each other's data
const person = (name: string) => `${name}${++n}@example.com`;

// Within the harness's own limits: migrations, then the Worker starting
beforeAll(async () => {
  api = await startLocalWorker();
}, 180_000);

// Each test sets the rates it needs
afterEach(() => api.rates.reset());

afterAll(() => api?.stop(), 30_000);

/**
 * Every setting as the redesign's boards draw it before anything is chosen (R-Set-Money,
 * R-Set-Adding, R-Set-Look, R-Set-Budgets): month from the 1st, week from Monday, keypad
 * first, the last account used, suggestions on, no time on entries, cobalt, expenses in
 * ink, everything on Home, Home first, carry-over on, the daily reminder on at 9:00 PM and
 * one day before a scheduled entry; no time zone until the app sends one; in ringgit
 */
const DESIGN_DEFAULTS = {
  currency: 'MYR',
  theme: 'auto',
  accent: 'cobalt',
  ratePreference: 'wise',
  weekStart: 'monday',
  monthStartMode: 'date',
  monthStartDay: 1,
  monthStartPayId: null,
  startScreen: 'home',
  homeDensity: 'everything',
  startWith: 'amount',
  defaultAccountId: null,
  suggestAsYouType: true,
  askForTime: false,
  expenseColour: 'ink',
  carryOverDefault: true,
  dailyReminder: true,
  reminderTime: '21:00',
  scheduledReminderDays: 1,
  timeZone: null,
  otherCurrencies: [],
  travelSense: true,
};

/**
 * A WebP picture's first bytes as the server reads them (RIFF, WEBP, a VP8 frame with its
 * size), padded to `length`, each one different by `seed`
 */
function webp(side: number, length = 600, seed = 1) {
  const bytes = new Uint8Array(length).fill(seed);
  const ascii = (at: number, text: string) =>
    [...text].forEach((c, i) => (bytes[at + i] = c.charCodeAt(0)));
  ascii(0, 'RIFF');
  ascii(8, 'WEBP');
  ascii(12, 'VP8 ');
  bytes.set([0x9d, 0x01, 0x2a], 23);
  bytes[26] = side & 0xff;
  bytes[27] = (side >> 8) & 0x3f;
  bytes[28] = side & 0xff;
  bytes[29] = (side >> 8) & 0x3f;
  return bytes;
}

describe('the profile picture', () => {
  const upload = (who: string, bytes: Uint8Array | string, type = 'image/webp') =>
    api.call(who, 'PUT', '/api/me/picture', bytes, { 'Content-Type': type });
  const getPicture = (who: string, headers: Record<string, string> = {}) =>
    api.raw(who, 'GET', '/api/me/picture?v=x', undefined, headers);
  const me = (who: string, headers: Record<string, string> = {}) =>
    api.call(who, 'GET', '/api/me', undefined, headers);

  it('keeps a chosen picture and serves it to its own account, privately', async () => {
    const who = person('pic');
    const bytes = webp(256);
    const saved = await upload(who, bytes);
    expect(saved.status).toBe(200);
    expect(saved.data).toMatchObject({
      email: who,
      picture: { source: 'upload', version: expect.any(Number) },
      googlePicture: false,
    });
    expect((await me(who)).data.picture).toEqual(saved.data.picture);

    const res = await getPicture(who);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/webp');
    expect(res.headers.get('Cache-Control')).toBe('private, no-cache');
    expect(res.headers.get('X-Image-Viewer')).toBe(who);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);

    // A browser holding this copy is told it's still good, without the bytes
    const etag = res.headers.get('ETag')!;
    expect(etag).toBe(`"upload-${saved.data.picture.version}"`);
    const again = await getPicture(who, { 'If-None-Match': etag });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');

    // A new one replaces it, under a new name
    const next = await upload(who, jpeg(), 'image/jpeg');
    expect(next.data.picture.version).toBeGreaterThan(saved.data.picture.version);
    const replaced = await getPicture(who, { 'If-None-Match': etag });
    expect(replaced.status).toBe(200);
    expect(replaced.headers.get('Content-Type')).toBe('image/jpeg');
  });

  it.each([
    [
      'image/png',
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mP4//8/AAX+Av4zEpUUAAAAAElFTkSuQmCC',
    ],
    ['image/webp', 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='],
  ])('keeps a small %s with readable dimensions', async (type, encoded) => {
    const who = person('pic');
    const image = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    expect((await upload(who, image, type)).status).toBe(200);
    const picture = await getPicture(who);
    expect(picture.headers.get('Content-Type')).toBe(type);
    expect(new Uint8Array(await picture.arrayBuffer())).toEqual(image);
  });

  it("never shows one account's picture to another, nor lets another change it", async () => {
    const who = person('pic');
    const other = person('other');
    await upload(who, webp(256));
    const theirs = await getPicture(other);
    expect(theirs.status).toBe(404);
    expect(theirs.headers.get('Content-Type')).toBe('application/json');
    expect((await me(other)).data.picture).toBeNull();

    // A picture sent as someone else than who's signed in changes nothing
    const refused = await api.call(other, 'PUT', '/api/me/picture', webp(256, 600, 9), {
      'Content-Type': 'image/webp',
      'X-Expected-Account': who,
    });
    expect(refused).toMatchObject({ status: 409, data: { code: 'account_mismatch' } });
    expect((await me(other)).data.picture).toBeNull();
    expect(new Uint8Array(await (await getPicture(who)).arrayBuffer())).toEqual(webp(256));
  });

  it.each<[string, () => Uint8Array | string, number]>([
    ['text that is not a picture', () => 'not a picture at all', 415],
    ['a GIF', () => new TextEncoder().encode('GIF89a' + 'x'.repeat(100)), 415],
    ['nothing', () => new Uint8Array(), 400],
    ['a picture with unreadable dimensions', () => jpeg().subarray(0, 8), 415],
    ['a picture with an empty side', () => webp(0), 415],
    ['a picture over 64 KB', () => webp(256, 64 * 1024 + 1), 413],
    ['a picture over 512 pixels on a side', () => webp(1024), 413],
  ])('refuses %s and keeps the picture there was', async (_what, body, status) => {
    const who = person('pic');
    await upload(who, webp(256));
    const res = await upload(who, body());
    expect(res.status).toBe(status);
    expect(typeof res.data.error).toBe('string');
    expect(new Uint8Array(await (await getPicture(who)).arrayBuffer())).toEqual(webp(256));
  });

  it('lets the chosen picture go, back to the initial', async () => {
    const who = person('pic');
    await upload(who, webp(256));
    const res = await api.call(who, 'PATCH', '/api/me', { picture: 'initial' });
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ picture: null, googlePicture: false });
    expect((await getPicture(who)).status).toBe(404);
    expect((await api.call(who, 'PATCH', '/api/me', { picture: 'sepia' })).status).toBe(400);
  });

  describe('from Google', () => {
    let pictures = 0;
    /** A Google picture of their own, as the sign-in names it (at 96px, as Google does) */
    const googlePicture = (bytes: Uint8Array, contentType = 'image/jpeg') => {
      const name = `a/photo${++pictures}`;
      api.google.set(`${name}=s256-c`, bytes, contentType);
      return { name, signIn: { 'X-Dev-Picture': `${api.google.base}${name}=s96-c` } };
    };

    /**
     * The profile once the Google picture is copied: the copy is made after the answer, so
     * it shows from the next start (asked again until then, a few seconds at most)
     */
    const copied = async (who: string, signIn: Record<string, string>) => {
      for (let i = 0; i < 50; i++) {
        const res = await me(who, signIn);
        if (res.data.googlePicture) return res;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error('The Google picture was never copied');
    };

    it("doesn't hold up the profile while Google is slow to answer", async () => {
      const who = person('google');
      const { name, signIn } = googlePicture(jpeg(800, 6));
      const path = `${name}=s256-c`;
      const held = api.google.hold(path);
      try {
        const first = await me(who, signIn);
        expect(first.data).toMatchObject({ email: who, picture: null, googlePicture: false });
        await expect.poll(() => api.google.asked(path), { timeout: 10_000 }).toBe(1);
      } finally {
        held.release();
      }
      // Only the first request names the picture, so polling cannot start a second copy.
      expect((await copied(who, {})).data.picture).toMatchObject({ source: 'google' });
    });

    it("isn't asked for again on every start after it couldn't be had", async () => {
      const who = person('google');
      const gone = { 'X-Dev-Picture': `${api.google.base}a/gone${++pictures}=s96-c` };
      await me(who, gone);
      // Each start: the first asks, the rest wait a while
      for (let i = 0; i < 3; i++) {
        await new Promise((r) => setTimeout(r, 100));
        await me(who, gone);
      }
      expect(api.google.asked(`a/gone${pictures}=s256-c`)).toBe(1);
    });

    it('shows the Google picture by default, copied once at 256px', async () => {
      const who = person('google');
      const bytes = jpeg(800, 7);
      const { name, signIn } = googlePicture(bytes);
      const first = await copied(who, signIn);
      expect(first.data).toMatchObject({
        picture: { source: 'google', version: expect.any(Number) },
        googlePicture: true,
      });
      const res = await getPicture(who);
      expect(res.headers.get('Content-Type')).toBe('image/jpeg');
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);

      // Not fetched again while the sign-in names the same picture
      expect((await me(who, signIn)).data.picture).toEqual(first.data.picture);
      expect(api.google.asked(`${name}=s256-c`)).toBe(1);
      expect(api.google.asked(`${name}=s96-c`)).toBe(0);
    });

    it('a chosen picture shows over it; it comes back, or the initial, when that goes', async () => {
      const who = person('google');
      const { signIn } = googlePicture(jpeg(800, 7));
      await copied(who, signIn);
      await upload(who, webp(256));
      expect((await me(who, signIn)).data).toMatchObject({
        picture: { source: 'upload' },
        googlePicture: true,
      });

      const initial = await api.call(who, 'PATCH', '/api/me', { picture: 'initial' });
      expect(initial.data).toMatchObject({ picture: null, googlePicture: true });
      expect((await me(who, signIn)).data.picture).toBeNull();
      expect((await getPicture(who)).status).toBe(404);

      const google = await api.call(who, 'PATCH', '/api/me', { picture: 'google' });
      expect(google.data).toMatchObject({ picture: { source: 'google' }, googlePicture: true });
      expect(new Uint8Array(await (await getPicture(who)).arrayBuffer())).toEqual(jpeg(800, 7));
    });

    it('copies it again when the sign-in names a new one', async () => {
      const who = person('google');
      await copied(who, googlePicture(jpeg(800, 7)).signIn);
      const before = (await me(who)).data.picture;
      const next = googlePicture(jpeg(900, 8));
      await me(who, next.signIn);
      let after = before;
      for (let i = 0; i < 50 && after.version === before.version; i++) {
        await new Promise((r) => setTimeout(r, 100));
        after = (await me(who, next.signIn)).data.picture;
      }
      expect(after.version).toBeGreaterThan(before.version);
      expect(new Uint8Array(await (await getPicture(who)).arrayBuffer())).toEqual(jpeg(900, 8));
    });

    it('takes nothing that is not a picture, nor from anywhere but Google', async () => {
      // Each is looked at once the answer has gone, and still leaves the initial after
      const settled = async (who: string, signIn: Record<string, string>) => {
        await me(who, signIn);
        await new Promise((r) => setTimeout(r, 500));
        return (await me(who, signIn)).data;
      };
      const who = person('google');
      const page = googlePicture(new TextEncoder().encode('<html>nope</html>'), 'text/html');
      expect(await settled(who, page.signIn)).toMatchObject({
        picture: null,
        googlePicture: false,
      });
      expect(api.google.asked(`${page.name}=s256-c`)).toBe(1);

      const elsewhere = person('google');
      const name = `a/photo${++pictures}`;
      api.google.set(`${name}=s256-c`, jpeg(), 'image/jpeg');
      const address = `${api.base}/elsewhere/${name}=s96-c`;
      expect(await settled(elsewhere, { 'X-Dev-Picture': address })).toMatchObject({
        picture: null,
        googlePicture: false,
      });
      expect(api.google.asked(`${name}=s256-c`)).toBe(0);

      // And a Google picture that can't be reached leaves the initial
      const missing = person('google');
      const gone = { 'X-Dev-Picture': `${api.google.base}a/missing=s96-c` };
      expect(await settled(missing, gone)).toMatchObject({ picture: null });
    });
  });
});

describe('the profile', () => {
  it('starts with the defaults, before anything is saved', async () => {
    const me = person('me');
    const { status, data } = await api.call(me, 'GET', '/api/me');
    expect(status).toBe(200);
    expect(data).toEqual({
      email: me,
      displayName: null,
      settings: DESIGN_DEFAULTS,
      conversion: null,
      picture: null,
      googlePicture: false,
    });
  });

  it('saves a display name and settings, for that account alone', async () => {
    const me = person('me');
    const other = person('other');
    const saved = await api.call(me, 'PATCH', '/api/me', {
      displayName: '  Mei  ',
      settings: { theme: 'light' },
    });
    expect(saved.status).toBe(200);
    expect(saved.data).toMatchObject({ displayName: 'Mei', settings: { theme: 'light' } });
    // A later change keeps what it doesn't name
    await api.call(me, 'PATCH', '/api/me', { settings: { accent: 'plum' } });
    expect((await api.call(me, 'GET', '/api/me')).data).toMatchObject({
      displayName: 'Mei',
      settings: { theme: 'light', accent: 'plum', ratePreference: 'wise' },
    });
    expect((await api.call(other, 'GET', '/api/me')).data.displayName).toBeNull();
    // An empty name clears it
    await api.call(me, 'PATCH', '/api/me', { displayName: '' });
    expect((await api.call(me, 'GET', '/api/me')).data.displayName).toBeNull();
  });

  it.each<[string, object]>([
    ['an unknown setting', { settings: { sidebarOpen: false } }],
    ['a theme that does not exist', { settings: { theme: 'sepia' } }],
    ['a rate source that does not exist', { settings: { ratePreference: 'xe' } }],
    ['settings that are not a list of settings', { settings: ['theme'] }],
    ['a name that is too long', { displayName: 'x'.repeat(33) }],
    ['a name that is not text', { displayName: 42 }],
  ])('refuses %s and saves nothing', async (_what, patch) => {
    const me = person('me');
    await api.call(me, 'PATCH', '/api/me', { displayName: 'Mei' });
    const res = await api.call(me, 'PATCH', '/api/me', patch);
    expect(res.status).toBe(400);
    expect(typeof res.data.error).toBe('string');
    expect((await api.call(me, 'GET', '/api/me')).data).toMatchObject({
      displayName: 'Mei',
      settings: { theme: 'auto', ratePreference: 'wise' },
    });
  });

  describe("the redesign's settings", () => {
    let ids = 0;
    /** A fresh row id, as the app makes them: 16 hex characters */
    const rowId = () => (++ids).toString(16).padStart(16, 'e');
    /** Sends ledger changes as `who`, each saved or the test stops there */
    const send = async (who: string, changes: unknown[]) => {
      const res = await api.call(who, 'POST', '/api/changes', {
        changes,
        ids: changes.map(() => rowId()),
      });
      expect(res).toEqual({ status: 200, data: { ok: true } });
    };
    const settings = async (who: string) => (await api.call(who, 'GET', '/api/me')).data.settings;
    const save = (who: string, patch: Record<string, unknown>) =>
      api.call(who, 'PATCH', '/api/me', { settings: patch });
    const addAccount = (id: string) => ({
      op: 'addAccount',
      account: { id, name: 'Maybank', kind: 'bank', openingCents: 0 },
    });
    /** A scheduled item repeating on the 25th, salary unless told otherwise */
    const addScheduled = (id: string, accountId: string, more: Record<string, unknown> = {}) => ({
      op: 'addRecurring',
      recurring: {
        id,
        kind: 'income',
        accountId,
        toAccountId: null,
        amountCents: 500_000,
        categoryId: DEFAULT_CATEGORIES.find((c) => c.name === 'Salary')!.id,
        payee: 'Salary',
        schedule: 'monthly',
        day: 25,
        startDate: '2025-10-25',
        ...more,
      },
    });

    it('saves every one of them, each read back as saved', async () => {
      const me = person('me');
      const chosen = {
        accent: 'graphite',
        weekStart: 'sunday',
        monthStartDay: 31,
        startScreen: 'activity',
        homeDensity: 'essentials',
        startWith: 'category',
        suggestAsYouType: false,
        askForTime: true,
        expenseColour: 'red',
        carryOverDefault: false,
        dailyReminder: false,
        reminderTime: '07:45',
        scheduledReminderDays: null,
        timeZone: 'Asia/Kathmandu',
        otherCurrencies: ['THB', 'USD'],
        travelSense: false,
      };
      const saved = await save(me, chosen);
      expect(saved.status).toBe(200);
      expect(saved.data.settings).toEqual({ ...DESIGN_DEFAULTS, ...chosen });
      expect(await settings(me)).toEqual({ ...DESIGN_DEFAULTS, ...chosen });
      // A later change keeps what it doesn't name, and someone else still has the defaults
      await save(me, { monthStartDay: 28, scheduledReminderDays: 7, startScreen: 'plan' });
      expect(await settings(me)).toEqual({
        ...DESIGN_DEFAULTS,
        ...chosen,
        monthStartDay: 28,
        scheduledReminderDays: 7,
        startScreen: 'plan',
      });
      expect(await settings(person('other'))).toEqual(DESIGN_DEFAULTS);
    });

    it.each<[string, Record<string, unknown>]>([
      ['the accent green', { accent: 'green' }],
      ['the accent plum', { accent: 'plum' }],
      ['the accent rust', { accent: 'rust' }],
      ['the month from the 28th', { monthStartDay: 28 }],
      ['the reminder at midnight', { reminderTime: '00:00' }],
      ['the reminder at 11:59 PM', { reminderTime: '23:59' }],
      ['the time zone UTC', { timeZone: 'UTC' }],
      ['the time zone Asia/Kuala_Lumpur', { timeZone: 'Asia/Kuala_Lumpur' }],
      [
        'the time zone America/Argentina/Buenos_Aires',
        { timeZone: 'America/Argentina/Buenos_Aires' },
      ],
    ])('saves %s', async (_what, patch) => {
      const me = person('me');
      expect((await save(me, patch)).status).toBe(200);
      expect(await settings(me)).toEqual({ ...DESIGN_DEFAULTS, ...patch });
    });

    it.each<[string, Record<string, unknown>]>([
      ['an accent from before the redesign', { accent: 'blurple' }],
      ['another accent from before the redesign', { accent: 'teal' }],
      ['a week starting on Saturday', { weekStart: 'saturday' }],
      ['a month starting some other way', { monthStartMode: 'weekly' }],
      ['a month starting on day 0', { monthStartDay: 0 }],
      ['a month starting on the 29th', { monthStartDay: 29 }],
      ['a month starting on the 30th', { monthStartDay: 30 }],
      ['a month starting on the 32nd', { monthStartDay: 32 }],
      ['a month starting on day 1.5', { monthStartDay: 1.5 }],
      ['a month starting on the day as text', { monthStartDay: '1' }],
      ['a pay that is not a row id', { monthStartPayId: 'salary' }],
      ['a start screen that does not exist', { startScreen: 'accounts' }],
      ['a Home that is neither', { homeDensity: 'compact' }],
      ['a keypad starting on the payee', { startWith: 'payee' }],
      ['an account that is not a row id', { defaultAccountId: 'wallet' }],
      ['suggestions as text', { suggestAsYouType: 'yes' }],
      ['suggestions as a number', { suggestAsYouType: 1 }],
      ['asking for a time as nothing', { askForTime: null }],
      ['expenses in blue', { expenseColour: 'blue' }],
      ['carry-over as a number', { carryOverDefault: 0 }],
      ['the daily reminder as text', { dailyReminder: 'on' }],
      ['a reminder at 24:00', { reminderTime: '24:00' }],
      ['a reminder at 9:00', { reminderTime: '9:00' }],
      ['a reminder at 21:60', { reminderTime: '21:60' }],
      ['a reminder with seconds', { reminderTime: '21:00:00' }],
      ['a reminder time as a number', { reminderTime: 2100 }],
      ['a reminder 0 days before', { scheduledReminderDays: 0 }],
      ['a reminder 8 days before', { scheduledReminderDays: 8 }],
      ['a reminder 1.5 days before', { scheduledReminderDays: 1.5 }],
      ['a time zone that does not exist', { timeZone: 'Mars/Olympus_Mons' }],
      ['a time zone written as an offset', { timeZone: '+05:45' }],
      ['an empty time zone', { timeZone: '' }],
      ['a time zone that is too long', { timeZone: `Asia/${'x'.repeat(60)}` }],
      ['a time zone as a number', { timeZone: 545 }],
      ['no time zone', { timeZone: null }],
      ['a good setting beside a bad one', { weekStart: 'sunday', reminderTime: '25:00' }],
    ])('refuses %s and saves nothing', async (_what, patch) => {
      const me = person('me');
      await save(me, { theme: 'dark' });
      const res = await save(me, patch);
      expect(res.status).toBe(400);
      expect(typeof res.data.error).toBe('string');
      expect(await settings(me)).toEqual({ ...DESIGN_DEFAULTS, theme: 'dark' });
    });

    it('uses one of your own accounts by default, but not an archived one', async () => {
      const me = person('me');
      const other = person('other');
      const [mine, archived, theirs] = [rowId(), rowId(), rowId()];
      await send(me, [addAccount(mine), addAccount(archived)]);
      await send(me, [{ op: 'archiveAccount', id: archived, archived: true }]);
      await send(other, [addAccount(theirs)]);

      const notFound = { status: 404, data: { error: 'Account not found' } };
      expect(await save(me, { defaultAccountId: theirs })).toEqual(notFound);
      expect(await save(me, { defaultAccountId: rowId() })).toEqual(notFound);
      expect(await save(me, { defaultAccountId: archived })).toEqual({
        status: 400,
        data: { error: 'That account is archived' },
      });
      expect((await settings(me)).defaultAccountId).toBeNull();

      expect((await save(me, { defaultAccountId: mine })).status).toBe(200);
      expect((await settings(me)).defaultAccountId).toBe(mine);
      // Back to the last one used
      expect((await save(me, { defaultAccountId: null })).status).toBe(200);
      expect((await settings(me)).defaultAccountId).toBeNull();
    });

    it('goes back to the last account used once the chosen one is archived', async () => {
      const me = person('me');
      const [chosen, kept] = [rowId(), rowId()];
      await send(me, [addAccount(chosen), addAccount(kept)]);
      expect((await save(me, { defaultAccountId: chosen })).status).toBe(200);
      // Archiving another account leaves the choice alone
      await send(me, [{ op: 'archiveAccount', id: kept, archived: true }]);
      expect((await settings(me)).defaultAccountId).toBe(chosen);
      await send(me, [{ op: 'archiveAccount', id: chosen, archived: true }]);
      expect((await settings(me)).defaultAccountId).toBeNull();
      // and bringing it back doesn't choose it again
      await send(me, [{ op: 'archiveAccount', id: chosen, archived: false }]);
      expect((await settings(me)).defaultAccountId).toBeNull();
    });

    it('starts the month on payday only from one of your own running monthly pays', async () => {
      const me = person('me');
      const other = person('other');
      const [account, theirAccount] = [rowId(), rowId()];
      const [pay, bill, weekly, stopped, theirs] = [rowId(), rowId(), rowId(), rowId(), rowId()];
      await send(me, [
        addAccount(account),
        addScheduled(pay, account),
        addScheduled(bill, account, {
          kind: 'expense',
          categoryId: DEFAULT_CATEGORIES.find((c) => c.name === 'Bills')!.id,
          payee: 'TNB',
        }),
        addScheduled(weekly, account, { schedule: 'weekly', day: 5, startDate: '2025-10-24' }),
        addScheduled(stopped, account),
      ]);
      await send(me, [{ op: 'archiveRecurring', id: stopped, archived: true }]);
      await send(other, [addAccount(theirAccount), addScheduled(theirs, theirAccount)]);

      const refused = (error: string) => ({ status: 400, data: { error } });
      // Payday needs a pay to follow
      expect(await save(me, { monthStartMode: 'payday' })).toEqual(
        refused('Pick the pay the month starts on'),
      );
      // Someone else's, or none at all, is not found; a bill, a weekly pay or a stopped
      // one can't start the month, each for its own reason
      const notFound = { status: 404, data: { error: 'Repeating item not found' } };
      expect(await save(me, { monthStartMode: 'payday', monthStartPayId: theirs })).toEqual(
        notFound,
      );
      expect(await save(me, { monthStartPayId: rowId() })).toEqual(notFound);
      expect(await save(me, { monthStartMode: 'payday', monthStartPayId: bill })).toEqual(
        refused('The month can start only on income'),
      );
      expect(await save(me, { monthStartMode: 'payday', monthStartPayId: weekly })).toEqual(
        refused('The month can start only on a monthly pay'),
      );
      expect(await save(me, { monthStartMode: 'payday', monthStartPayId: stopped })).toEqual(
        refused('That pay no longer repeats'),
      );
      expect(await settings(me)).toEqual(DESIGN_DEFAULTS);

      // The pay and the mode together
      expect((await save(me, { monthStartMode: 'payday', monthStartPayId: pay })).status).toBe(200);
      expect(await settings(me)).toMatchObject({ monthStartMode: 'payday', monthStartPayId: pay });
      // While the month starts on payday, its pay can't be taken away
      expect((await save(me, { monthStartPayId: null })).status).toBe(400);
      // Back to a date, which keeps the pay picked for next time
      expect((await save(me, { monthStartMode: 'date' })).status).toBe(200);
      expect(await settings(me)).toMatchObject({
        monthStartMode: 'date',
        monthStartDay: 1,
        monthStartPayId: pay,
      });
      // and then on payday again with no pay named
      expect((await save(me, { monthStartMode: 'payday' })).status).toBe(200);
      expect((await settings(me)).monthStartMode).toBe('payday');
    });

    it.each<[string, (pay: string) => unknown]>([
      ['stops', (pay) => ({ op: 'archiveRecurring', id: pay, archived: true })],
      [
        'changes to weekly',
        (pay) => ({
          op: 'updateRecurring',
          id: pay,
          schedule: 'weekly',
          day: 5,
          nextDue: '2025-10-24',
        }),
      ],
    ])(
      'starts the month on its day again once the pay %s, keeping the pay',
      async (_what, change) => {
        const me = person('me');
        const [account, pay, other] = [rowId(), rowId(), rowId()];
        await send(me, [
          addAccount(account),
          addScheduled(pay, account),
          addScheduled(other, account),
        ]);
        expect(
          (await save(me, { monthStartMode: 'payday', monthStartPayId: pay, monthStartDay: 15 }))
            .status,
        ).toBe(200);
        // Another pay changing leaves it alone
        await send(me, [change(other)]);
        expect((await settings(me)).monthStartMode).toBe('payday');

        await send(me, [change(pay)]);
        expect(await settings(me)).toMatchObject({
          monthStartMode: 'date',
          monthStartDay: 15,
          monthStartPayId: pay,
        });
        // Payday can't come back while its pay no longer fits
        expect((await save(me, { monthStartMode: 'payday' })).status).toBe(400);
        expect((await settings(me)).monthStartMode).toBe('date');
      },
    );
  });
});

describe('exchange rates', () => {
  // The Worker keeps the rates it fetches for hours, for every test after: these tests
  // look at which service a rate came from, so each uses currencies of its own
  it('converts with Wise, falls back to Frankfurter, and says when neither has a rate', async () => {
    const me = person('me');
    const [first, second] = [api.rates.newCurrency(), api.rates.newCurrency()];
    api.rates.set(first, 'MYR', 4.2);
    const res = await api.call(
      me,
      'GET',
      `/api/rates?from=${first.toLowerCase()}&to=MYR&amount=10.5`,
    );
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ from: first, to: 'MYR', rate: 4.2, source: 'wise' });
    expect(res.data.convertedCents).toBe(4410);

    api.rates.set(second, 'MYR', 3.3);
    api.rates.down('wise', true);
    const fallback = await api.call(me, 'GET', `/api/rates?from=${second}&to=MYR`);
    api.rates.down('wise', false);
    expect(fallback.data).toMatchObject({ rate: 3.3, source: 'frankfurter' });

    expect((await api.call(me, 'GET', '/api/rates?from=XXX&to=MYR')).status).toBe(503);
  });

  it('uses the rate source each person picked', async () => {
    const wiseFan = person('wisefan');
    const ecbFan = person('ecbfan');
    const nzd = api.rates.newCurrency();
    // The two services differ, so each answer shows where it came from
    api.rates.set(nzd, 'MYR', 2.75, 'wise');
    api.rates.set(nzd, 'MYR', 2.7, 'frankfurter');
    await api.call(ecbFan, 'PATCH', '/api/me', { settings: { ratePreference: 'ecb' } });
    expect((await api.call(ecbFan, 'GET', `/api/rates?from=${nzd}&to=MYR`)).data).toMatchObject({
      rate: 2.7,
      source: 'frankfurter',
    });
    expect((await api.call(wiseFan, 'GET', `/api/rates?from=${nzd}&to=MYR`)).data).toMatchObject({
      rate: 2.75,
      source: 'wise',
    });
  });

  it("gives an earlier day's rate, said to be from that day", async () => {
    const me = person('me');
    const cur = api.rates.newCurrency();
    const at = Date.parse(`${rateDay(Date.now() - 3 * 864e5)}T12:00:00Z`);
    api.rates.set(cur, 'MYR', 4);
    api.rates.setOn(rateDay(at), cur, 'MYR', 3);
    const res = await api.call(me, 'GET', `/api/rates?from=${cur}&to=MYR&at=${at}`);
    expect(res.data).toMatchObject({ rate: 3, source: 'frankfurter', fetchedAt: at });
  });

  it.each([
    'from=US&to=MYR',
    'from=USD&to=MYR&amount=-1',
    'from=USD&to=MYR&amount=abc',
    'from=USD&to=MYR&amount=1000000001',
    `from=USD&to=MYR&at=${Date.now() + 7 * 864e5}`,
    'from=USD&to=MYR&at=0',
  ])('refuses %s', async (query) => {
    expect((await api.call(person('me'), 'GET', `/api/rates?${query}`)).status).toBe(400);
  });
});

describe('safeguards', () => {
  it('refuses changes started by another site, but not reads or the app itself', async () => {
    const me = person('me');
    const rename = (headers: Record<string, string>) =>
      api.call(me, 'PATCH', '/api/me', { displayName: 'Taken' }, headers);
    expect((await rename({ 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
    expect((await rename({ Origin: 'https://evil.example' })).status).toBe(403);
    expect((await api.call(me, 'GET', '/api/me')).data.displayName).toBeNull();
    // The same write from the app's own page goes through, whichever header says so
    expect((await rename({ Origin: api.base })).status).toBe(200);
    expect((await rename({ 'Sec-Fetch-Site': 'same-origin' })).status).toBe(200);
    // Reads are fine from anywhere
    expect(
      (await api.call(me, 'GET', '/api/me', undefined, { 'Sec-Fetch-Site': 'cross-site' })).status,
    ).toBe(200);
  });

  it('limits how many changes an account makes a minute, but never reading', async () => {
    const busy = person('busy');
    // Write until refused. The limit counts per minute window, and a run can straddle
    // two windows, so up to 130 writes: at least one window then sees more than 60.
    let accepted = 0;
    let refused = false;
    for (let i = 0; i < 130 && !refused; i++) {
      const theme = i % 2 === 0 ? 'light' : 'dark';
      const { status } = await api.call(busy, 'PATCH', '/api/me', { settings: { theme } });
      if (status === 429) refused = true;
      else if (status === 200) accepted++;
    }
    expect(refused).toBe(true);
    expect(accepted).toBeGreaterThanOrEqual(60);
    expect((await api.call(busy, 'GET', '/api/me')).status).toBe(200);
    // Someone else isn't held back
    expect((await api.call(person('calm'), 'PATCH', '/api/me', { displayName: 'C' })).status).toBe(
      200,
    );
  });

  it('turns away request bodies that are too large, or are not JSON', async () => {
    const me = person('me');
    const huge = await api.call(me, 'PATCH', '/api/me', { displayName: 'x'.repeat(300_000) });
    expect(huge.status).toBe(413);
    const garbled = await api.call(me, 'PATCH', '/api/me', '{not json', {
      'Content-Type': 'application/json',
    });
    expect(garbled).toEqual({ status: 400, data: { error: 'Invalid JSON' } });
  });

  it('answers unknown API paths with a JSON 404', async () => {
    const res = await api.call(person('x'), 'GET', '/api/nope');
    expect(res.status).toBe(404);
    expect(res.data.error).toBe('Not found');
  });
});

describe('saying whose a write is', () => {
  it('refuses a write made as another account before changing anything', async () => {
    const me = person('me');
    const other = person('other');
    const renameAs = (expected: string) =>
      api.call(me, 'PATCH', '/api/me', { displayName: 'Mei' }, { 'X-Expected-Account': expected });

    const refused = await renameAs(other);
    expect(refused).toEqual({
      status: 409,
      data: { error: 'Signed in as someone else.', code: 'account_mismatch' },
    });
    expect((await api.call(me, 'GET', '/api/me')).data.displayName).toBeNull();

    // The account signed in, however it's written, is saved
    expect((await renameAs(` ${me.toUpperCase()} `)).status).toBe(200);
    expect((await api.call(me, 'GET', '/api/me')).data.displayName).toBe('Mei');
  });

  it('keeps an older client’s change unsaved until it can name the account', async () => {
    const who = person('me');
    const response = await fetch(api.base + '/api/me', {
      method: 'PATCH',
      headers: { 'X-Dev-User': who, 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Mei' }),
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'client_update_required' });
    expect((await api.call(who, 'GET', '/api/me')).data.displayName).toBeNull();
  });

  it('identifies the signed-in viewer and keeps their JSON and refusals out of HTTP caches', async () => {
    const who = person('me');
    const expected = { 'X-Expected-Account': person('previous') };
    const discovery = await api.raw(who, 'GET', '/api/me', undefined, expected);
    expect(discovery.status).toBe(200);
    expect(discovery.headers.get('X-Account')).toBe(who);
    expect(discovery.headers.get('Cache-Control')).toBe('private, no-store');

    for (const path of ['/api/accounts', '/api/export']) {
      const refused = await api.raw(who, 'GET', path, undefined, expected);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ code: 'account_mismatch' });
      expect(refused.headers.get('Cache-Control')).toBe('private, no-store');
      const own = await api.raw(who, 'GET', path, undefined, { 'X-Expected-Account': who });
      expect(own.status).toBe(200);
      expect(own.headers.get('X-Account')).toBe(who);
      await own.arrayBuffer();
    }
  });
});

describe('accounts', () => {
  let ids = 0;
  /** A fresh row id, as the app makes them: 16 hex characters */
  const rowId = () => (++ids).toString(16).padStart(16, 'a');
  const add = (id: string, name: string, kind = 'bank', openingCents = 0) => ({
    op: 'addAccount',
    account: { id, name, kind, openingCents },
  });
  /** Sends changes as `who`, each with an id of its own unless given */
  const send = (who: string, changes: unknown[], changeIds = changes.map(() => rowId())) =>
    api.call(who, 'POST', '/api/changes', { changes, ids: changeIds });
  const list = async (who: string) => {
    const res = await api.call(who, 'GET', '/api/accounts');
    expect(res.status).toBe(200);
    return res.data.accounts as { id: string; name: string; [k: string]: unknown }[];
  };

  it('starts with none', async () => {
    expect(await list(person('me'))).toEqual([]);
  });

  it('adds accounts, listed in the order they were added with their balances', async () => {
    const me = person('me');
    const [wallet, bank, card] = [rowId(), rowId(), rowId()];
    expect(await send(me, [add(wallet, '  Wallet ', 'cash', 5_000)])).toEqual({
      status: 200,
      data: { ok: true },
    });
    await send(me, [add(bank, 'Maybank', 'bank', 123_456), add(card, 'Visa', 'card', -12_000)]);
    expect(await list(me)).toEqual([
      {
        id: wallet,
        name: 'Wallet',
        kind: 'cash',
        currency: 'MYR',
        openingCents: 5_000,
        balanceCents: 5_000,
        position: 0,
        archived: false,
        archivedAt: null,
        // The day tracking began, which an import's older rows are compared with
        createdAt: expect.any(Number),
      },
      expect.objectContaining({ id: bank, position: 1, balanceCents: 123_456 }),
      expect.objectContaining({ id: card, kind: 'card', position: 2, balanceCents: -12_000 }),
    ]);
  });

  it('renames an account and changes its opening balance, keeping what it is not told', async () => {
    const me = person('me');
    const id = rowId();
    await send(me, [add(id, 'Wallet', 'cash', 1_000)]);
    await send(me, [{ op: 'updateAccount', id, name: 'Purse' }]);
    expect((await list(me))[0]).toMatchObject({ name: 'Purse', openingCents: 1_000 });
    await send(me, [{ op: 'updateAccount', id, openingCents: -250 }]);
    expect((await list(me))[0]).toMatchObject({
      name: 'Purse',
      kind: 'cash',
      openingCents: -250,
      balanceCents: -250,
    });
  });

  // A card added by mistake becomes a bank account: the cents kept stay as they were, so
  // what was owed now reads below zero until the person corrects the opening balance
  it("changes an account's kind, keeping its opening balance unless told", async () => {
    const me = person('me');
    const id = rowId();
    await send(me, [add(id, 'Visa', 'card', -50_000)]);
    expect(await send(me, [{ op: 'updateAccount', id, kind: 'bank' }])).toEqual({
      status: 200,
      data: { ok: true },
    });
    expect((await list(me))[0]).toMatchObject({
      name: 'Visa',
      kind: 'bank',
      openingCents: -50_000,
      balanceCents: -50_000,
    });
    // Made as someone else signed in: refused, the kind left as it was
    const asOther = await api.call(
      me,
      'POST',
      '/api/changes',
      { changes: [{ op: 'updateAccount', id, kind: 'cash' }], ids: [rowId()] },
      { 'X-Expected-Account': person('other') },
    );
    expect(asOther).toMatchObject({ status: 409, data: { code: 'account_mismatch' } });
    expect((await list(me))[0]).toMatchObject({ kind: 'bank' });
    // The kind and the opening balance in one save
    await send(me, [{ op: 'updateAccount', id, kind: 'ewallet', openingCents: 50_000 }]);
    expect((await list(me))[0]).toMatchObject({
      kind: 'ewallet',
      openingCents: 50_000,
      balanceCents: 50_000,
    });
  });

  it('archives an account and brings it back, listed all along', async () => {
    const me = person('me');
    const id = rowId();
    await send(me, [add(id, 'Old card', 'card')]);
    await send(me, [{ op: 'archiveAccount', id, archived: true }]);
    expect(await list(me)).toEqual([expect.objectContaining({ id, archived: true })]);
    await send(me, [{ op: 'archiveAccount', id, archived: false }]);
    expect(await list(me)).toEqual([expect.objectContaining({ id, archived: false })]);
  });

  // "archived Jun 2" on Accounts: when it was archived, kept as the server saved it (ms),
  // its first day kept while it stays archived, and none once it's running again
  it('keeps when an account was archived, until it is brought back', async () => {
    const me = person('me');
    const [old, kept] = [rowId(), rowId()];
    await send(me, [add(old, 'Old card', 'card'), add(kept, 'Kept')]);
    const at = async (id: string) => (await list(me)).find((a) => a.id === id)?.archivedAt;
    expect(await at(old)).toBeNull();

    const before = Date.now();
    await send(me, [{ op: 'archiveAccount', id: old, archived: true }]);
    const first = await at(old);
    expect(typeof first).toBe('number');
    expect(first).toBeGreaterThanOrEqual(before);
    expect(first).toBeLessThanOrEqual(Date.now());
    // Another account is untouched
    expect(await at(kept)).toBeNull();

    // Archived again, or renamed while archived: still the day it was first archived
    await new Promise((r) => setTimeout(r, 5));
    await send(me, [{ op: 'archiveAccount', id: old, archived: true }]);
    await send(me, [{ op: 'updateAccount', id: old, name: 'Older card' }]);
    expect(await at(old)).toBe(first);

    await send(me, [{ op: 'archiveAccount', id: old, archived: false }]);
    expect((await list(me)).find((a) => a.id === old)).toMatchObject({
      archived: false,
      archivedAt: null,
    });

    // Archived and brought back in one batch: running, with no day
    await send(me, [
      { op: 'archiveAccount', id: kept, archived: true },
      { op: 'archiveAccount', id: kept, archived: false },
    ]);
    expect(await at(kept)).toBeNull();
  });

  // One archived before migration 0008 kept no day; archiving it again (two devices, or an
  // outbox sent late) must not give it today's, which would be a day it wasn't archived
  it('keeps no day on an account archived before the day was kept, archived again', async () => {
    const me = person('me');
    const id = rowId();
    await send(me, [add(id, 'Old')]);
    await send(me, [{ op: 'archiveAccount', id, archived: true }]);
    await api.sql('UPDATE accounts SET archived_at = NULL WHERE email = ? AND id = ?', me, id);
    expect((await send(me, [{ op: 'archiveAccount', id, archived: true }])).status).toBe(200);
    expect((await list(me))[0]).toMatchObject({ archived: true, archivedAt: null });
  });

  it("never sets another person's archived day", async () => {
    const me = person('me');
    const other = person('other');
    const theirs = rowId();
    await send(other, [add(theirs, 'Savings')]);
    expect((await send(me, [{ op: 'archiveAccount', id: theirs, archived: true }])).status).toBe(
      404,
    );
    expect((await list(other))[0]).toMatchObject({ archived: false, archivedAt: null });
  });

  it("never brings back another person's archived account, which keeps its day", async () => {
    const me = person('me');
    const other = person('other');
    const theirs = rowId();
    await send(other, [add(theirs, 'Savings')]);
    await send(other, [{ op: 'archiveAccount', id: theirs, archived: true }]);
    const day = (await list(other))[0].archivedAt;
    expect(typeof day).toBe('number');
    expect((await send(me, [{ op: 'archiveAccount', id: theirs, archived: false }])).status).toBe(
      404,
    );
    expect((await list(other))[0]).toMatchObject({ archived: true, archivedAt: day });
  });

  it('takes the archived day only from the server, never from the change', async () => {
    const me = person('me');
    const id = rowId();
    await send(me, [add(id, 'Wallet')]);
    const before = Date.now();
    // Refused or ignored, the day saved is never the one the change names
    await send(me, [{ op: 'archiveAccount', id, archived: true, archivedAt: 5 }]);
    const saved = (await list(me))[0];
    expect(saved.archivedAt).not.toBe(5);
    if (saved.archived === true) {
      expect(saved.archivedAt).toBeGreaterThanOrEqual(before);
    } else {
      expect(saved.archivedAt).toBeNull();
    }
  });

  it("refuses another person's account like one that doesn't exist, and leaves it alone", async () => {
    const me = person('me');
    const other = person('other');
    const theirs = rowId();
    await send(other, [add(theirs, 'Savings', 'bank', 900_000)]);
    const missing = await send(me, [{ op: 'updateAccount', id: rowId(), name: 'Mine' }]);
    expect(missing).toEqual({ status: 404, data: { error: 'Account not found' } });
    for (const change of [
      { op: 'updateAccount', id: theirs, name: 'Mine' },
      { op: 'updateAccount', id: theirs, kind: 'card' },
      { op: 'archiveAccount', id: theirs, archived: true },
    ]) {
      expect(await send(me, [change])).toEqual(missing);
    }
    expect(await list(me)).toEqual([]);
    expect(await list(other)).toEqual([
      expect.objectContaining({ id: theirs, name: 'Savings', kind: 'bank', archived: false }),
    ]);
    // The same id added as one of mine is a different account, theirs untouched
    expect((await send(me, [add(theirs, 'Mine')])).status).toBe(200);
    expect((await list(other))[0]).toMatchObject({ name: 'Savings' });
    expect((await list(me))[0]).toMatchObject({ id: theirs, name: 'Mine' });
  });

  it.each<[string, (id: string) => unknown, number]>([
    ['an unknown change', () => ({ op: 'deleteAccount', id: rowId() }), 400],
    ['a change that is not an object', () => 'addAccount', 400],
    ['an account without an object', () => ({ op: 'addAccount', account: null }), 400],
    ['an account id of the wrong shape', () => add('ABC', 'Wallet'), 400],
    ['an empty name', () => add(rowId(), '   '), 400],
    ['a name that is too long', () => add(rowId(), 'x'.repeat(41)), 400],
    [
      'a name that is not text',
      () => ({ op: 'addAccount', account: { ...add(rowId(), 'x').account, name: 7 } }),
      400,
    ],
    ['a kind that does not exist', () => add(rowId(), 'Gold', 'gold'), 400],
    ['an opening balance over the limit', () => add(rowId(), 'Rich', 'bank', 1_000_000_001), 400],
    ['an opening balance under the limit', () => add(rowId(), 'Poor', 'bank', -1_000_000_001), 400],
    ['an opening balance in part cents', () => add(rowId(), 'Odd', 'bank', 10.5), 400],
    ['a field it does not know', () => ({ ...add(rowId(), 'x'), extra: 1 }), 400],
    [
      'a change to a kind that does not exist',
      (id) => ({ op: 'updateAccount', id, kind: 'gold' }),
      400,
    ],
    ['a change to a kind that is not text', (id) => ({ op: 'updateAccount', id, kind: 7 }), 400],
    ['a rename to nothing', (id) => ({ op: 'updateAccount', id, name: '' }), 400],
    ['an update that changes nothing', (id) => ({ op: 'updateAccount', id }), 400],
    [
      'archiving without saying which way',
      (id) => ({ op: 'archiveAccount', id, archived: 'yes' }),
      400,
    ],
    ['an account id already used', (id) => add(id, 'Again'), 409],
  ])('refuses %s, saving nothing', async (_what, change, status) => {
    const me = person('me');
    const id = rowId();
    await send(me, [add(id, 'Wallet', 'cash', 100)]);
    const before = await list(me);
    const res = await send(me, [change(id)]);
    expect(res.status).toBe(status);
    expect(typeof res.data.error).toBe('string');
    expect(await list(me)).toEqual(before);
  });

  it.each<[string, (changes: unknown[]) => unknown]>([
    ['no list of changes', () => ({ ids: [rowId()] })],
    ['no ids', (changes) => ({ changes })],
    ['one id short', (changes) => ({ changes, ids: [rowId()] })],
    ['an id of the wrong shape', (changes) => ({ changes, ids: ['nope', rowId()] })],
    ['the same id twice', (changes) => ({ changes, ids: ['f'.repeat(16), 'f'.repeat(16)] })],
    ['no changes at all', () => ({ changes: [], ids: [] })],
  ])('refuses a batch with %s', async (_what, body) => {
    const me = person('me');
    const changes = [add(rowId(), 'One'), add(rowId(), 'Two')];
    const res = await api.call(me, 'POST', '/api/changes', body(changes));
    expect(res.status).toBe(400);
    expect(await list(me)).toEqual([]);
  });

  it('refuses more than 200 changes in one batch', async () => {
    const me = person('me');
    const id = rowId();
    await send(me, [add(id, 'Wallet')]);
    const renames = Array.from({ length: 201 }, (_, i) => ({
      op: 'updateAccount',
      id,
      name: `Wallet ${i}`,
    }));
    expect((await send(me, renames)).status).toBe(400);
    // 200 is fine, and the last one is what stays
    expect((await send(me, renames.slice(0, 200))).status).toBe(200);
    expect((await list(me))[0].name).toBe('Wallet 199');
  });

  it('refuses adding the same new id twice in one batch', async () => {
    const me = person('me');
    const id = rowId();
    const res = await send(me, [add(id, 'One'), add(id, 'Two')]);
    expect(res.status).toBe(409);
    expect(await list(me)).toEqual([]);
  });

  it('keeps to 50 accounts, archived ones included', async () => {
    const me = person('me');
    const fifty = Array.from({ length: 50 }, (_, i) => add(rowId(), `Account ${i}`));
    expect((await send(me, fifty)).status).toBe(200);
    await send(me, [{ op: 'archiveAccount', id: fifty[0].account.id, archived: true }]);
    const res = await send(me, [add(rowId(), 'One too many')]);
    expect(res).toEqual({
      status: 409,
      data: { error: 'You can have up to 50 accounts, archived ones included' },
    });
    expect(await list(me)).toHaveLength(50);
  });

  it('saves a batch all or nothing', async () => {
    const me = person('me');
    const id = rowId();
    await send(me, [add(id, 'Wallet', 'cash', 100)]);
    const res = await send(me, [
      add(rowId(), 'Bank'),
      { op: 'updateAccount', id, name: 'Purse' },
      { op: 'archiveAccount', id: rowId(), archived: true },
    ]);
    expect(res.status).toBe(404);
    expect(await list(me)).toEqual([expect.objectContaining({ id, name: 'Wallet' })]);
  });

  it('applies a batch in order, so a change can follow an account added in it', async () => {
    const me = person('me');
    const id = rowId();
    expect(
      (
        await send(me, [
          add(id, 'Wallet', 'cash', 100),
          { op: 'updateAccount', id, name: 'Purse' },
          { op: 'archiveAccount', id, archived: true },
        ])
      ).status,
    ).toBe(200);
    expect(await list(me)).toEqual([
      expect.objectContaining({ id, name: 'Purse', archived: true }),
    ]);
  });

  it('counts a change sent again once, and refuses its id with a different change', async () => {
    const me = person('me');
    const [account, changeId] = [rowId(), rowId()];
    const first = await send(me, [add(account, 'Wallet', 'cash', 100)], [changeId]);
    expect(first.status).toBe(200);
    // Its answer lost, the app sends it again, alongside a newer change
    const rename = { op: 'updateAccount', id: account, name: 'Purse' };
    const again = await send(
      me,
      [add(account, 'Wallet', 'cash', 100), rename],
      [changeId, rowId()],
    );
    expect(again).toEqual({ status: 200, data: { ok: true } });
    expect(await list(me)).toEqual([expect.objectContaining({ id: account, name: 'Purse' })]);

    const reused = await send(me, [add(rowId(), 'Other')], [changeId]);
    expect(reused).toEqual({
      status: 409,
      data: { error: 'That change was saved differently before' },
    });
    expect(await list(me)).toHaveLength(1);
  });

  it('asks the outbox to retry a busy ledger and applies its original receipt exactly once', async () => {
    const me = person('contention');
    const changes = [add(rowId(), 'Wallet')];
    const ids = [rowId()];
    const databases = (await api.sql('PRAGMA database_list')) as { name: string; file: string }[];
    const local = new DatabaseSync(databases.find((db) => db.name === 'main')!.file);
    try {
      local.exec('BEGIN IMMEDIATE');
      expect(await send(me, changes, ids)).toMatchObject({
        status: 503,
        data: { code: 'ledger_busy' },
      });
    } finally {
      local.close();
    }
    expect(await list(me)).toEqual([]);
    expect((await send(me, changes, ids)).status).toBe(200);
    expect((await send(me, changes, ids)).status).toBe(200);
    expect(await list(me)).toEqual([expect.objectContaining({ name: 'Wallet' })]);
  });

  it("keeps each person's receipts apart", async () => {
    const [me, other] = [person('me'), person('other')];
    const changeId = rowId();
    await send(me, [add(rowId(), 'Mine')], [changeId]);
    // The same change id from someone else is their own change, saved for them
    expect((await send(other, [add(rowId(), 'Theirs')], [changeId])).status).toBe(200);
    expect(await list(other)).toEqual([expect.objectContaining({ name: 'Theirs' })]);
  });

  it('uses one rate source through a save when the preference changes mid-request', async () => {
    const me = person('rates');
    const saveBalances = (...names: string[]) =>
      api.call(me, 'POST', '/api/changes', {
        changes: names.map((name) => add(rowId(), name, 'cash', 100)),
        ids: names.map(rowId),
        currencies: names.map(() => 'HKD'),
      });
    api.rates.set('HKD', 'MYR', 0.6, 'wise');
    api.rates.set('HKD', 'MYR', 0.5, 'frankfurter');
    const held = api.rates.hold('HKD', 'MYR');
    const firstSave = saveBalances('Wallet', 'Spare');
    try {
      await held.reached;
      expect(
        (await api.call(me, 'PATCH', '/api/me', { settings: { ratePreference: 'ecb' } })).status,
      ).toBe(200);
    } finally {
      held.release();
    }
    expect((await firstSave).status).toBe(200);
    expect((await saveBalances('Later')).status).toBe(200);
    expect((await list(me)).map((account) => account.openingCents)).toEqual([60, 60, 50]);
  });

  it('keeps a late replay from overwriting a newer opening balance', async () => {
    const me = person('me');
    const [account, changeId] = [rowId(), rowId()];
    await send(me, [add(account, 'Wallet')]);
    const earlier = { op: 'updateAccount', id: account, openingCents: 800 };
    expect((await send(me, [earlier], [changeId])).status).toBe(200);
    await api.sql(
      'UPDATE change_receipts SET saved_at = ? WHERE email = ? AND change_id = ?',
      Date.UTC(2000, 0, 1),
      me,
      changeId,
    );
    await send(me, [{ ...earlier, openingCents: 1200 }]);

    expect((await send(me, [earlier], [changeId])).status).toBe(200);
    expect((await list(me))[0]).toMatchObject({ openingCents: 1200, balanceCents: 1200 });
  });
});

describe('categories', () => {
  let ids = 0;
  /** A fresh row id, as the app makes them: 16 hex characters */
  const rowId = () => (++ids).toString(16).padStart(16, 'b');
  const add = (id: string, name: string, parentId: string | null = null, kind = 'expense') => ({
    op: 'addCategory',
    category: { id, name, kind, parentId },
  });
  const send = (who: string, changes: unknown[], changeIds = changes.map(() => rowId())) =>
    api.call(who, 'POST', '/api/changes', { changes, ids: changeIds });
  interface Row {
    id: string;
    name: string;
    kind: string;
    parentId: string | null;
    position: number;
    archived: boolean;
  }
  const ledger = async (who: string) => {
    const res = await api.call(who, 'GET', '/api/accounts');
    expect(res.status).toBe(200);
    return res.data as { accounts: { id: string; name: string }[]; categories: Row[] };
  };
  const list = async (who: string) => (await ledger(who)).categories;
  /** The categories beside each other under `parentId` (null: top level), as "name" in order */
  const under = async (who: string, parentId: string | null, kind = 'expense') =>
    (await list(who))
      .filter((c) => c.parentId === parentId && c.kind === kind)
      .sort((a, b) => a.position - b.position)
      .map((c) => c.name);
  const byId = (rows: readonly { id: string }[]) =>
    [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
  const [food, transport, groceries] = DEFAULT_CATEGORIES.map((c) => c.id);
  const salary = DEFAULT_CATEGORIES.find((c) => c.name === 'Salary')!.id;

  /** A person with the defaults saved, and Coffee under Food */
  async function withCoffee() {
    const me = person('me');
    const coffee = rowId();
    expect((await send(me, [add(coffee, 'Coffee', food)])).status).toBe(200);
    return { me, coffee };
  }

  it('has none saved at first, and saves the defaults with the first change of any kind', async () => {
    const me = person('me');
    expect(await list(me)).toEqual([]);
    expect(
      (
        await send(me, [
          {
            op: 'addAccount',
            account: { id: rowId(), name: 'Wallet', kind: 'cash', openingCents: 0 },
          },
        ])
      ).status,
    ).toBe(200);
    const saved = await list(me);
    expect(byId(saved)).toEqual(byId(DEFAULT_CATEGORIES));
    expect(await under(me, null)).toEqual([
      'Food',
      'Transport',
      'Groceries',
      'Bills',
      'Shopping',
      'Health',
      'Fun',
      'Other',
    ]);
    expect(await under(me, null, 'income')).toEqual(['Salary', 'Other income']);
    // Later changes leave them as they are
    await send(me, [add(rowId(), 'Gifts')]);
    expect(await list(me)).toHaveLength(DEFAULT_CATEGORIES.length + 1);
  });

  it('takes a change to a default before any are saved, saving the defaults first', async () => {
    const me = person('me');
    expect((await send(me, [{ op: 'updateCategory', id: food, name: 'Eating out' }])).status).toBe(
      200,
    );
    expect(await under(me, null)).toEqual(expect.arrayContaining(['Eating out', 'Transport']));
    expect(await list(me)).toHaveLength(DEFAULT_CATEGORIES.length);
  });

  it('adds categories and subcategories, each last among the ones beside it', async () => {
    const { me, coffee } = await withCoffee();
    const tea = rowId();
    await send(me, [
      add(tea, '  Tea ', food),
      add(rowId(), 'Gifts'),
      add(rowId(), 'Bonus', null, 'income'),
    ]);
    expect(await under(me, food)).toEqual(['Coffee', 'Tea']);
    expect((await under(me, null)).at(-1)).toBe('Gifts');
    expect(await under(me, null, 'income')).toEqual(['Salary', 'Other income', 'Bonus']);
    expect((await list(me)).find((c) => c.id === coffee)).toEqual({
      id: coffee,
      name: 'Coffee',
      kind: 'expense',
      parentId: food,
      position: 0,
      archived: false,
    });
  });

  it('renames, reorders, moves, archives and brings back', async () => {
    const { me, coffee } = await withCoffee();
    const tea = rowId();
    await send(me, [add(tea, 'Tea', food)]);

    await send(me, [{ op: 'updateCategory', id: coffee, name: 'Kopi' }]);
    // Tea first among Food's, then Groceries to the top of the list
    await send(me, [{ op: 'updateCategory', id: tea, position: 0 }]);
    expect(await under(me, food)).toEqual(['Tea', 'Kopi']);
    await send(me, [{ op: 'updateCategory', id: groceries, position: 0 }]);
    expect((await under(me, null)).slice(0, 3)).toEqual(['Groceries', 'Food', 'Transport']);
    // Positions are numbered afresh, so a place past the end is last
    await send(me, [{ op: 'updateCategory', id: groceries, position: 99 }]);
    expect((await under(me, null)).at(-1)).toBe('Groceries');

    // Kopi to the top level, then Transport under Food, at the front there
    await send(me, [{ op: 'updateCategory', id: coffee, parentId: null }]);
    expect(await under(me, food)).toEqual(['Tea']);
    expect((await under(me, null)).at(-1)).toBe('Kopi');
    await send(me, [{ op: 'updateCategory', id: transport, parentId: food, position: 0 }]);
    expect(await under(me, food)).toEqual(['Transport', 'Tea']);

    await send(me, [{ op: 'archiveCategory', id: tea, archived: true }]);
    expect((await list(me)).find((c) => c.id === tea)).toMatchObject({
      archived: true,
      parentId: food,
    });
    await send(me, [{ op: 'archiveCategory', id: tea, archived: false }]);
    expect((await list(me)).find((c) => c.id === tea)?.archived).toBe(false);
  });

  it.each<[string, (ids: { coffee: string; other: string }) => unknown, number, string?]>([
    [
      'a subcategory under a subcategory',
      ({ coffee }) => add(rowId(), 'Espresso', coffee),
      409,
      'Coffee is a subcategory itself',
    ],
    [
      'a move under a subcategory',
      ({ coffee }) => ({ op: 'updateCategory', id: groceries, parentId: coffee }),
      409,
    ],
    [
      'an income category under a spending one',
      () => add(rowId(), 'Bonus', food, 'income'),
      409,
      'Spending and income categories stay apart',
    ],
    [
      'a move under the other kind',
      () => ({ op: 'updateCategory', id: salary, parentId: food }),
      409,
    ],
    ['a category under itself', () => ({ op: 'updateCategory', id: food, parentId: food }), 409],
    [
      'moving one with subcategories under another',
      () => ({ op: 'updateCategory', id: food, parentId: groceries }),
      409,
      'Food has subcategories, so it stays at the top level',
    ],
    [
      "one under someone else's category",
      ({ other }) => add(rowId(), 'Mine', other),
      404,
      'Category not found',
    ],
    ['one under a category that does not exist', () => add(rowId(), 'Mine', rowId()), 404],
    [
      'one under nothing said',
      () => ({ op: 'addCategory', category: { id: rowId(), name: 'x', kind: 'expense' } }),
      400,
    ],
    ['an id of the wrong shape', () => add('ABC', 'Mine'), 400],
    ['an empty name', () => add(rowId(), '   '), 400],
    ['a name that is too long', () => add(rowId(), 'x'.repeat(41)), 400],
    ['a kind that does not exist', () => add(rowId(), 'Gold', null, 'savings'), 400],
    ['a field it does not know', () => ({ ...add(rowId(), 'x'), extra: 1 }), 400],
    ['changing the kind', () => ({ op: 'updateCategory', id: food, kind: 'income' }), 400],
    ['an update that changes nothing', () => ({ op: 'updateCategory', id: food }), 400],
    ['a place below 0', () => ({ op: 'updateCategory', id: food, position: -1 }), 400],
    ['a place in part', () => ({ op: 'updateCategory', id: food, position: 1.5 }), 400],
    [
      'archiving without saying which way',
      () => ({ op: 'archiveCategory', id: food, archived: 1 }),
      400,
    ],
    ['a category id already used', () => add(food, 'Again'), 409],
  ])('refuses %s, saving nothing', async (_what, change, status, error) => {
    const { me, coffee } = await withCoffee();
    const theirs = rowId();
    await send(person('other'), [add(theirs, 'Theirs')]);
    const before = await list(me);
    const res = await send(me, [change({ coffee, other: theirs })]);
    expect(res.status).toBe(status);
    if (error != null) expect(res.data).toEqual({ error });
    else expect(typeof res.data.error).toBe('string');
    expect(await list(me)).toEqual(before);
  });

  it('refuses a move under an archived category, and adding under one', async () => {
    const { me } = await withCoffee();
    await send(me, [{ op: 'archiveCategory', id: groceries, archived: true }]);
    const before = await list(me);
    for (const change of [
      add(rowId(), 'Veg', groceries),
      { op: 'updateCategory', id: transport, parentId: groceries },
    ]) {
      expect(await send(me, [change])).toEqual({
        status: 409,
        data: { error: 'Groceries is archived' },
      });
    }
    expect(await list(me)).toEqual(before);
  });

  it('keeps a category with archived subcategories at the top level too', async () => {
    const { me, coffee } = await withCoffee();
    await send(me, [{ op: 'archiveCategory', id: coffee, archived: true }]);
    const res = await send(me, [{ op: 'updateCategory', id: food, parentId: groceries }]);
    expect(res.status).toBe(409);
    expect((await list(me)).find((c) => c.id === food)?.parentId).toBeNull();
  });

  it("refuses someone else's category like one that doesn't exist, and leaves it alone", async () => {
    const [me, other] = [person('me'), person('other')];
    const theirs = rowId();
    await send(other, [add(theirs, 'Theirs')]);
    for (const change of [
      { op: 'updateCategory', id: theirs, name: 'Mine' },
      { op: 'archiveCategory', id: theirs, archived: true },
    ]) {
      expect(await send(me, [change])).toEqual({
        status: 404,
        data: { error: 'Category not found' },
      });
    }
    expect((await list(other)).find((c) => c.id === theirs)).toMatchObject({
      name: 'Theirs',
      archived: false,
    });
    // Nothing was saved for me, the defaults included
    expect(await list(me)).toEqual([]);
  });

  it('keeps to 200 categories, archived ones included', async () => {
    const me = person('me');
    // The 10 defaults and 190 more
    const more = Array.from({ length: 190 }, (_, i) => add(rowId(), `Category ${i}`));
    expect((await send(me, more)).status).toBe(200);
    await send(me, [{ op: 'archiveCategory', id: food, archived: true }]);
    expect(await send(me, [add(rowId(), 'One too many')])).toEqual({
      status: 409,
      data: { error: 'You can have up to 200 categories, archived ones included' },
    });
    expect(await list(me)).toHaveLength(200);
  });

  it('keeps to 50 subcategories under one category, archived ones included', async () => {
    const me = person('me');
    const fifty = Array.from({ length: 50 }, (_, i) => add(rowId(), `Sub ${i}`, food));
    expect((await send(me, fifty)).status).toBe(200);
    await send(me, [{ op: 'archiveCategory', id: fifty[0].category.id, archived: true }]);
    const full = {
      status: 409,
      data: { error: 'Food has 50 subcategories, the most it can have' },
    };
    expect(await send(me, [add(rowId(), 'Sub 51', food)])).toEqual(full);
    expect(await send(me, [{ op: 'updateCategory', id: transport, parentId: food }])).toEqual(full);
    expect(await under(me, food)).toHaveLength(50);
    expect((await list(me)).find((c) => c.id === transport)?.parentId).toBeNull();
  });

  it('counts a change sent again once', async () => {
    const me = person('me');
    const [coffee, changeId] = [rowId(), rowId()];
    expect((await send(me, [add(coffee, 'Coffee', food)], [changeId])).status).toBe(200);
    // Its answer lost, the app sends it again, with a move after it
    const again = await send(
      me,
      [add(coffee, 'Coffee', food), { op: 'updateCategory', id: coffee, parentId: null }],
      [changeId, rowId()],
    );
    expect(again).toEqual({ status: 200, data: { ok: true } });
    expect((await list(me)).filter((c) => c.name === 'Coffee')).toEqual([
      expect.objectContaining({ id: coffee, parentId: null }),
    ]);
    expect(await list(me)).toHaveLength(DEFAULT_CATEGORIES.length + 1);
  });

  it('saves a batch of account and category changes all or nothing, defaults included', async () => {
    const me = person('me');
    const [wallet, coffee] = [rowId(), rowId()];
    const res = await send(me, [
      { op: 'addAccount', account: { id: wallet, name: 'Wallet', kind: 'cash', openingCents: 0 } },
      add(coffee, 'Coffee', food),
      { op: 'updateCategory', id: food, name: 'Meals' },
      add(rowId(), 'Espresso', coffee),
    ]);
    expect(res).toEqual({ status: 409, data: { error: 'Coffee is a subcategory itself' } });
    expect(await ledger(me)).toEqual({ accounts: [], categories: [] });

    // In order, a later change can name a category added earlier in the batch
    const ok = await send(me, [
      { op: 'addAccount', account: { id: wallet, name: 'Wallet', kind: 'cash', openingCents: 0 } },
      add(coffee, 'Coffee'),
      { op: 'updateCategory', id: coffee, parentId: food },
      { op: 'archiveCategory', id: coffee, archived: true },
    ]);
    expect(ok.status).toBe(200);
    const after = await ledger(me);
    expect(after.accounts).toEqual([expect.objectContaining({ id: wallet })]);
    expect(after.categories.find((c) => c.id === coffee)).toMatchObject({
      parentId: food,
      archived: true,
      position: 0,
    });
  });

  it('holds one level deep in the database too, whatever writes there', async () => {
    const { me, coffee } = await withCoffee();
    const now = Date.now();
    const insertUnder = (parent: string, kind: string) =>
      api.sql(
        `INSERT INTO categories (email, id, name, kind, parent_id, position, created_at, updated_at)
         VALUES (?, ?, 'x', ?, ?, 9, ?, ?)`,
        me,
        rowId(),
        kind,
        parent,
        now,
        now,
      );
    await expect(insertUnder(coffee, 'expense')).rejects.toThrow(/one level deep/);
    await expect(insertUnder(food, 'income')).rejects.toThrow(/one level deep/);
    await expect(
      api.sql(
        'UPDATE categories SET parent_id = ? WHERE email = ? AND id = ?',
        groceries,
        me,
        food,
      ),
    ).rejects.toThrow(/one level deep/);
    // Someone else's category is never a parent
    const theirs = rowId();
    await send(person('other'), [add(theirs, 'Theirs')]);
    await expect(insertUnder(theirs, 'expense')).rejects.toThrow(/one level deep/);
  });
});

describe('transactions', () => {
  let ids = 0;
  /** A fresh row id, as the app makes them: 16 hex characters */
  const rowId = () => (++ids).toString(16).padStart(16, 'c');
  const send = (who: string, changes: unknown[], changeIds = changes.map(() => rowId())) =>
    api.call(who, 'POST', '/api/changes', { changes, ids: changeIds });
  const addAccount = (id: string, kind = 'cash', openingCents = 0, name = 'Wallet') => ({
    op: 'addAccount',
    account: { id, name, kind, openingCents },
  });
  const [food, transport] = DEFAULT_CATEGORIES.map((c) => c.id);
  const salary = DEFAULT_CATEGORIES.find((c) => c.name === 'Salary')!.id;
  const DAY = '2025-10-14';
  const add = (
    id: string,
    accountId: string,
    amountCents: number,
    more: Record<string, unknown> = {},
  ) => ({
    op: 'addTransaction',
    transaction: {
      id,
      kind: 'expense',
      accountId,
      amountCents,
      categoryId: food,
      payee: null,
      note: null,
      date: DAY,
      ...more,
    },
  });
  /** Money moved from one account to another */
  const move = (
    id: string,
    accountId: string,
    toAccountId: string,
    amountCents: number,
    more: Record<string, unknown> = {},
  ) =>
    add(id, accountId, amountCents, { kind: 'transfer', toAccountId, categoryId: null, ...more });
  const page = (who: string, query: string) => api.call(who, 'GET', `/api/transactions?${query}`);
  const listed = async (who: string, account: string) => {
    const res = await page(who, `account=${account}`);
    expect(res.status).toBe(200);
    return res.data.transactions as { id: string; [k: string]: unknown }[];
  };
  const balances = async (who: string) => {
    const res = await api.call(who, 'GET', '/api/accounts');
    const accounts = res.data.accounts as { id: string; balanceCents: number }[];
    return Object.fromEntries(accounts.map((a) => [a.id, a.balanceCents]));
  };

  /** A person with a cash account holding RM 100 */
  async function withWallet() {
    const me = person('me');
    const wallet = rowId();
    expect((await send(me, [addAccount(wallet, 'cash', 10_000)])).status).toBe(200);
    return { me, wallet };
  }

  it('adds, edits and deletes a transaction, the balance following each', async () => {
    const { me, wallet } = await withWallet();
    const [coffee, pay] = [rowId(), rowId()];
    expect(
      await send(me, [add(coffee, wallet, 800, { payee: '  Kopi Corner ', note: ' ' })]),
    ).toEqual({ status: 200, data: { ok: true } });
    await send(me, [
      add(pay, wallet, 5_000, { kind: 'income', categoryId: salary, date: '2025-10-15' }),
    ]);
    expect((await balances(me))[wallet]).toBe(10_000 - 800 + 5_000);
    const [newest, older] = await listed(me, wallet);
    expect(newest).toMatchObject({ id: pay, kind: 'income', amountCents: 5_000 });
    expect(older).toEqual({
      id: coffee,
      kind: 'expense',
      accountId: wallet,
      toAccountId: null,
      amountCents: 800,
      categoryId: food,
      payee: 'Kopi Corner',
      note: null,
      date: DAY,
      time: null,
      createdAt: expect.any(Number),
    });

    await send(me, [
      { op: 'updateTransaction', id: coffee, amountCents: 1_250, payee: null, note: 'Two' },
    ]);
    expect((await balances(me))[wallet]).toBe(10_000 - 1_250 + 5_000);
    expect((await listed(me, wallet))[1]).toMatchObject({
      amountCents: 1_250,
      payee: null,
      note: 'Two',
      date: DAY,
    });

    await send(me, [{ op: 'removeTransaction', id: coffee }]);
    expect((await balances(me))[wallet]).toBe(15_000);
    expect((await listed(me, wallet)).map((t) => t.id)).toEqual([pay]);
    // Undo adds it again, with the same id
    expect((await send(me, [add(coffee, wallet, 1_250)])).status).toBe(200);
    expect((await listed(me, wallet)).map((t) => t.id)).toEqual([pay, coffee]);
    expect((await balances(me))[wallet]).toBe(10_000 - 1_250 + 5_000);
  });

  it('works out each kind of balance: spending on a card grows what is owed', async () => {
    const me = person('me');
    const [cash, bank, card] = [rowId(), rowId(), rowId()];
    await send(me, [
      addAccount(cash, 'cash', 5_000),
      addAccount(bank, 'bank', 100_000, 'Bank'),
      addAccount(card, 'card', -12_000, 'Visa'),
    ]);
    await send(me, [
      add(rowId(), cash, 800),
      add(rowId(), bank, 30_000, { kind: 'income', categoryId: salary }),
      add(rowId(), bank, 2_550, { categoryId: transport }),
      add(rowId(), card, 3_000),
      add(rowId(), card, 4_500),
      // A refund on the card takes what's owed down
      add(rowId(), card, 1_000, { kind: 'income', categoryId: salary }),
    ]);
    expect(await balances(me)).toEqual({
      [cash]: 4_200,
      [bank]: 127_450,
      [card]: -18_500,
    });
  });

  it('saves the defaults first when the first batch adds a transaction in one', async () => {
    const me = person('me');
    const [wallet, coffee] = [rowId(), rowId()];
    expect((await send(me, [addAccount(wallet), add(coffee, wallet, 800)])).status).toBe(200);
    expect((await listed(me, wallet)).map((t) => t.categoryId)).toEqual([food]);
    const { data } = await api.call(me, 'GET', '/api/accounts');
    expect(data.categories).toHaveLength(DEFAULT_CATEGORIES.length);
  });

  it('turns spending into income with an income category, and refuses it without', async () => {
    const { me, wallet } = await withWallet();
    const id = rowId();
    await send(me, [add(id, wallet, 800)]);
    expect(await send(me, [{ op: 'updateTransaction', id, kind: 'income' }])).toEqual({
      status: 409,
      data: { error: 'Income goes in an income category' },
    });
    expect((await balances(me))[wallet]).toBe(9_200);
    await send(me, [{ op: 'updateTransaction', id, kind: 'income', categoryId: salary }]);
    expect((await balances(me))[wallet]).toBe(10_800);
    expect((await listed(me, wallet))[0]).toMatchObject({ kind: 'income', categoryId: salary });
  });

  it('moves a transaction to another account, both balances following', async () => {
    const { me, wallet } = await withWallet();
    const [bank, id] = [rowId(), rowId()];
    await send(me, [addAccount(bank, 'bank', 0, 'Bank'), add(id, wallet, 800)]);
    await send(me, [{ op: 'updateTransaction', id, accountId: bank, date: '2025-10-01' }]);
    expect(await balances(me)).toEqual({ [wallet]: 10_000, [bank]: -800 });
    expect(await listed(me, wallet)).toEqual([]);
    expect(await listed(me, bank)).toEqual([expect.objectContaining({ id, date: '2025-10-01' })]);
  });

  it('moves money between accounts: never spending, both balances following each change', async () => {
    const me = person('me');
    const [bank, tng, wallet, topUp, coffee] = [rowId(), rowId(), rowId(), rowId(), rowId()];
    await send(me, [
      addAccount(bank, 'bank', 100_000, 'Bank'),
      addAccount(tng, 'ewallet', 0, 'TNG'),
      addAccount(wallet, 'cash', 0),
    ]);
    // Top up the e-wallet by RM 100 from the bank, then spend RM 30 from it
    expect(await send(me, [move(topUp, bank, tng, 10_000, { payee: ' TNG top-up ' })])).toEqual({
      status: 200,
      data: { ok: true },
    });
    await send(me, [add(coffee, tng, 3_000, { date: '2025-10-15' })]);
    expect(await balances(me)).toEqual({ [bank]: 90_000, [tng]: 7_000, [wallet]: 0 });
    const saved = {
      id: topUp,
      kind: 'transfer',
      accountId: bank,
      toAccountId: tng,
      amountCents: 10_000,
      categoryId: null,
      payee: 'TNG top-up',
      note: null,
      date: DAY,
      time: null,
      createdAt: expect.any(Number),
    };
    // On both accounts' pages, and once in the month beside the spending
    expect(await listed(me, bank)).toEqual([saved]);
    expect((await listed(me, tng)).map((t) => t.id)).toEqual([coffee, topUp]);
    expect(await listed(me, wallet)).toEqual([]);
    const month = await page(me, 'month=2025-10');
    expect(
      month.data.transactions.map((t: { id: string; kind: string }) => [t.id, t.kind]),
    ).toEqual([
      [coffee, 'expense'],
      [topUp, 'transfer'],
    ]);

    await send(me, [{ op: 'updateTransaction', id: topUp, amountCents: 15_000 }]);
    expect(await balances(me)).toEqual({ [bank]: 85_000, [tng]: 12_000, [wallet]: 0 });
    // Sent to the wallet instead: the e-wallet gives it back, and it leaves the e-wallet's page
    await send(me, [{ op: 'updateTransaction', id: topUp, toAccountId: wallet }]);
    expect(await balances(me)).toEqual({ [bank]: 85_000, [tng]: -3_000, [wallet]: 15_000 });
    expect((await listed(me, tng)).map((t) => t.id)).toEqual([coffee]);
    expect((await listed(me, wallet)).map((t) => t.id)).toEqual([topUp]);
    // Turned around: from the wallet to the bank
    await send(me, [{ op: 'updateTransaction', id: topUp, accountId: wallet, toAccountId: bank }]);
    expect(await balances(me)).toEqual({ [bank]: 115_000, [tng]: -3_000, [wallet]: -15_000 });

    await send(me, [{ op: 'removeTransaction', id: topUp }]);
    expect(await balances(me)).toEqual({ [bank]: 100_000, [tng]: -3_000, [wallet]: 0 });
    expect(await listed(me, bank)).toEqual([]);
    expect(await listed(me, wallet)).toEqual([]);
  });

  it('pays a card from the bank, lowering what is owed; a cash advance raises it', async () => {
    const me = person('me');
    const [bank, card] = [rowId(), rowId()];
    await send(me, [addAccount(bank, 'bank', 100_000, 'Bank'), addAccount(card, 'card', -50_000)]);
    await send(me, [move(rowId(), bank, card, 20_000)]);
    expect(await balances(me)).toEqual({ [bank]: 80_000, [card]: -30_000 });
    await send(me, [move(rowId(), card, bank, 5_000)]);
    expect(await balances(me)).toEqual({ [bank]: 85_000, [card]: -35_000 });
  });

  it('turns spending into a transfer and back, the category going with the kind', async () => {
    const { me, wallet } = await withWallet();
    const [bank, id] = [rowId(), rowId()];
    await send(me, [addAccount(bank, 'bank', 0, 'Bank'), add(id, wallet, 800)]);
    await send(me, [
      { op: 'updateTransaction', id, kind: 'transfer', categoryId: null, toAccountId: bank },
    ]);
    expect(await balances(me)).toEqual({ [wallet]: 9_200, [bank]: 800 });
    expect((await listed(me, bank))[0]).toMatchObject({ kind: 'transfer', categoryId: null });
    await send(me, [
      { op: 'updateTransaction', id, kind: 'income', categoryId: salary, toAccountId: null },
    ]);
    expect(await balances(me)).toEqual({ [wallet]: 10_800, [bank]: 0 });
    expect(await listed(me, bank)).toEqual([]);
    expect((await listed(me, wallet))[0]).toMatchObject({ kind: 'income', toAccountId: null });
  });

  const tomorrow = rateDay(Date.now() + 864e5);
  const pastAYear = rateDay(Date.now() + 369 * 864e5);

  it.each<[string, (ids: Record<string, string>) => unknown, number, string]>([
    [
      "someone else's account",
      ({ theirAccount }) => add(rowId(), theirAccount, 800),
      404,
      'Account not found',
    ],
    [
      "someone else's category",
      ({ wallet, theirCategory }) => add(rowId(), wallet, 800, { categoryId: theirCategory }),
      404,
      'Category not found',
    ],
    [
      'an archived account',
      ({ archived }) => add(rowId(), archived, 800),
      409,
      'Old purse is archived',
    ],
    [
      'an archived category',
      ({ wallet }) => add(rowId(), wallet, 800, { categoryId: transport }),
      409,
      'Transport is archived',
    ],
    [
      'spending in an income category',
      ({ wallet }) => add(rowId(), wallet, 800, { categoryId: salary }),
      409,
      'Spending goes in a spending category',
    ],
    [
      'income in a spending category',
      ({ wallet }) => add(rowId(), wallet, 800, { kind: 'income' }),
      409,
      'Income goes in an income category',
    ],
    [
      'no category',
      ({ wallet }) => add(rowId(), wallet, 800, { categoryId: null }),
      400,
      'Pick a category',
    ],
    [
      'an amount of 0',
      ({ wallet }) => add(rowId(), wallet, 0),
      400,
      'An amount is more than 0 and up to 10,000,000',
    ],
    [
      'an amount below 0',
      ({ wallet }) => add(rowId(), wallet, -800),
      400,
      'An amount is more than 0 and up to 10,000,000',
    ],
    [
      'an amount over the most',
      ({ wallet }) => add(rowId(), wallet, 1_000_000_001),
      400,
      'An amount is more than 0 and up to 10,000,000',
    ],
    [
      'an amount in part cents',
      ({ wallet }) => add(rowId(), wallet, 80.5),
      400,
      'An amount is more than 0 and up to 10,000,000',
    ],
    [
      'a day that does not exist',
      ({ wallet }) => add(rowId(), wallet, 8, { date: '2025-02-29' }),
      400,
      'Give a day from 2000 up to a year from today',
    ],
    [
      'a day before 2000',
      ({ wallet }) => add(rowId(), wallet, 8, { date: '1999-12-31' }),
      400,
      'Give a day from 2000 up to a year from today',
    ],
    [
      'a day more than a year ahead',
      ({ wallet }) => add(rowId(), wallet, 8, { date: pastAYear }),
      400,
      'Give a day from 2000 up to a year from today',
    ],
    [
      'a day of the wrong shape',
      ({ wallet }) => add(rowId(), wallet, 8, { date: '14/10/2025' }),
      400,
      'Give a day from 2000 up to a year from today',
    ],
    [
      'a payee that is too long',
      ({ wallet }) => add(rowId(), wallet, 8, { payee: 'x'.repeat(81) }),
      400,
      'A payee can be up to 80 characters',
    ],
    [
      'a payee that is not text',
      ({ wallet }) => add(rowId(), wallet, 8, { payee: 7 }),
      400,
      'A payee can be up to 80 characters',
    ],
    [
      'a note that is too long',
      ({ wallet }) => add(rowId(), wallet, 8, { note: 'x'.repeat(501) }),
      400,
      'A note can be up to 500 characters',
    ],
    [
      'a transfer to the account it comes from',
      ({ wallet }) => move(rowId(), wallet, wallet, 8),
      400,
      'Move it between two different accounts',
    ],
    [
      "a transfer to someone else's account",
      ({ wallet, theirAccount }) => move(rowId(), wallet, theirAccount, 8),
      404,
      'Account not found',
    ],
    [
      'a transfer to an archived account',
      ({ wallet, archived }) => move(rowId(), wallet, archived, 8),
      409,
      'Old purse is archived',
    ],
    [
      'a transfer in a category',
      ({ wallet, bank }) => move(rowId(), wallet, bank, 8, { categoryId: food }),
      400,
      'A transfer has no category',
    ],
    [
      'a transfer going nowhere',
      ({ wallet }) => move(rowId(), wallet, null as unknown as string, 8),
      400,
      'Pick the account it goes to',
    ],
    [
      'spending that goes to another account',
      ({ wallet, bank }) => add(rowId(), wallet, 8, { toAccountId: bank }),
      400,
      'Only a transfer goes to another account',
    ],
    [
      'a kind that does not exist',
      ({ wallet }) => add(rowId(), wallet, 8, { kind: 'gift' }),
      400,
      'Unknown kind of transaction',
    ],
    [
      'a field it does not know',
      ({ wallet }) => add(rowId(), wallet, 8, { tip: 1 }),
      400,
      'Unknown field tip',
    ],
    [
      'an id of the wrong shape',
      ({ wallet }) => add('ABC', wallet, 8),
      400,
      'Invalid transaction id',
    ],
    [
      'an id already used',
      ({ wallet, mine }) => add(mine, wallet, 8),
      409,
      'That transaction already exists',
    ],
    [
      'a change to one that does not exist',
      () => ({ op: 'updateTransaction', id: rowId(), amountCents: 5 }),
      404,
      'Transaction not found',
    ],
    [
      "a change to someone else's",
      ({ theirs }) => ({ op: 'updateTransaction', id: theirs, amountCents: 5 }),
      404,
      'Transaction not found',
    ],
    [
      "deleting someone else's",
      ({ theirs }) => ({ op: 'removeTransaction', id: theirs }),
      404,
      'Transaction not found',
    ],
    [
      'a change that changes nothing',
      ({ mine }) => ({ op: 'updateTransaction', id: mine }),
      400,
      'Nothing to change',
    ],
    [
      'spending turned into a transfer that keeps its category',
      ({ mine, bank }) => ({
        op: 'updateTransaction',
        id: mine,
        kind: 'transfer',
        toAccountId: bank,
      }),
      400,
      'A transfer has no category',
    ],
    [
      'a transfer turned into spending with no category',
      ({ moved }) => ({ op: 'updateTransaction', id: moved, kind: 'expense', toAccountId: null }),
      400,
      'Pick a category',
    ],
    [
      'a transfer turned into spending that still goes to another account',
      ({ moved }) => ({ op: 'updateTransaction', id: moved, kind: 'expense', categoryId: food }),
      400,
      'Only a transfer goes to another account',
    ],
    [
      'a transfer moved onto the account it goes to',
      ({ moved, bank }) => ({ op: 'updateTransaction', id: moved, accountId: bank }),
      400,
      'Move it between two different accounts',
    ],
    [
      'a transfer sent to an archived account',
      ({ moved, archived }) => ({ op: 'updateTransaction', id: moved, toAccountId: archived }),
      409,
      'Old purse is archived',
    ],
    [
      'a move to an archived account',
      ({ mine, archived }) => ({ op: 'updateTransaction', id: mine, accountId: archived }),
      409,
      'Old purse is archived',
    ],
    [
      'a change to an amount over the most',
      ({ mine }) => ({ op: 'updateTransaction', id: mine, amountCents: 1_000_000_001 }),
      400,
      'An amount is more than 0 and up to 10,000,000',
    ],
  ])('refuses %s, saving nothing', async (_what, change, status, error) => {
    const { me, wallet } = await withWallet();
    const [archived, mine, bank, moved] = [rowId(), rowId(), rowId(), rowId()];
    await send(me, [
      addAccount(archived, 'cash', 0, 'Old purse'),
      addAccount(bank, 'bank', 0, 'Bank'),
      { op: 'archiveAccount', id: archived, archived: true },
      { op: 'archiveCategory', id: transport, archived: true },
      add(mine, wallet, 500),
      move(moved, wallet, bank, 2_000),
    ]);
    const other = person('other');
    const [theirAccount, theirCategory, theirs] = [rowId(), rowId(), rowId()];
    await send(other, [
      addAccount(theirAccount),
      {
        op: 'addCategory',
        category: { id: theirCategory, name: 'Theirs', kind: 'expense', parentId: null },
      },
      add(theirs, theirAccount, 300),
    ]);
    const before = [await listed(me, wallet), await listed(me, bank), await balances(me)];

    const res = await send(me, [
      change({ wallet, archived, mine, bank, moved, theirAccount, theirCategory, theirs }),
    ]);
    expect(res).toEqual({ status, data: { error } });
    expect([await listed(me, wallet), await listed(me, bank), await balances(me)]).toEqual(before);
    expect(await listed(other, theirAccount)).toEqual([
      expect.objectContaining({ id: theirs, amountCents: 300 }),
    ]);
  });

  it('takes tomorrow in UTC, which is already today for people ahead of it', async () => {
    const { me, wallet } = await withWallet();
    expect((await send(me, [add(rowId(), wallet, 800, { date: tomorrow })])).status).toBe(200);
  });

  it('takes a day still to come, up to a year ahead, counted in the balance at once', async () => {
    const { me, wallet } = await withWallet();
    const nextMonth = rateDay(Date.now() + 30 * 864e5);
    const aYear = rateDay(Date.now() + 366 * 864e5);
    expect(
      await send(me, [
        add(rowId(), wallet, 800, { date: nextMonth }),
        add(rowId(), wallet, 200, { date: aYear }),
      ]),
    ).toEqual({ status: 200, data: { ok: true } });
    expect((await listed(me, wallet)).map((t) => t.date)).toEqual(
      expect.arrayContaining([nextMonth, aYear]),
    );
    expect((await balances(me))[wallet]).toBe(9_000);
  });

  it('pages newest first by a cursor, never skipping or repeating ones on the same day', async () => {
    const { me, wallet } = await withWallet();
    // Saved in one batch, so the five on the same day were saved at the same moment too
    const sameDay = Array.from({ length: 5 }, () => rowId());
    const [older, newer] = [rowId(), rowId()];
    await send(me, [
      add(older, wallet, 1, { date: '2025-10-01' }),
      ...sameDay.map((id) => add(id, wallet, 2)),
      add(newer, wallet, 3, { date: '2025-10-20' }),
    ]);
    const seen: string[] = [];
    let before: string | null = null;
    let pages = 0;
    do {
      const query: string = `account=${wallet}&limit=2${before == null ? '' : `&before=${encodeURIComponent(before)}`}`;
      const res = await page(me, query);
      expect(res.status).toBe(200);
      expect(res.data.transactions.length).toBeLessThanOrEqual(2);
      seen.push(...res.data.transactions.map((t: { id: string }) => t.id));
      before = res.data.nextBefore;
      pages++;
    } while (before != null);
    expect(pages).toBe(4);
    expect(seen).toEqual([newer, ...[...sameDay].reverse(), older]);
    // Fifty to a page unless asked
    expect((await page(me, `account=${wallet}`)).data).toMatchObject({ nextBefore: null });
  });

  it('pages an account with incoming transfers and adjustments, each once and in order', async () => {
    const { me, wallet } = await withWallet();
    const bank = rowId();
    const theirs = rowId();
    await send(me, [
      addAccount(bank, 'bank', 50_000, 'Bank'),
      addAccount(theirs, 'bank', 0, 'Other'),
    ]);
    // Its own spending, transfers into it and out of it, on the same days and between,
    // with other accounts' entries around them that it never lists
    const days = ['2025-10-01', '2025-10-05', '2025-10-05', '2025-10-09', '2025-10-12'];
    const expected: string[] = [];
    const changes: unknown[] = [];
    days.forEach((date, i) => {
      const [own, into, out, elsewhere] = [rowId(), rowId(), rowId(), rowId()];
      changes.push(
        add(own, wallet, 100 + i, { date }),
        move(into, bank, wallet, 200 + i, { date }),
        move(out, wallet, theirs, 300 + i, { date }),
        add(elsewhere, bank, 400 + i, { date }),
      );
      expected.push(own, into, out);
    });
    await send(me, changes);
    const adjustment = `j${rowId()}`;
    await api.sql(
      `INSERT INTO balance_adjustments (email, id, account_id, amount_cents, date, created_at)
       SELECT email, ?, account_id, -200, date, created_at FROM transactions WHERE email = ? AND id = ?`,
      adjustment,
      me,
      expected[3],
    );
    expected.push(adjustment);
    const whole = (await page(me, `account=${wallet}&limit=200`)).data.transactions as {
      id: string;
      kind: string;
    }[];
    expect(new Set(whole.map((t) => t.id))).toEqual(new Set(expected));
    expect(whole).toHaveLength(expected.length);
    const adjustmentIndex = whole.findIndex((entry) => entry.id === adjustment);
    expect(whole[adjustmentIndex].kind).toBe('adjustment');
    expect(adjustmentIndex).toBeLessThan(whole.findIndex((entry) => entry.id === expected[3]));
    // A page at a time gives the same, in the same order, whatever the page size
    for (const size of [1, 2, 4]) {
      const seen: string[] = [];
      let before: string | null = null;
      do {
        const query: string = `account=${wallet}&limit=${size}${before == null ? '' : `&before=${encodeURIComponent(before)}`}`;
        const res = await page(me, query);
        expect(res.status).toBe(200);
        expect(res.data.transactions.length).toBeLessThanOrEqual(size);
        seen.push(...res.data.transactions.map((t: { id: string }) => t.id));
        before = res.data.nextBefore;
      } while (before != null);
      expect(seen).toEqual(whole.map((t) => t.id));
    }
    // The bank lists the transfers it sent, not those into the wallet twice
    const bankIds = (await listed(me, bank)).map((t) => t.id);
    expect(bankIds.filter((id) => expected.includes(id))).toHaveLength(days.length);
  });

  it('lists a transfer from an account into itself once, should one ever be saved', async () => {
    const { me, wallet } = await withWallet();
    const [own, onto] = [rowId(), rowId()];
    await send(me, [add(own, wallet, 100, { date: '2025-10-02' })]);
    // Every write refuses it; written straight to the database, it's still listed once
    await api.sql(
      `INSERT INTO transactions (email, id, kind, account_id, to_account_id, amount_cents,
         category_id, date, created_at, updated_at)
       VALUES (?, ?, 'transfer', ?, ?, 300, NULL, '2025-10-03', 1, 1)`,
      me,
      onto,
      wallet,
      wallet,
    );
    expect((await listed(me, wallet)).map((t) => t.id)).toEqual([onto, own]);
  });

  it('lists a month across every account, and only the person’s own', async () => {
    const { me, wallet } = await withWallet();
    const bank = rowId();
    const [october, alsoOctober, november] = [rowId(), rowId(), rowId()];
    await send(me, [
      addAccount(bank, 'bank', 0, 'Bank'),
      add(october, wallet, 1, { date: '2025-10-01' }),
      add(alsoOctober, bank, 2, { date: '2025-10-31' }),
      add(november, wallet, 3, { date: '2025-11-01' }),
    ]);
    const other = person('other');
    const theirs = rowId();
    await send(other, [addAccount(theirs), add(rowId(), theirs, 4, { date: '2025-10-15' })]);
    const res = await page(me, 'month=2025-10');
    expect(res.status).toBe(200);
    expect(res.data.transactions.map((t: { id: string }) => t.id)).toEqual([alsoOctober, october]);
    expect((await page(me, 'month=2025-09')).data.transactions).toEqual([]);
  });

  it.each([
    ['nothing to list', ''],
    ['both an account and a month', `account=${'c'.repeat(16)}&month=2025-10`],
    ['a month of the wrong shape', 'month=2025-13'],
    ['a limit of 0', 'month=2025-10&limit=0'],
    ['a limit over 200', 'month=2025-10&limit=201'],
    ['a limit that is not a number', 'month=2025-10&limit=lots'],
    ['a cursor of the wrong shape', 'month=2025-10&before=yesterday'],
  ])('refuses a list with %s', async (_what, query) => {
    const res = await page(person('me'), query);
    expect(res.status).toBe(400);
    expect(typeof res.data.error).toBe('string');
  });

  // A change saved whose answer never reached the app still waits there; a read of the
  // balances or a month's totals names such changes, and says which it holds already, so
  // the app never counts one of them on top a second time
  describe('reads that name changes still waiting in the app', () => {
    const named = (who: string, path: string, ids: string[]) =>
      api.call(who, 'GET', path, undefined, { 'X-Pending-Changes': ids.join(',') });

    it('say which of them the balances and the totals hold already', async () => {
      const { me, wallet } = await withWallet();
      const [saved, waiting] = [rowId(), rowId()];
      await send(me, [add(rowId(), wallet, 800, { date: '2025-10-14' })], [saved]);

      const ledger = await named(me, '/api/accounts', [saved, waiting]);
      expect(ledger.status).toBe(200);
      expect(ledger.data.alreadySaved).toEqual([saved]);
      expect(ledger.data.accounts).toEqual([
        expect.objectContaining({ id: wallet, balanceCents: 9_200 }),
      ]);
      const totals = await named(me, '/api/summary?month=2025-10', [waiting, saved]);
      expect(totals.status).toBe(200);
      expect(totals.data).toMatchObject({ spentCents: 800, alreadySaved: [saved] });

      // Someone else's saved change is never theirs to see
      const other = person('other');
      expect((await named(other, '/api/accounts', [saved])).data.alreadySaved).toEqual([]);
      // Naming none, the answer is as it always was
      expect((await api.call(me, 'GET', '/api/accounts')).data).not.toHaveProperty('alreadySaved');
    });

    it.each([
      ['an id of the wrong shape', ['not-an-id']],
      ['more than 200', Array.from({ length: 201 }, () => rowId())],
    ])('refuse %s', async (_what, ids) => {
      const me = person('me');
      for (const path of ['/api/accounts', '/api/summary?month=2025-10']) {
        expect(await named(me, path, ids)).toEqual({
          status: 400,
          data: { error: 'Name up to 200 change ids' },
        });
      }
    });
  });

  describe('payee categories', () => {
    const filed = (who: string, account: string) =>
      api.call(who, 'GET', `/api/payee-categories?account=${account}`);

    it("say each payee's latest category, per kind, trimmed and ignoring case", async () => {
      const { me, wallet } = await withWallet();
      const coffee = rowId();
      await send(me, [
        {
          op: 'addCategory',
          category: { id: coffee, name: 'Coffee', kind: 'expense', parentId: food },
        },
        add(rowId(), wallet, 800, { payee: 'Kopi Corner', date: '2025-10-01' }),
        // Later, and filed elsewhere: this one counts
        add(rowId(), wallet, 900, {
          payee: '  KOPI corner ',
          categoryId: coffee,
          date: '2025-10-05',
        }),
        // Earlier than both, so it doesn't
        add(rowId(), wallet, 700, {
          payee: 'kopi corner',
          categoryId: transport,
          date: '2025-09-30',
        }),
        // Money in from the same payee is filed apart
        add(rowId(), wallet, 5_000, {
          kind: 'income',
          categoryId: salary,
          payee: 'Kopi Corner',
          date: '2025-09-01',
        }),
        add(rowId(), wallet, 1_500, { payee: 'Grab', categoryId: transport, date: '2025-10-02' }),
        // No payee: nothing to remember
        add(rowId(), wallet, 300, { date: '2025-10-06' }),
      ]);
      const res = await filed(me, wallet);
      expect(res.status).toBe(200);
      const byPayee = (res.data.payees as { payee: string; kind: string; categoryId: string }[])
        .map((p) => [p.payee.trim().toLowerCase(), p.kind, p.categoryId])
        .sort((a, b) => (a.join() < b.join() ? -1 : 1));
      expect(byPayee).toEqual([
        ['grab', 'expense', transport],
        ['kopi corner', 'expense', coffee],
        ['kopi corner', 'income', salary],
      ]);
    });

    it("prefer what was filed on the account asked about, then the person's other accounts", async () => {
      const { me, wallet } = await withWallet();
      const bank = rowId();
      await send(me, [
        addAccount(bank, 'bank', 0, 'Bank'),
        add(rowId(), wallet, 800, { payee: 'Grab', categoryId: transport, date: '2025-10-01' }),
        add(rowId(), bank, 800, { payee: 'Grab', date: '2025-10-09' }),
        add(rowId(), bank, 4_000, { payee: 'Tesco', date: '2025-10-03' }),
      ]);
      const category = async (account: string, payee: string) =>
        ((await filed(me, account)).data.payees as { payee: string; categoryId: string }[]).find(
          (p) => p.payee.trim().toLowerCase() === payee.toLowerCase(),
        )?.categoryId;
      expect(await category(wallet, 'Grab')).toBe(transport);
      expect(await category(bank, 'Grab')).toBe(food);
      // Only ever filed on the bank, still known on the wallet
      expect(await category(wallet, 'Tesco')).toBe(food);
    });

    it("never say someone else's, and refuse an account that isn't theirs", async () => {
      const { me, wallet } = await withWallet();
      await send(me, [add(rowId(), wallet, 800, { payee: 'Kopi Corner' })]);
      const { me: other, wallet: theirs } = await withWallet();
      expect(await filed(other, theirs)).toEqual({ status: 200, data: { payees: [] } });
      expect((await filed(other, wallet)).status).toBe(404);
      expect((await api.call(me, 'GET', '/api/payee-categories')).status).toBe(400);
    });
  });

  describe("a month's totals", () => {
    const summary = (who: string, month: string) =>
      api.call(who, 'GET', `/api/summary?month=${month}`);
    const [other, otherIncome] = ['Other', 'Other income'].map(
      (name) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id,
    );

    it('sums spending and income by category; transfers, other months and other people never count', async () => {
      const { me, wallet } = await withWallet();
      const [bank, coffee] = [rowId(), rowId()];
      await send(me, [
        addAccount(bank, 'bank', 0, 'Bank'),
        {
          op: 'addCategory',
          category: { id: coffee, name: 'Coffee', kind: 'expense', parentId: food },
        },
        add(rowId(), wallet, 800, { date: '2025-10-01' }),
        add(rowId(), bank, 300, { date: '2025-10-31', categoryId: coffee }),
        add(rowId(), wallet, 200, { date: '2025-10-20', categoryId: coffee }),
        add(rowId(), wallet, 120, { date: '2025-10-15', categoryId: transport }),
        add(rowId(), bank, 5_000, { kind: 'income', categoryId: salary, date: '2025-10-25' }),
        // Either side of the month
        add(rowId(), wallet, 7_000, { date: '2025-09-30' }),
        add(rowId(), wallet, 9_000, { date: '2025-11-01' }),
      ]);
      // A transfer between the person's own accounts, written straight to the database so
      // this holds whether or not the Worker saves transfers yet
      await api.sql(
        `INSERT INTO transactions (email, id, kind, account_id, to_account_id, amount_cents,
                                   category_id, date, created_at, updated_at)
         VALUES (?, ?, 'transfer', ?, ?, 40000, NULL, '2025-10-10', 0, 0)`,
        me,
        rowId(),
        wallet,
        bank,
      );
      const someoneElse = person('other');
      const theirs = rowId();
      await send(someoneElse, [
        addAccount(theirs),
        add(rowId(), theirs, 6_600, { date: '2025-10-15' }),
      ]);

      expect(await summary(me, '2025-10')).toEqual({
        status: 200,
        data: {
          month: '2025-10',
          firstDay: '2025-10-01',
          lastDay: '2025-10-31',
          incomeCents: 5_000,
          spentCents: 1_420,
          leftCents: 3_580,
          // A subcategory's spending under its own id, never added into its parent's
          spentByCategory: [
            { categoryId: food, cents: 800, entries: 1 },
            { categoryId: coffee, cents: 500, entries: 2 },
            { categoryId: transport, cents: 120, entries: 1 },
          ],
          incomeByCategory: [{ categoryId: salary, cents: 5_000, entries: 1 }],
          spentByDay: [
            { date: '2025-10-01', cents: 800 },
            { date: '2025-10-15', cents: 120 },
            { date: '2025-10-20', cents: 200 },
            { date: '2025-10-31', cents: 300 },
          ],
          tidyUp: { from: '2025-09-01', entries: 0, categoryIds: [other] },
        },
      });
      // A month with nothing in it, and more spent than came in
      expect((await summary(me, '2025-08')).data).toEqual({
        month: '2025-08',
        firstDay: '2025-08-01',
        lastDay: '2025-08-31',
        incomeCents: 0,
        spentCents: 0,
        leftCents: 0,
        spentByCategory: [],
        incomeByCategory: [],
        spentByDay: [],
        tidyUp: { from: '2025-07-01', entries: 0, categoryIds: [other] },
      });
      expect((await summary(me, '2025-11')).data).toMatchObject({ leftCents: -9_000 });
    });

    // What Home's calendar, Plan's rows and Tidy up read from a month's totals (design
    // digest 4.1, 4.2, 4.4): spending by day, how many entries make each category's total
    // and the payee of a lone one, and how much spending since the first of the month
    // before is still in Other

    it('sums spending by day, oldest first; income, transfers, other months and other people never count', async () => {
      const { me, wallet } = await withWallet();
      const [bank, coffee] = [rowId(), rowId()];
      await send(me, [
        addAccount(bank, 'bank', 0, 'Bank'),
        {
          op: 'addCategory',
          category: { id: coffee, name: 'Coffee', kind: 'expense', parentId: food },
        },
        add(rowId(), wallet, 800, { date: '2025-10-14' }),
        add(rowId(), bank, 300, { date: '2025-10-14', categoryId: coffee }),
        add(rowId(), wallet, 120, { date: '2025-10-01', categoryId: transport }),
        add(rowId(), wallet, 4_500, { date: '2025-10-31' }),
        add(rowId(), bank, 5_000, { kind: 'income', categoryId: salary, date: '2025-10-20' }),
        move(rowId(), wallet, bank, 40_000, { date: '2025-10-20' }),
        add(rowId(), wallet, 7_000, { date: '2025-09-30' }),
        add(rowId(), wallet, 9_000, { date: '2025-11-01' }),
      ]);
      const someoneElse = person('other');
      const theirs = rowId();
      await send(someoneElse, [
        addAccount(theirs),
        add(rowId(), theirs, 6_600, { date: '2025-10-05' }),
      ]);

      const october = (await summary(me, '2025-10')).data;
      expect(october.spentByDay).toEqual([
        { date: '2025-10-01', cents: 120 },
        { date: '2025-10-14', cents: 1_100 },
        { date: '2025-10-31', cents: 4_500 },
      ]);
      // The days add up to the month's spending
      expect(october.spentCents).toBe(5_720);
      expect((await summary(me, '2025-08')).data.spentByDay).toEqual([]);
      expect((await summary(someoneElse, '2025-10')).data.spentByDay).toEqual([
        { date: '2025-10-05', cents: 6_600 },
      ]);
    });

    it("counts the entries in each category's total, naming the payee of a lone one", async () => {
      const { me, wallet } = await withWallet();
      const coffee = rowId();
      await send(me, [
        {
          op: 'addCategory',
          category: { id: coffee, name: 'Coffee', kind: 'expense', parentId: food },
        },
        add(rowId(), wallet, 800, { date: '2025-10-02', payee: 'Kopi Corner' }),
        add(rowId(), wallet, 200, { date: '2025-10-03', payee: 'Kopi Corner' }),
        add(rowId(), wallet, 120, { date: '2025-10-04', categoryId: transport, payee: ' Grab ' }),
        add(rowId(), wallet, 300, { date: '2025-10-05', categoryId: coffee }),
        add(rowId(), wallet, 5_000, {
          kind: 'income',
          categoryId: salary,
          date: '2025-10-25',
          payee: 'Acme',
        }),
        // Another month's never makes Transport two
        add(rowId(), wallet, 90, { date: '2025-09-30', categoryId: transport, payee: 'Bus' }),
      ]);
      const october = (await summary(me, '2025-10')).data;
      expect(october.spentByCategory).toEqual([
        // Two entries name no single payee, even the same one twice
        { categoryId: food, cents: 1_000, entries: 2 },
        // A lone entry with no payee names none
        { categoryId: coffee, cents: 300, entries: 1 },
        { categoryId: transport, cents: 120, entries: 1, payee: 'Grab' },
      ]);
      expect(october.incomeByCategory).toEqual([
        { categoryId: salary, cents: 5_000, entries: 1, payee: 'Acme' },
      ]);
    });

    it('counts spending since the first of the month before still in Other or under it', async () => {
      const { me, wallet } = await withWallet();
      const [oddJobs, sorted] = [rowId(), rowId()];
      await send(me, [
        {
          op: 'addCategory',
          category: { id: oddJobs, name: 'Odd jobs', kind: 'expense', parentId: other },
        },
        // The first day of the month before counts, and the month's last
        add(rowId(), wallet, 100, { categoryId: other, date: '2025-09-01' }),
        add(rowId(), wallet, 100, { categoryId: oddJobs, date: '2025-10-20' }),
        add(sorted, wallet, 100, { categoryId: other, date: '2025-10-31' }),
        // Before then, after the month, in another category, or income: none count
        add(rowId(), wallet, 100, { categoryId: other, date: '2025-08-31' }),
        add(rowId(), wallet, 100, { categoryId: other, date: '2025-11-01' }),
        add(rowId(), wallet, 100, { categoryId: food, date: '2025-10-05' }),
        add(rowId(), wallet, 100, { kind: 'income', categoryId: otherIncome, date: '2025-10-05' }),
      ]);
      const theirs = person('other');
      const theirWallet = rowId();
      await send(theirs, [
        addAccount(theirWallet),
        add(rowId(), theirWallet, 100, { categoryId: other, date: '2025-10-05' }),
      ]);

      expect((await summary(me, '2025-10')).data.tidyUp).toEqual({
        from: '2025-09-01',
        entries: 3,
        categoryIds: [other, oddJobs],
      });
      // Sorted into Food, it no longer counts
      await send(me, [{ op: 'recategoriseTransactions', ids: [sorted], categoryId: food }]);
      expect((await summary(me, '2025-10')).data.tidyUp).toMatchObject({ entries: 2 });
      // Archived, a category under Other still counts until its entries are sorted
      expect(
        (await send(me, [{ op: 'archiveCategory', id: oddJobs, archived: true }])).status,
      ).toBe(200);
      expect((await summary(me, '2025-10')).data.tidyUp).toEqual({
        from: '2025-09-01',
        entries: 2,
        categoryIds: [other, oddJobs],
      });
      // Each month looks back to the first of the month before it
      expect((await summary(me, '2025-11')).data.tidyUp).toEqual({
        from: '2025-10-01',
        entries: 2,
        categoryIds: [other, oddJobs],
      });
      // Someone else's are theirs alone, under their own Other
      expect((await summary(theirs, '2025-10')).data.tidyUp).toEqual({
        from: '2025-09-01',
        entries: 1,
        categoryIds: [other],
      });
    });

    it.each([
      ['no month', ''],
      ['a month of the wrong shape', '?month=2025-13'],
      ['a day instead of a month', '?month=2025-10-01'],
      ['a month before 2000', '?month=1999-12'],
    ])('refuses %s', async (_what, query) => {
      const res = await api.call(person('me'), 'GET', `/api/summary${query}`);
      expect(res).toEqual({ status: 400, data: { error: 'Give a month from 2000, like 2026-11' } });
    });
  });

  // Spending over time: the 12 months ending at a month, each summed as a month's totals
  // are, in one read, so the month card can show each category's last 12 months
  describe('the last 12 months', () => {
    const trend = (who: string, query: string, headers?: Record<string, string>) =>
      api.call(who, 'GET', `/api/summary/trend${query}`, undefined, headers);
    /** November 2024 to October 2025, oldest first */
    const TO_OCTOBER = [
      '2024-11',
      '2024-12',
      '2025-01',
      '2025-02',
      '2025-03',
      '2025-04',
      '2025-05',
      '2025-06',
      '2025-07',
      '2025-08',
      '2025-09',
      '2025-10',
    ];
    /** A month with nothing spent or received in it */
    const nothingIn = (month: string) => ({
      month,
      // The calendar month: a month from the 1st
      firstDay: `${month}-01`,
      lastDay: new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0))
        .toISOString()
        .slice(0, 10),
      incomeCents: 0,
      spentCents: 0,
      leftCents: 0,
      spentByCategory: [],
      incomeByCategory: [],
    });

    it('sums each of the 12 months ending at the month by category; transfers, months either side and other people never count', async () => {
      const { me, wallet } = await withWallet();
      const [bank, coffee] = [rowId(), rowId()];
      await send(me, [
        addAccount(bank, 'bank', 0, 'Bank'),
        {
          op: 'addCategory',
          category: { id: coffee, name: 'Coffee', kind: 'expense', parentId: food },
        },
        add(rowId(), wallet, 800, { date: '2025-10-01' }),
        add(rowId(), bank, 300, { date: '2025-10-31', categoryId: coffee }),
        add(rowId(), wallet, 120, { date: '2025-10-15', categoryId: transport, payee: 'Grab' }),
        add(rowId(), bank, 5_000, { kind: 'income', categoryId: salary, date: '2025-10-25' }),
        add(rowId(), wallet, 7_000, { date: '2025-09-30' }),
        add(rowId(), bank, 4_000, { kind: 'income', categoryId: salary, date: '2025-03-10' }),
        // The first day of the 12 months, and either side of them
        add(rowId(), wallet, 50, { date: '2024-11-01' }),
        add(rowId(), wallet, 9_999, { date: '2024-10-31' }),
        add(rowId(), wallet, 9_000, { date: '2025-11-01' }),
      ]);
      await api.sql(
        `INSERT INTO transactions (email, id, kind, account_id, to_account_id, amount_cents,
                                   category_id, date, created_at, updated_at)
         VALUES (?, ?, 'transfer', ?, ?, 40000, NULL, '2025-10-10', 0, 0)`,
        me,
        rowId(),
        wallet,
        bank,
      );
      const other = person('other');
      const theirs = rowId();
      await send(other, [addAccount(theirs), add(rowId(), theirs, 6_600, { date: '2025-10-15' })]);

      const filled: Record<string, object> = {
        '2024-11': {
          month: '2024-11',
          firstDay: '2024-11-01',
          lastDay: '2024-11-30',
          incomeCents: 0,
          spentCents: 50,
          leftCents: -50,
          spentByCategory: [{ categoryId: food, cents: 50, entries: 1 }],
          incomeByCategory: [],
        },
        '2025-03': {
          month: '2025-03',
          firstDay: '2025-03-01',
          lastDay: '2025-03-31',
          incomeCents: 4_000,
          spentCents: 0,
          leftCents: 4_000,
          spentByCategory: [],
          incomeByCategory: [{ categoryId: salary, cents: 4_000, entries: 1 }],
        },
        '2025-09': {
          month: '2025-09',
          firstDay: '2025-09-01',
          lastDay: '2025-09-30',
          incomeCents: 0,
          spentCents: 7_000,
          leftCents: -7_000,
          spentByCategory: [{ categoryId: food, cents: 7_000, entries: 1 }],
          incomeByCategory: [],
        },
        '2025-10': {
          month: '2025-10',
          firstDay: '2025-10-01',
          lastDay: '2025-10-31',
          incomeCents: 5_000,
          spentCents: 1_220,
          leftCents: 3_780,
          // A subcategory's spending under its own id, as a month's totals have it
          spentByCategory: [
            { categoryId: food, cents: 800, entries: 1 },
            { categoryId: coffee, cents: 300, entries: 1 },
            // A lone entry's payee, as a month's totals name it
            { categoryId: transport, cents: 120, entries: 1, payee: 'Grab' },
          ],
          incomeByCategory: [{ categoryId: salary, cents: 5_000, entries: 1 }],
        },
      };
      expect(await trend(me, '?month=2025-10')).toEqual({
        status: 200,
        data: { month: '2025-10', months: TO_OCTOBER.map((m) => filled[m] ?? nothingIn(m)) },
      });
      // The shown month is exactly that month's totals (its days and Tidy up are the
      // month's own, not the 12 months')
      const october = await api.call(me, 'GET', '/api/summary?month=2025-10');
      const { spentByDay: _days, tidyUp: _tidyUp, ...octoberTotals } = october.data;
      expect((await trend(me, '?month=2025-10')).data.months[11]).toEqual(octoberTotals);
      // Someone else's are theirs alone
      expect((await trend(other, '?month=2025-10')).data.months).toEqual([
        ...TO_OCTOBER.slice(0, 11).map(nothingIn),
        {
          month: '2025-10',
          firstDay: '2025-10-01',
          lastDay: '2025-10-31',
          incomeCents: 0,
          spentCents: 6_600,
          leftCents: -6_600,
          spentByCategory: [{ categoryId: food, cents: 6_600, entries: 1 }],
          incomeByCategory: [],
        },
      ]);
    });

    it('says which of the changes it names it counts already', async () => {
      const { me, wallet } = await withWallet();
      const [saved, waiting] = [rowId(), rowId()];
      await send(me, [add(rowId(), wallet, 800, { date: '2025-10-14' })], [saved]);
      const res = await trend(me, '?month=2025-10', {
        'X-Pending-Changes': [waiting, saved].join(','),
      });
      expect(res.status).toBe(200);
      expect(res.data.alreadySaved).toEqual([saved]);
      expect(res.data.months[11]).toMatchObject({ spentCents: 800 });
      // Naming none, the answer says nothing of them
      expect((await trend(me, '?month=2025-10')).data).not.toHaveProperty('alreadySaved');
    });

    it.each([
      ['no month', ''],
      ['a month of the wrong shape', '?month=2025-13'],
      ['a day instead of a month', '?month=2025-10-01'],
      ['a month before 2000', '?month=1999-12'],
    ])('refuses %s', async (_what, query) => {
      expect(await trend(person('me'), query)).toEqual({
        status: 400,
        data: { error: 'Give a month from 2000, like 2026-11' },
      });
    });

    it('refuses more than 200 changes named', async () => {
      const ids = Array.from({ length: 201 }, () => rowId());
      expect(
        await trend(person('me'), '?month=2025-10', { 'X-Pending-Changes': ids.join(',') }),
      ).toEqual({ status: 400, data: { error: 'Name up to 200 change ids' } });
    });
  });

  describe('budgets', () => {
    const summary = async (who: string, month: string) => {
      const res = await api.call(who, 'GET', `/api/summary?month=${month}`);
      expect(res.status).toBe(200);
      return res.data as { budgets?: unknown[]; spentCents: number };
    };
    const budget = (
      categoryId: string,
      fromMonth: string,
      amountCents: number | null,
      carryOver = false,
    ) => ({ op: 'setBudget', categoryId, fromMonth, amountCents, carryOver });
    const line = (
      categoryId: string,
      amountCents: number,
      lastMonthLeftCents: number,
      carryOver = false,
    ) => ({ categoryId, amountCents, carryOver, lastMonthLeftCents });
    const [fun, other] = ['Fun', 'Other'].map(
      (name) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id,
    );

    /** A person with a wallet and Coffee under Food */
    async function withCoffee() {
      const { me, wallet } = await withWallet();
      const coffee = rowId();
      await send(me, [
        {
          op: 'addCategory',
          category: { id: coffee, name: 'Coffee', kind: 'expense', parentId: food },
        },
      ]);
      return { me, wallet, coffee };
    }

    it('keeps a budget every month until it is changed, subcategories counting toward it', async () => {
      const { me, wallet, coffee } = await withCoffee();
      expect((await send(me, [budget(food, '2025-08', 30_000)])).status).toBe(200);
      await send(me, [
        add(rowId(), wallet, 10_000, { date: '2025-08-05' }),
        add(rowId(), wallet, 25_000, { date: '2025-09-05' }),
        add(rowId(), wallet, 2_000, { date: '2025-09-06', categoryId: coffee }),
        add(rowId(), wallet, 15_000, { date: '2025-10-05' }),
        add(rowId(), wallet, 3_000, { date: '2025-10-06', categoryId: coffee }),
      ]);
      // Changed in October: from then on, never before
      expect((await send(me, [budget(food, '2025-10', 40_000)])).status).toBe(200);

      expect(await summary(me, '2025-07')).not.toHaveProperty('budgets');
      expect((await summary(me, '2025-08')).budgets).toEqual([line(food, 30_000, 0)]);
      // What each month before left: RM 300 less RM 100, then RM 300 less RM 250 and RM 20
      expect((await summary(me, '2025-09')).budgets).toEqual([line(food, 30_000, 20_000)]);
      expect((await summary(me, '2025-10')).budgets).toEqual([line(food, 40_000, 3_000)]);
      // RM 400 less RM 150 and RM 30
      expect((await summary(me, '2025-11')).budgets).toEqual([line(food, 40_000, 22_000)]);
      // The totals are as they always were
      expect(await summary(me, '2025-10')).toMatchObject({ spentCents: 18_000 });
      // Someone else's month has none of them
      expect(await summary(person('other'), '2025-10')).not.toHaveProperty('budgets');
    });

    it('with Carry over, adds what last month left, or takes away what it overspent, month to month', async () => {
      const { me, wallet } = await withWallet();
      await send(me, [
        budget(transport, '2025-08', 10_000, true),
        add(rowId(), wallet, 7_000, { date: '2025-08-10', categoryId: transport }),
        add(rowId(), wallet, 15_000, { date: '2025-09-10', categoryId: transport }),
      ]);
      // August left RM 30; September had RM 130 and spent RM 150: RM 20 over
      expect((await summary(me, '2025-08')).budgets).toEqual([line(transport, 10_000, 0, true)]);
      expect((await summary(me, '2025-09')).budgets).toEqual([
        line(transport, 10_000, 3_000, true),
      ]);
      expect((await summary(me, '2025-10')).budgets).toEqual([
        line(transport, 10_000, -2_000, true),
      ]);

      // Switched off from October: September stays as it was, and October starts fresh
      await send(me, [budget(transport, '2025-10', 10_000, false)]);
      expect((await summary(me, '2025-09')).budgets).toEqual([
        line(transport, 10_000, 3_000, true),
      ]);
      expect((await summary(me, '2025-10')).budgets).toEqual([line(transport, 10_000, -2_000)]);
      expect((await summary(me, '2025-11')).budgets).toEqual([line(transport, 10_000, 10_000)]);
    });

    it('takes a budget away from a month on, and setting one from an earlier month replaces later ones', async () => {
      const { me } = await withWallet();
      await send(me, [budget(food, '2025-08', 30_000), budget(food, '2025-10', null)]);
      expect((await summary(me, '2025-09')).budgets).toEqual([line(food, 30_000, 30_000)]);
      expect(await summary(me, '2025-10')).not.toHaveProperty('budgets');
      expect(await summary(me, '2025-11')).not.toHaveProperty('budgets');
      // Back from November, carrying over: October had none, so nothing to carry
      await send(me, [budget(food, '2025-11', 20_000, true)]);
      expect((await summary(me, '2025-11')).budgets).toEqual([line(food, 20_000, 0, true)]);
      // From August again: what was set for later months goes
      await send(me, [budget(food, '2025-08', 50_000)]);
      expect((await summary(me, '2025-10')).budgets).toEqual([line(food, 50_000, 50_000)]);
      expect((await summary(me, '2025-11')).budgets).toEqual([line(food, 50_000, 50_000)]);
    });

    it('lists budgets in the order the categories are, none for one moved under another', async () => {
      const { me, wallet } = await withWallet();
      await send(me, [budget(other, '2025-10', 5_000), budget(food, '2025-10', 30_000)]);
      // RM 30 on Fun in October
      await send(me, [add(rowId(), wallet, 3_000, { date: '2025-10-12', categoryId: fun })]);
      await send(me, [budget(fun, '2025-10', 8_000)]);
      const temporary = {
        ...line(fun, 6_000, 0),
        period: 'one_month',
        recurring: {
          amountCents: 8_000,
          lastMonthLeftCents: 0,
          carryOver: false,
        },
      };
      expect(
        (await send(me, [{ ...budget(fun, '2025-10', 6_000), period: 'one_month' }])).status,
      ).toBe(200);
      expect((await summary(me, '2025-10')).budgets).toEqual([
        line(food, 30_000, 0),
        temporary,
        line(other, 5_000, 0),
      ]);
      expect((await summary(me, '2025-11')).budgets).toEqual([
        line(food, 30_000, 30_000),
        line(fun, 8_000, 5_000),
        line(other, 5_000, 5_000),
      ]);
      // Fun moved under Food counts toward Food: its own budget is set aside until it's back
      expect((await send(me, [{ op: 'updateCategory', id: fun, parentId: food }])).status).toBe(
        200,
      );
      expect((await summary(me, '2025-10')).budgets).toEqual([
        line(food, 30_000, 0),
        line(other, 5_000, 0),
      ]);
      expect(
        (await send(me, [{ ...budget(fun, '2025-10', 7_000), period: 'one_month' }])).status,
      ).toBe(409);
      // Fun's RM 30 in October is now Food's: Food left RM 270 of RM 300
      expect((await summary(me, '2025-11')).budgets).toEqual([
        line(food, 30_000, 27_000),
        line(other, 5_000, 5_000),
      ]);
      expect((await send(me, [{ op: 'updateCategory', id: fun, parentId: null }])).status).toBe(
        200,
      );
      // Back at the top level, last among them, so listed last
      expect((await summary(me, '2025-10')).budgets).toEqual([
        line(food, 30_000, 0),
        line(other, 5_000, 0),
        temporary,
      ]);
      expect((await summary(me, '2025-11')).budgets).toEqual([
        line(food, 30_000, 30_000),
        line(other, 5_000, 5_000),
        line(fun, 8_000, 5_000),
      ]);
    });

    it('takes from 1 cent up to 10,000,000', async () => {
      const { me } = await withWallet();
      expect(
        (await send(me, [budget(food, '2025-10', 1), budget(fun, '2025-10', 1_000_000_000)]))
          .status,
      ).toBe(200);
      expect((await summary(me, '2025-10')).budgets).toEqual([
        line(food, 1, 0),
        line(fun, 1_000_000_000, 0),
      ]);
    });

    it('carries over exactly from January 2000 at the largest budget', async () => {
      const { me } = await withWallet();
      await send(me, [budget(food, '2000-01', 1_000_000_000, true)]);
      // Nothing spent in the 309 months from January 2000 to September 2025
      expect((await summary(me, '2025-10')).budgets).toEqual([
        line(food, 1_000_000_000, 309 * 1_000_000_000, true),
      ]);
    });

    it('answers a month still to come without budgets, and quickly', async () => {
      const { me } = await withWallet();
      await send(me, [budget(food, '2000-01', 1_000_000_000, true)]);
      const started = Date.now();
      const res = await api.call(me, 'GET', '/api/summary?month=2999-12');
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(res).toEqual({
        status: 200,
        data: {
          month: '2999-12',
          firstDay: '2999-12-01',
          lastDay: '2999-12-31',
          incomeCents: 0,
          spentCents: 0,
          leftCents: 0,
          spentByCategory: [],
          incomeByCategory: [],
          spentByDay: [],
          tidyUp: { from: '2999-11-01', entries: 0, categoryIds: [other] },
        },
      });
    });

    it.each([
      ['a subcategory', 'coffee', {}, 409, 'A budget goes on a top-level category'],
      ['an income category', salary, {}, 409, 'A budget goes on a spending category'],
      ['a category that is not there', 'c'.repeat(16), {}, 404, 'Category not found'],
      ['an archived category', 'archived', {}, 409, 'Fun is archived'],
      ['no month', food, { fromMonth: null }, 400, 'Give a month from 2000 up to this one'],
      [
        'a month of the wrong shape',
        food,
        { fromMonth: '2025-13' },
        400,
        'Give a month from 2000 up to this one',
      ],
      [
        'a month before 2000',
        food,
        { fromMonth: '1999-12' },
        400,
        'Give a month from 2000 up to this one',
      ],
      [
        'a month to come',
        food,
        { fromMonth: '2099-01' },
        400,
        'Give a month from 2000 up to this one',
      ],
      [
        'an amount of nothing',
        food,
        { amountCents: 0 },
        400,
        'A budget is more than 0 and up to 10,000,000',
      ],
      [
        'an amount too large',
        food,
        { amountCents: 1_000_000_001 },
        400,
        'A budget is more than 0 and up to 10,000,000',
      ],
      [
        'part of a cent',
        food,
        { amountCents: 10.5 },
        400,
        'A budget is more than 0 and up to 10,000,000',
      ],
      [
        'no amount said',
        food,
        { amountCents: undefined },
        400,
        'A budget is more than 0 and up to 10,000,000',
      ],
      ['carry over not said', food, { carryOver: 'yes' }, 400, 'Say whether it carries over'],
      ['an unknown field', food, { note: 'x' }, 400, 'Unknown field note'],
      [
        'taking one away from a subcategory',
        'coffee',
        { amountCents: null },
        409,
        'A budget goes on a top-level category',
      ],
      [
        'taking one away from an income category',
        salary,
        { amountCents: null },
        409,
        'A budget goes on a spending category',
      ],
    ])('refuses %s, saving nothing', async (_what, categoryId, more, status, error) => {
      const { me, coffee } = await withCoffee();
      await send(me, [{ op: 'archiveCategory', id: fun, archived: true }]);
      const id = categoryId === 'coffee' ? coffee : categoryId === 'archived' ? fun : categoryId;
      const change = { ...budget(id, '2025-10', 30_000), ...more };
      // All or nothing: the good budget before it isn't saved either
      expect(await send(me, [budget(other, '2025-10', 5_000), change])).toEqual({
        status,
        data: { error },
      });
      expect(await summary(me, '2025-10')).not.toHaveProperty('budgets');
    });

    it("takes a budget away from an archived category, and treats someone else's as missing", async () => {
      const { me } = await withWallet();
      await send(me, [budget(fun, '2025-10', 8_000)]);
      await send(me, [{ op: 'archiveCategory', id: fun, archived: true }]);
      expect((await send(me, [budget(fun, '2025-11', null)])).status).toBe(200);
      expect(await summary(me, '2025-11')).not.toHaveProperty('budgets');

      const theirs = rowId();
      const stranger = person('stranger');
      await send(stranger, [
        {
          op: 'addCategory',
          category: { id: theirs, name: 'Theirs', kind: 'expense', parentId: null },
        },
      ]);
      expect(await send(me, [budget(theirs, '2025-10', 1_000)])).toEqual({
        status: 404,
        data: { error: 'Category not found' },
      });
    });

    it('counts a budget sent again once, and refuses its id with a different one', async () => {
      const { me } = await withWallet();
      const id = rowId();
      expect((await send(me, [budget(food, '2025-10', 30_000)], [id])).status).toBe(200);
      expect((await send(me, [budget(food, '2025-10', 30_000)], [id])).status).toBe(200);
      expect((await summary(me, '2025-10')).budgets).toEqual([line(food, 30_000, 0)]);
      expect((await send(me, [budget(food, '2025-10', 40_000)], [id])).status).toBe(409);
      expect((await summary(me, '2025-10')).budgets).toEqual([line(food, 30_000, 0)]);
    });

    it('holds budgets to top-level spending categories in the database too', async () => {
      const { me, coffee } = await withCoffee();
      const insert = (categoryId: string) =>
        api.sql(
          `INSERT INTO budgets (email, category_id, from_month, amount_cents, carry_over)
           VALUES (?, ?, '2025-10', 100, 0)`,
          me,
          categoryId,
        );
      await expect(insert(coffee)).rejects.toThrow(/top-level spending category/);
      await expect(insert(salary)).rejects.toThrow(/top-level spending category/);
      // Someone else's category is never one of theirs
      const theirs = rowId();
      await send(person('other'), [
        {
          op: 'addCategory',
          category: { id: theirs, name: 'Theirs', kind: 'expense', parentId: null },
        },
      ]);
      await expect(insert(theirs)).rejects.toThrow(/top-level spending category/);
    });
  });

  describe('the export file', () => {
    const HEADER =
      'Date,Time,Kind,Account,To account,Amount,Currency,Category,Parent category,Payee,Note,Id\r\n';
    /** The file as sent, its headers and its text with the byte-order mark kept */
    async function download(who: string) {
      const res = await api.raw(who, 'GET', '/api/export');
      const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer());
      return { status: res.status, headers: res.headers, text };
    }
    const summary = async (who: string) => (await api.call(who, 'GET', '/api/export/summary')).data;

    it('exports signed balance adjustments and restores them as journal rows that Undo removes', async () => {
      const { me, wallet } = await withWallet();
      const [positive, negative] = [rowId(), rowId()];
      expect(
        (
          await send(me, [
            {
              op: 'adjustBalance',
              id: positive,
              accountId: wallet,
              currency: 'MYR',
              date: '2025-10-04',
              deltaCents: 1250,
            },
            {
              op: 'adjustBalance',
              id: negative,
              accountId: wallet,
              currency: 'MYR',
              date: '2025-10-05',
              deltaCents: -750,
            },
          ])
        ).status,
      ).toBe(200);
      const original = await download(me);
      expect(original.text).toContain(
        `2025-10-04,,Balance adjustment,Wallet,,12.50,MYR,,,,,j${positive}\r\n`,
      );
      expect(original.text).toContain(
        `2025-10-05,,Balance adjustment,Wallet,,-7.50,MYR,,,,,j${negative}\r\n`,
      );
      expect(await summary(me)).toMatchObject({
        transactions: 2,
        firstDate: '2025-10-04',
        lastDate: '2025-10-05',
      });
      const ranged = await api.raw(me, 'GET', '/api/export?from=2025-10-05&to=2025-10-05');
      const oneDay = await ranged.text();
      expect(oneDay).toContain(`j${negative}`);
      expect(oneDay).not.toContain(`j${positive}`);

      const rows = readExportRows(parseCsv(original.text)).flatMap((row) =>
        row.problem === undefined && row.adjustment != null
          ? [{ ...row, adjustment: row.adjustment }]
          : [],
      );
      const restored = await withWallet();
      const importId = rowId();
      expect(
        (
          await send(restored.me, [
            {
              op: 'addImport',
              import: {
                id: importId,
                fileName: 'backup.csv',
                accountId: null,
                addedCount: rows.length,
                skippedCount: 0,
              },
            },
            ...rows.map(({ adjustment, date, cents }) => ({
              op: 'adjustBalance',
              id: adjustment.id.slice(1),
              accountId: restored.wallet,
              currency: adjustment.currency,
              date,
              deltaCents: cents,
              importId,
            })),
          ])
        ).status,
      ).toBe(200);
      expect(await balances(restored.me)).toEqual({ [restored.wallet]: 10_500 });
      const totals = await api.call(restored.me, 'GET', '/api/summary?month=2025-10');
      expect(totals.data).toMatchObject({ incomeCents: 0, spentCents: 0 });
      expect((await download(restored.me)).text.split('\r\n').slice(2)).toEqual(
        original.text.split('\r\n').slice(2),
      );

      expect((await send(restored.me, [{ op: 'undoImport', id: importId }])).status).toBe(200);
      expect(await balances(restored.me)).toEqual({ [restored.wallet]: 10_000 });
      expect(await summary(restored.me)).toMatchObject({ transactions: 0 });
    });

    it('holds every opening balance and transaction of the person’s, names as they are now', async () => {
      const { me, wallet } = await withWallet();
      const [bank, card, savings, coffee] = [rowId(), rowId(), rowId(), rowId()];
      const [early, kopi, pay, topUp, latte] = [rowId(), rowId(), rowId(), rowId(), rowId()];
      await send(me, [
        addAccount(bank, 'bank', 0, 'Maybank'),
        // What's owed on it: below zero
        addAccount(card, 'card', -32_000, 'Old card'),
        // Nothing logged on it, but its opening balance is still part of the history
        addAccount(savings, 'bank', 150_000, 'Savings'),
        {
          op: 'addCategory',
          category: { id: coffee, name: 'Coffee', kind: 'expense', parentId: food },
        },
        add(kopi, wallet, 800, { date: '2025-10-01', payee: 'Kopi, "Corner"\nSS2' }),
        add(pay, bank, 500_000, {
          kind: 'income',
          categoryId: salary,
          date: '2025-10-02',
          payee: '=HYPERLINK("x")',
          note: 'October',
        }),
        move(topUp, bank, wallet, 10_000, { date: '2025-10-03' }),
        add(latte, wallet, 123_450, { date: '2025-10-04', categoryId: coffee, note: '-RM5 off' }),
        add(early, card, 5, { date: '2025-09-15', categoryId: transport }),
      ]);
      // Renamed and archived since: written with the name it has now, and still written
      expect(
        (
          await send(me, [
            { op: 'updateAccount', id: wallet, name: 'Purse' },
            { op: 'archiveAccount', id: card, archived: true },
          ])
        ).status,
      ).toBe(200);
      const other = person('other');
      const theirs = rowId();
      await send(other, [addAccount(theirs), add(rowId(), theirs, 6_600, { date: '2025-10-01' })]);

      const file = await download(me);
      expect(file.status).toBe(200);
      expect(file.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
      expect(file.headers.get('Content-Disposition')).toBe(
        `attachment; filename="mahnee-${new Date().toISOString().slice(0, 10)}.csv"`,
      );
      expect(file.headers.get('Cache-Control')).toBe('no-store');
      // Accounts are dated the day they were added, in UTC: today
      const added = new Date().toISOString().slice(0, 10);
      expect(file.text).toBe(
        '\uFEFF' +
          HEADER +
          `${added},,Opening balance,Purse,,100.00,MYR,,,,,${wallet}\r\n` +
          `${added},,Opening balance,Maybank,,0.00,MYR,,,,,${bank}\r\n` +
          // A negative amount stays a number: no ' in front of it
          `${added},,Opening balance,Old card,,-320.00,MYR,,,,,${card}\r\n` +
          `${added},,Opening balance,Savings,,1500.00,MYR,,,,,${savings}\r\n` +
          `2025-09-15,,Spent,Old card,,0.05,MYR,Transport,,,,${early}\r\n` +
          `2025-10-01,,Spent,Purse,,8.00,MYR,Food,,"Kopi, ""Corner""\nSS2",,${kopi}\r\n` +
          // A cell a spreadsheet would run as a formula starts with ' instead
          `2025-10-02,,Received,Maybank,,5000.00,MYR,Salary,,"'=HYPERLINK(""x"")",October,${pay}\r\n` +
          `2025-10-03,,Transfer,Maybank,Purse,100.00,MYR,,,,,${topUp}\r\n` +
          `2025-10-04,,Spent,Purse,,1234.50,MYR,Coffee,Food,,'-RM5 off,${latte}\r\n`,
      );
      expect(await summary(me)).toEqual({
        transactions: 5,
        firstDate: '2025-09-15',
        lastDate: '2025-10-04',
        accounts: 4,
        // The ten defaults and Coffee
        categories: 11,
      });
    });

    it('is the header alone for someone with nothing logged', async () => {
      const me = person('me');
      const file = await download(me);
      expect(file.status).toBe(200);
      expect(file.text).toBe('\uFEFF' + HEADER);
      expect(await summary(me)).toEqual({
        transactions: 0,
        firstDate: null,
        lastDate: null,
        accounts: 0,
        categories: 0,
      });
    });

    it('carries on across pages read from the database, never skipping or repeating one', async () => {
      const { me, wallet } = await withWallet();
      // More than two pages, all on the same day and saved in the same millisecond, so
      // only the id tells them apart
      await api.sql(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2001)
         INSERT INTO transactions (email, id, kind, account_id, amount_cents, category_id,
                                   date, created_at, updated_at)
         SELECT ?, printf('%016x', i), 'expense', ?, 1, ?, '2025-01-01', 0, 0 FROM n`,
        me,
        wallet,
        food,
      );
      // After the header and the wallet's opening balance
      const lines = (await download(me)).text.split('\r\n').slice(2, -1);
      const ids = lines.map((line) => line.split(',').at(-1));
      expect(ids).toEqual(
        Array.from({ length: 2001 }, (_, i) => (i + 1).toString(16).padStart(16, '0')),
      );
      expect((await summary(me)).transactions).toBe(2001);
    }, 30_000);
  });

  it("answers someone else's account as one that doesn't exist", async () => {
    const other = person('other');
    const theirs = rowId();
    await send(other, [addAccount(theirs), add(rowId(), theirs, 800)]);
    const res = await page(person('me'), `account=${theirs}`);
    expect(res).toEqual({ status: 404, data: { error: 'Account not found' } });
  });

  it('keeps to 100,000 transactions on an account, every kind counted', async () => {
    const { me, wallet } = await withWallet();
    const bank = rowId();
    const moving = rowId();
    await send(me, [addAccount(bank, 'bank', 0, 'Bank'), add(moving, bank, 1)]);
    // All but one of them, written straight to the database
    await api.sql(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 99999)
       INSERT INTO transactions (email, id, kind, account_id, amount_cents, category_id,
                                 date, created_at, updated_at)
       SELECT ?, printf('%016x', i), CASE WHEN i % 2 THEN 'expense' ELSE 'income' END, ?,
              1, CASE WHEN i % 2 THEN ? ELSE ? END, '2025-01-01', 0, 0
       FROM n`,
      me,
      wallet,
      food,
      salary,
    );
    // One incoming transfer, and one legacy transfer with the same account on both
    // sides. Each occupies one of the wallet's 99,999 places.
    await api.sql(
      `UPDATE transactions SET kind = 'transfer', category_id = NULL, to_account_id = ?2,
         account_id = CASE WHEN id = printf('%016x', 1) THEN ?3 ELSE ?2 END
       WHERE email = ?1 AND id IN (printf('%016x', 1), printf('%016x', 2))`,
      me,
      wallet,
      bank,
    );
    const full = {
      status: 409,
      data: { error: 'An account can hold up to 100,000 transactions' },
    };
    expect(await send(me, [add(rowId(), wallet, 1), add(rowId(), wallet, 1)])).toEqual(full);
    const lastPlace = await Promise.all([
      send(me, [add(rowId(), wallet, 1)]),
      send(me, [move(rowId(), bank, wallet, 1)]),
    ]);
    expect(lastPlace.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await send(me, [add(rowId(), wallet, 1)])).toEqual(full);
    expect(await send(me, [{ op: 'updateTransaction', id: moving, accountId: wallet }])).toEqual(
      full,
    );
    // A transfer counts on the account it goes to as well
    expect(await send(me, [move(rowId(), bank, wallet, 1)])).toEqual(full);
    // Room again once one is deleted, and other accounts are never held back
    const [first] = await listed(me, wallet);
    expect(
      (
        await send(me, [
          { op: 'removeTransaction', id: first.id },
          { op: 'updateTransaction', id: moving, accountId: wallet },
          add(rowId(), bank, 1),
        ])
      ).status,
    ).toBe(200);
  }, 60_000);

  it('counts a transaction sent again once, a transfer on both its accounts', async () => {
    const { me, wallet } = await withWallet();
    const [bank, topUp, changeId] = [rowId(), rowId(), rowId()];
    await send(me, [addAccount(bank, 'bank', 0, 'Bank')]);
    await send(me, [move(topUp, wallet, bank, 800)], [changeId]);
    // Its answer lost, the app sends it again, with an edit after it
    const again = await send(
      me,
      [move(topUp, wallet, bank, 800), { op: 'updateTransaction', id: topUp, amountCents: 900 }],
      [changeId, rowId()],
    );
    expect(again).toEqual({ status: 200, data: { ok: true } });
    expect(await listed(me, wallet)).toEqual([expect.objectContaining({ amountCents: 900 })]);
    expect(await listed(me, bank)).toEqual([expect.objectContaining({ amountCents: 900 })]);
    expect(await balances(me)).toEqual({ [wallet]: 9_100, [bank]: 900 });
  });

  it('saves a batch of accounts, categories and transactions all or nothing', async () => {
    const me = person('me');
    const [wallet, coffee, bank] = [rowId(), rowId(), rowId()];
    const res = await send(me, [
      addAccount(wallet),
      addAccount(bank, 'bank', 0, 'Bank'),
      {
        op: 'addCategory',
        category: { id: coffee, name: 'Coffee', kind: 'expense', parentId: food },
      },
      add(rowId(), wallet, 800, { categoryId: coffee }),
      move(rowId(), bank, wallet, 5_000),
      add(rowId(), wallet, 0),
    ]);
    expect(res.status).toBe(400);
    expect((await api.call(me, 'GET', '/api/accounts')).data).toEqual({
      accounts: [],
      categories: [],
    });

    // In order, a transaction can follow the accounts and subcategory added before it
    const ok = await send(me, [
      addAccount(wallet),
      addAccount(bank, 'bank', 0, 'Bank'),
      {
        op: 'addCategory',
        category: { id: coffee, name: 'Coffee', kind: 'expense', parentId: food },
      },
      add(rowId(), wallet, 800, { categoryId: coffee }),
      move(rowId(), bank, wallet, 5_000),
    ]);
    expect(ok.status).toBe(200);
    expect((await listed(me, wallet)).map((t) => t.categoryId).sort()).toEqual([coffee, null]);
    expect(await balances(me)).toEqual({ [wallet]: 4_200, [bank]: -5_000 });
  });

  // Each import is recorded, so every device lists it under Recent imports, and Undo
  // deletes exactly that import's entries (D16): a change like any other, through the
  // outbox, counted once by its id.
  describe('recent imports and Undo', () => {
    const recordImport = (id: string, accountId: string | null, more: object = {}) => ({
      op: 'addImport',
      import: {
        id,
        fileName: 'maybank-oct.csv',
        accountId,
        addedCount: 2,
        skippedCount: 1,
        ...more,
      },
    });
    /** A transaction that came in with import `importId` */
    const imported = (
      id: string,
      importId: string,
      accountId: string,
      amountCents: number,
      more: Record<string, unknown> = {},
    ) => ({ ...add(id, accountId, amountCents, more), importId });
    const recent = (who: string) => api.call(who, 'GET', '/api/imports');
    const importIdOf = async (who: string, id: string) =>
      (
        (await api.sql(
          'SELECT import_id AS importId FROM transactions WHERE email = ? AND id = ?',
          who,
          id,
        )) as { importId: string | null }[]
      )[0]?.importId;

    it('records an import before its entries, which name it, and lists it newest first', async () => {
      const { me, wallet } = await withWallet();
      const [first, second, a, b, c] = [rowId(), rowId(), rowId(), rowId(), rowId()];
      const before = Date.now();
      expect(
        await send(me, [
          recordImport(first, wallet),
          imported(a, first, wallet, 800),
          imported(b, first, wallet, 1_200),
        ]),
      ).toEqual({ status: 200, data: { ok: true } });
      // A Mahnee export names its own accounts: it went into none
      await send(me, [
        recordImport(second, null, { fileName: '  mahnee-2026-11-05.csv ', addedCount: 1 }),
        imported(c, second, wallet, 500),
      ]);
      expect(await importIdOf(me, a)).toBe(first);
      expect(await importIdOf(me, c)).toBe(second);
      // An entry added by hand names no import
      const byHand = rowId();
      await send(me, [add(byHand, wallet, 100)]);
      expect(await importIdOf(me, byHand)).toBeNull();

      const res = await recent(me);
      expect(res.status).toBe(200);
      const { imports } = res.data as { imports: Record<string, unknown>[] };
      expect(imports.map((i) => i.id)).toEqual([second, first]);
      expect(imports[1]).toEqual({
        id: first,
        fileName: 'maybank-oct.csv',
        accountId: wallet,
        addedCount: 2,
        skippedCount: 1,
        openingChanged: false,
        createdAt: expect.any(Number),
      });
      // Named as it was trimmed, dated by the server's clock
      expect(imports[0]).toMatchObject({ fileName: 'mahnee-2026-11-05.csv', accountId: null });
      expect(imports[0].createdAt as number).toBeGreaterThanOrEqual(before);
      expect(imports[0].createdAt as number).toBeLessThanOrEqual(Date.now());
      // Someone else sees none of it
      expect((await recent(person('other'))).data).toEqual({ imports: [] });
    });

    it(`lists at most ${10} imports`, async () => {
      const { me, wallet } = await withWallet();
      const ids = Array.from({ length: 12 }, () => rowId());
      for (const id of ids) await send(me, [recordImport(id, wallet)]);
      const { imports } = (await recent(me)).data as { imports: { id: string }[] };
      expect(imports.map((i) => i.id)).toEqual(ids.slice(2).reverse());
    });

    it.each<[string, (wallet: string) => object, number, string]>([
      ['an id that is not a row id', () => recordImport('nope', null), 400, 'Invalid import id'],
      [
        'a file name of nothing',
        (w) => recordImport(rowId(), w, { fileName: '   ' }),
        400,
        'Give the file a name of up to 255 characters',
      ],
      [
        'a file name too long',
        (w) => recordImport(rowId(), w, { fileName: 'x'.repeat(256) }),
        400,
        'Give the file a name of up to 255 characters',
      ],
      [
        'a count past the most a file holds',
        (w) => recordImport(rowId(), w, { addedCount: 5_001 }),
        400,
        'A count is a whole number from 0 to 5,000',
      ],
      [
        'a count that is not whole',
        (w) => recordImport(rowId(), w, { skippedCount: 1.5 }),
        400,
        'A count is a whole number from 0 to 5,000',
      ],
      [
        'an account that does not exist',
        () => recordImport(rowId(), 'f'.repeat(16)),
        404,
        'Account not found',
      ],
      ['a field it does not have', (w) => recordImport(rowId(), w, { rows: 3 }), 400, ''],
    ])('refuses to record %s', async (_what, change, status, error) => {
      const { me, wallet } = await withWallet();
      const res = await send(me, [change(wallet)]);
      expect(res.status).toBe(status);
      if (error !== '') expect(res.data).toEqual({ error });
      expect((await recent(me)).data).toEqual({ imports: [] });
    });

    it('refuses an import recorded twice, and one on another person’s account', async () => {
      const { me, wallet } = await withWallet();
      const id = rowId();
      await send(me, [recordImport(id, wallet)]);
      expect(await send(me, [recordImport(id, wallet)])).toEqual({
        status: 409,
        data: { error: 'That import is already recorded' },
      });
      const other = person('other');
      expect(await send(other, [recordImport(rowId(), wallet)])).toEqual({
        status: 404,
        data: { error: 'Account not found' },
      });
    });

    it('refuses an entry naming an import that is not the person’s own, and saves none of the batch', async () => {
      const { me, wallet } = await withWallet();
      const other = person('other');
      const theirs = rowId();
      const theirWallet = rowId();
      await send(other, [addAccount(theirWallet), recordImport(theirs, theirWallet)]);
      const kept = rowId();
      for (const importId of [theirs, 'a'.repeat(16)]) {
        const res = await send(me, [
          add(kept, wallet, 100),
          imported(rowId(), importId, wallet, 800),
        ]);
        expect(res).toEqual({ status: 404, data: { error: 'Import not found' } });
      }
      expect(await listed(me, wallet)).toEqual([]);
      // Not a row id at all
      expect((await send(me, [imported(rowId(), 'nope', wallet, 800)])).status).toBe(404);
    });

    it('Undo deletes exactly that import’s entries, wherever they are now, and keeps the rest', async () => {
      const { me, wallet } = await withWallet();
      const bank = rowId();
      const [mine, later] = [rowId(), rowId()];
      const [a, b, c, byHand] = [rowId(), rowId(), rowId(), rowId()];
      await send(me, [
        addAccount(bank, 'bank', 0, 'Bank'),
        recordImport(mine, wallet),
        imported(a, mine, wallet, 800),
        imported(b, mine, wallet, 1_200),
        recordImport(later, bank),
        imported(c, later, bank, 5_000, { kind: 'income', categoryId: salary }),
        add(byHand, wallet, 300),
      ]);
      // Changed since it was imported: moved to the bank, its amount edited
      await send(me, [{ op: 'updateTransaction', id: b, accountId: bank, amountCents: 1_500 }]);
      expect(await balances(me)).toEqual({
        [wallet]: 10_000 - 800 - 300,
        [bank]: 5_000 - 1_500,
      });

      expect(await send(me, [{ op: 'undoImport', id: mine }])).toEqual({
        status: 200,
        data: { ok: true },
      });
      expect((await listed(me, wallet)).map((t) => t.id)).toEqual([byHand]);
      expect((await listed(me, bank)).map((t) => t.id)).toEqual([c]);
      expect(await balances(me)).toEqual({ [wallet]: 10_000 - 300, [bank]: 5_000 });
      // No longer among the recent ones; the other stays
      const { imports } = (await recent(me)).data as { imports: { id: string }[] };
      expect(imports.map((i) => i.id)).toEqual([later]);
      const [row] = (await api.sql(
        'SELECT undone_at AS undoneAt FROM imports WHERE email = ? AND id = ?',
        me,
        mine,
      )) as { undoneAt: number | null }[];
      expect(row.undoneAt).toEqual(expect.any(Number));
    });

    it('counts an Undo once, sent again after its answer was lost, and once more from another device changes nothing', async () => {
      const { me, wallet } = await withWallet();
      const [mine, a] = [rowId(), rowId()];
      await send(me, [recordImport(mine, wallet), imported(a, mine, wallet, 800)]);
      const changeId = rowId();
      const undo = { op: 'undoImport', id: mine };
      expect((await send(me, [undo], [changeId])).status).toBe(200);
      // Added again by hand with the same id after the Undo: the answer lost, Undo is sent
      // again and counts once, so the entry added since stays
      await send(me, [add(a, wallet, 800)]);
      expect(await send(me, [undo], [changeId])).toEqual({ status: 200, data: { ok: true } });
      expect((await listed(me, wallet)).map((t) => t.id)).toEqual([a]);
      // Another device's Undo, made before it heard: nothing more goes
      expect(await send(me, [undo])).toEqual({ status: 200, data: { ok: true } });
      expect((await listed(me, wallet)).map((t) => t.id)).toEqual([a]);
    });

    it('counts an import once, sent again with the same change id after its answer was lost', async () => {
      const { me, wallet } = await withWallet();
      const [mine, a] = [rowId(), rowId()];
      const changeIds = [rowId(), rowId()];
      const batch = [recordImport(mine, wallet), imported(a, mine, wallet, 800)];
      expect((await send(me, batch, changeIds)).status).toBe(200);
      expect(await send(me, batch, changeIds)).toEqual({ status: 200, data: { ok: true } });
      expect(((await recent(me)).data as { imports: unknown[] }).imports).toHaveLength(1);
      expect((await listed(me, wallet)).map((t) => t.id)).toEqual([a]);
    });

    it('keeps two people’s imports apart, even with the same id', async () => {
      const first = await withWallet();
      const second = await withWallet();
      const shared = rowId();
      const [a, b] = [rowId(), rowId()];
      await send(first.me, [
        recordImport(shared, first.wallet),
        imported(a, shared, first.wallet, 800),
      ]);
      expect(
        await send(second.me, [
          recordImport(shared, second.wallet),
          imported(b, shared, second.wallet, 500),
        ]),
      ).toEqual({ status: 200, data: { ok: true } });
      expect(await send(second.me, [{ op: 'undoImport', id: shared }])).toEqual({
        status: 200,
        data: { ok: true },
      });
      expect(await listed(second.me, second.wallet)).toEqual([]);
      // The first person's import and entry are as they were
      expect((await listed(first.me, first.wallet)).map((t) => t.id)).toEqual([a]);
      expect(
        ((await recent(first.me)).data as { imports: { id: string }[] }).imports.map((i) => i.id),
      ).toEqual([shared]);
    });

    it('refuses an entry for an import already undone', async () => {
      const { me, wallet } = await withWallet();
      const mine = rowId();
      await send(me, [recordImport(mine, wallet), { op: 'undoImport', id: mine }]);
      expect(await send(me, [imported(rowId(), mine, wallet, 800)])).toEqual({
        status: 409,
        data: { error: 'That import was undone' },
      });
    });

    // Rows from before the account was tracked, kept from counting twice: the import changes
    // the opening balance, and Undo puts it back by the same amount
    const openingOf = async (who: string, id: string) =>
      (
        (await api.sql(
          'SELECT opening_cents AS cents FROM accounts WHERE email = ? AND id = ?',
          who,
          id,
        )) as { cents: number }[]
      )[0]?.cents;

    it('changes the opening balance as part of an import, and Undo puts it back', async () => {
      const { me, wallet } = await withWallet();
      const [mine, a, b] = [rowId(), rowId(), rowId()];
      expect(
        await send(me, [
          recordImport(mine, wallet),
          { op: 'updateAccount', id: wallet, openingCents: 13_935, importId: mine },
          imported(a, mine, wallet, 725),
          imported(b, mine, wallet, 3_210),
        ]),
      ).toEqual({ status: 200, data: { ok: true } });
      expect(await balances(me)).toEqual({ [wallet]: 10_000 });
      const { imports } = (await recent(me)).data as { imports: Record<string, unknown>[] };
      expect(imports[0]).toMatchObject({ id: mine, openingChanged: true });
      const [kept] = (await api.sql(
        'SELECT opening_change_cents AS cents FROM imports WHERE email = ? AND id = ?',
        me,
        mine,
      )) as { cents: number }[];
      expect(kept.cents).toBe(3_935);

      // Edited by hand since: Undo takes back only what the import changed
      await send(me, [{ op: 'updateAccount', id: wallet, openingCents: 14_000 }]);
      expect(await send(me, [{ op: 'undoImport', id: mine }])).toEqual({
        status: 200,
        data: { ok: true },
      });
      expect(await openingOf(me, wallet)).toBe(10_065);
      expect(await listed(me, wallet)).toEqual([]);
      // Once only: undone again from another device, nothing more changes
      await send(me, [{ op: 'undoImport', id: mine }]);
      expect(await openingOf(me, wallet)).toBe(10_065);
    });

    it('leaves the opening balance alone on Undo when the import never changed it', async () => {
      const { me, wallet } = await withWallet();
      const [mine, a] = [rowId(), rowId()];
      await send(me, [recordImport(mine, wallet), imported(a, mine, wallet, 725)]);
      await send(me, [{ op: 'updateAccount', id: wallet, openingCents: 12_000 }]);
      await send(me, [{ op: 'undoImport', id: mine }]);
      expect(await openingOf(me, wallet)).toBe(12_000);
    });

    it.each<
      [string, (ids: { mine: string; wallet: string; bank: string }) => object, number, string]
    >([
      [
        'another account than the one the file went into',
        ({ mine, bank }) => ({ op: 'updateAccount', id: bank, openingCents: 500, importId: mine }),
        409,
        "An import changes only its own account's opening balance",
      ],
      [
        'no opening balance to change',
        ({ mine, wallet }) => ({ op: 'updateAccount', id: wallet, name: 'Purse', importId: mine }),
        400,
        'An import changes only an opening balance',
      ],
      [
        'an import that does not exist',
        ({ wallet }) => ({
          op: 'updateAccount',
          id: wallet,
          openingCents: 500,
          importId: 'f'.repeat(16),
        }),
        404,
        'Import not found',
      ],
    ])(
      'refuses an opening balance changed by an import for %s',
      async (_what, change, status, error) => {
        const { me, wallet } = await withWallet();
        const [mine, bank] = [rowId(), rowId()];
        await send(me, [addAccount(bank, 'bank', 0, 'Bank'), recordImport(mine, wallet)]);
        expect(await send(me, [change({ mine, wallet, bank })])).toEqual({
          status,
          data: { error },
        });
        expect(await openingOf(me, wallet)).toBe(10_000);
        expect(await openingOf(me, bank)).toBe(0);
      },
    );

    it('refuses a second opening balance change for the same import', async () => {
      const { me, wallet } = await withWallet();
      const mine = rowId();
      await send(me, [
        recordImport(mine, wallet),
        { op: 'updateAccount', id: wallet, openingCents: 11_000, importId: mine },
      ]);
      const again = { op: 'updateAccount', id: wallet, openingCents: 12_000, importId: mine };
      const refused = {
        status: 409,
        data: { error: 'That import changed the opening balance already' },
      };
      expect(await send(me, [again])).toEqual(refused);
      // Nor twice in one batch
      const other = rowId();
      expect(
        await send(me, [
          recordImport(other, wallet),
          { op: 'updateAccount', id: wallet, openingCents: 11_500, importId: other },
          { op: 'updateAccount', id: wallet, openingCents: 12_000, importId: other },
        ]),
      ).toEqual(refused);
      expect(await openingOf(me, wallet)).toBe(11_000);
      await send(me, [{ op: 'undoImport', id: mine }]);
      expect(await openingOf(me, wallet)).toBe(10_000);
    });

    it('refuses an opening balance changed by an import already undone', async () => {
      const { me, wallet } = await withWallet();
      const mine = rowId();
      await send(me, [recordImport(mine, wallet), { op: 'undoImport', id: mine }]);
      expect(
        await send(me, [{ op: 'updateAccount', id: wallet, openingCents: 500, importId: mine }]),
      ).toEqual({ status: 409, data: { error: 'That import was undone' } });
      expect(await openingOf(me, wallet)).toBe(10_000);
    });

    it('refuses to undo an import that is not the person’s own, and changes nothing', async () => {
      const { me, wallet } = await withWallet();
      const mine = rowId();
      const a = rowId();
      await send(me, [recordImport(mine, wallet), imported(a, mine, wallet, 800)]);
      const other = person('other');
      expect(await send(other, [{ op: 'undoImport', id: mine }])).toEqual({
        status: 404,
        data: { error: 'Import not found' },
      });
      expect(await send(me, [{ op: 'undoImport', id: 'f'.repeat(16) }])).toEqual({
        status: 404,
        data: { error: 'Import not found' },
      });
      expect((await listed(me, wallet)).map((t) => t.id)).toEqual([a]);
      expect(((await recent(me)).data as { imports: unknown[] }).imports).toHaveLength(1);
    });
  });

  // A range of dates, with a note saying the file holds only those and can't restore
  // balances on its own (D11); everything stays the default
  describe('the export file for some dates', () => {
    async function download(who: string, query: string) {
      const res = await api.raw(who, 'GET', `/api/export?${query}`);
      const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer());
      return { status: res.status, headers: res.headers, text };
    }
    const summary = async (who: string, query: string) =>
      api.call(who, 'GET', `/api/export/summary?${query}`);

    async function withYear() {
      const { me, wallet } = await withWallet();
      const bank = rowId();
      const ids = [rowId(), rowId(), rowId(), rowId()];
      await send(me, [
        addAccount(bank, 'bank', 50_000, 'Bank'),
        // Wallet's other three of the year; a transfer touches the bank
        add(ids[0], wallet, 800, { date: '2024-12-31' }),
        add(ids[1], wallet, 1_200, { date: '2025-01-01', payee: 'Kopi' }),
        move(ids[2], wallet, bank, 3_000, { date: '2025-06-30' }),
        add(ids[3], wallet, 500, { date: '2025-07-01', categoryId: transport }),
      ]);
      await send(me, [
        {
          op: 'addRecurring',
          recurring: {
            id: rowId(),
            kind: 'expense',
            accountId: wallet,
            toAccountId: null,
            amountCents: 9_900,
            categoryId: food,
            payee: 'Gym',
            schedule: 'monthly',
            day: 5,
            startDate: '2025-10-05',
          },
        },
      ]);
      return { me, wallet, bank, ids };
    }

    it('holds only those days, says so, and has no opening balances or repeating items', async () => {
      const { me, ids } = await withYear();
      const file = await download(me, 'from=2025-01-01&to=2025-06-30');
      expect(file.status).toBe(200);
      expect(file.headers.get('Content-Disposition')).toBe(
        'attachment; filename="mahnee-2025-01-01-to-2025-06-30.csv"',
      );
      expect(file.headers.get('Cache-Control')).toBe('no-store');
      expect(file.text).toBe(
        '﻿' +
          'Date,Time,Kind,Account,To account,Amount,Currency,Category,Parent category,Payee,Note,Id\r\n' +
          '2025-01-01,,Only these dates,,,,,,,,' +
          "Entries from 2025-01-01 to 2025-06-30 only. It can't restore balances on its own.,\r\n" +
          `2025-01-01,,Spent,Wallet,,12.00,MYR,Food,,Kopi,,${ids[1]}\r\n` +
          `2025-06-30,,Transfer,Wallet,Bank,30.00,MYR,,,,,${ids[2]}\r\n`,
      );
    });

    it('counts only those days, and the accounts and categories its entries use', async () => {
      const { me } = await withYear();
      expect((await summary(me, 'from=2025-01-01&to=2025-06-30')).data).toEqual({
        transactions: 2,
        firstDate: '2025-01-01',
        lastDate: '2025-06-30',
        accounts: 2,
        categories: 1,
      });
      expect((await summary(me, 'from=2026-01-01&to=2026-12-31')).data).toEqual({
        transactions: 0,
        firstDate: null,
        lastDate: null,
        accounts: 0,
        categories: 0,
      });
      // Everything, as before: every account and category, whether used or not
      expect((await summary(me, '')).data).toMatchObject({ transactions: 4, accounts: 2 });
    });

    it.each([
      'from=2025-01-01',
      'to=2025-06-30',
      'from=2025-07-01&to=2025-06-30',
      'from=2025-02-30&to=2025-03-01',
      'from=yesterday&to=2025-03-01',
      'from=1999-12-31&to=2025-03-01',
    ])('refuses %s, for the file and its count', async (query) => {
      const { me } = await withYear();
      const error = { error: 'Give from and to as days, from on or before to' };
      const file = await api.call(me, 'GET', `/api/export?${query}`);
      expect(file).toEqual({ status: 400, data: error });
      expect(await summary(me, query)).toEqual({ status: 400, data: error });
    });

    it('leaves another person’s entries out', async () => {
      await withYear();
      const other = person('other');
      const file = await download(other, 'from=2025-01-01&to=2025-12-31');
      expect(file.text.split('\r\n').slice(1, -1)).toEqual([
        '2025-01-01,,Only these dates,,,,,,,,' +
          "Entries from 2025-01-01 to 2025-12-31 only. It can't restore balances on its own.,",
      ]);
    });
  });

  describe('searching transactions', () => {
    const search = (who: string, query = '') => api.call(who, 'GET', `/api/search?${query}`);
    /** The ids found, newest first, or the refusal */
    const found = async (who: string, query: string) => {
      const res = await search(who, query);
      expect(res.status).toBe(200);
      return (res.data.transactions as { id: string }[]).map((t) => t.id);
    };
    const [other, otherIncome] = ['Other', 'Other income'].map(
      (name) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id,
    );

    /**
     * A Wallet, a Bank and a Visa card, Coffee under Food, and one transaction on each day
     * from 1 to 9 September 2025 (newest is the 9th):
     *   1 Wallet RM 8.00 Food, paid to "Kopi Corner"
     *   2 Bank RM 8.50 Coffee, note "kopi with Mei"
     *   3 Visa RM 80.00 Transport, paid to "Grab"
     *   4 Wallet RM 8.00 Other
     *   5 Bank RM 1,000.00 Salary, from "ACME"
     *   6 Bank to Wallet RM 50.00, a transfer, note "top-up"
     *   7 Visa RM 12.00 Other, paid to "KOPI KING"
     *   8 Wallet RM 800.00 Other
     *   9 Bank RM 20.00 Other income, note "8 refund"
     */
    async function withHistory() {
      const me = person('me');
      const [wallet, bank, visa, coffee] = [rowId(), rowId(), rowId(), rowId()];
      const t = Array.from({ length: 9 }, () => rowId());
      const day = (n: number) => `2025-09-0${n}`;
      const res = await send(me, [
        addAccount(wallet, 'cash', 10_000),
        addAccount(bank, 'bank', 100_000, 'Bank'),
        addAccount(visa, 'card', 0, 'Visa'),
        {
          op: 'addCategory',
          category: { id: coffee, name: 'Coffee', kind: 'expense', parentId: food },
        },
        add(t[0], wallet, 800, { date: day(1), payee: 'Kopi Corner' }),
        add(t[1], bank, 850, { date: day(2), categoryId: coffee, note: 'kopi with Mei' }),
        add(t[2], visa, 8_000, { date: day(3), categoryId: transport, payee: 'Grab' }),
        add(t[3], wallet, 800, { date: day(4), categoryId: other }),
        add(t[4], bank, 100_000, {
          date: day(5),
          kind: 'income',
          categoryId: salary,
          payee: 'ACME',
        }),
        move(t[5], bank, wallet, 5_000, { date: day(6), note: 'top-up' }),
        add(t[6], visa, 1_200, { date: day(7), categoryId: other, payee: 'KOPI KING' }),
        add(t[7], wallet, 80_000, { date: day(8), categoryId: other }),
        add(t[8], bank, 2_000, {
          date: day(9),
          kind: 'income',
          categoryId: otherIncome,
          note: '8 refund',
        }),
      ]);
      expect(res.status).toBe(200);
      return { me, wallet, bank, visa, coffee, t };
    }

    it('lists every transaction on every account, newest first, with nothing asked', async () => {
      const { me, t } = await withHistory();
      const res = await search(me);
      expect(res.status).toBe(200);
      expect(res.data.nextBefore).toBeNull();
      expect((res.data.transactions as { id: string }[]).map((x) => x.id)).toEqual(
        [...t].reverse(),
      );
      // Each as the account's own list has it
      expect(res.data.transactions[3]).toEqual({
        id: t[5],
        kind: 'transfer',
        accountId: expect.any(String),
        toAccountId: expect.any(String),
        amountCents: 5_000,
        categoryId: null,
        payee: null,
        note: 'top-up',
        date: '2025-09-06',
        time: null,
        createdAt: expect.any(Number),
      });
    });

    it('matches the payee and the note, whatever the case, across all accounts', async () => {
      const { me, t } = await withHistory();
      expect(await found(me, 'q=kopi')).toEqual([t[6], t[1], t[0]]);
      expect(await found(me, 'q=KoPi%20Corner')).toEqual([t[0]]);
      expect(await found(me, 'q=top-up')).toEqual([t[5]]);
      expect(await found(me, 'q=nothing%20like%20this')).toEqual([]);
    });

    it("matches a category's name, a subcategory found by its parent's too", async () => {
      const { me, t } = await withHistory();
      expect(await found(me, 'q=transport')).toEqual([t[2]]);
      expect(await found(me, 'q=coffee')).toEqual([t[1]]);
      expect(await found(me, 'q=food')).toEqual([t[1], t[0]]);
      expect(await found(me, 'q=salary')).toEqual([t[4]]);
    });

    it('matches an exact amount when what is asked is a number', async () => {
      const { me, t } = await withHistory();
      // RM 8 is 8.00 exactly: not 8.50, 80 or 800; and the note "8 refund" has an 8 in it
      expect(await found(me, 'q=8')).toEqual([t[8], t[3], t[0]]);
      expect(await found(me, 'q=8.00')).toEqual([t[3], t[0]]);
      expect(await found(me, 'q=8.50')).toEqual([t[1]]);
      expect(await found(me, 'q=8.5')).toEqual([t[1]]);
      expect(await found(me, 'q=1%2C000')).toEqual([t[4]]);
      expect(await found(me, 'q=50')).toEqual([t[5]]);
    });

    it('filters by account (transfers into it too), category and days, with or without words', async () => {
      const { me, wallet, visa, coffee, t } = await withHistory();
      expect(await found(me, `account=${wallet}`)).toEqual([t[7], t[5], t[3], t[0]]);
      expect(await found(me, `account=${visa}&q=kopi`)).toEqual([t[6]]);
      // A top-level category brings its subcategories with it; a subcategory only itself
      expect(await found(me, `category=${food}`)).toEqual([t[1], t[0]]);
      expect(await found(me, `category=${coffee}`)).toEqual([t[1]]);
      expect(await found(me, `category=${other}`)).toEqual([t[7], t[6], t[3]]);
      // From and to are both included
      expect(await found(me, 'from=2025-09-03&to=2025-09-07')).toEqual([
        t[6],
        t[5],
        t[4],
        t[3],
        t[2],
      ]);
      // The catch-up: a date range and Other
      expect(await found(me, `category=${other}&from=2025-09-04&to=2025-09-07`)).toEqual([
        t[6],
        t[3],
      ]);
    });

    it('carries on page by page, never skipping or repeating one', async () => {
      const { me, t } = await withHistory();
      const seen: string[] = [];
      let before: string | null = null;
      for (let pages = 0; pages < 10; pages++) {
        const query: string = `limit=2${before == null ? '' : `&before=${before}`}`;
        const res = await search(me, query);
        expect(res.status).toBe(200);
        expect(res.data.transactions.length).toBeLessThanOrEqual(2);
        seen.push(...(res.data.transactions as { id: string }[]).map((x) => x.id));
        before = res.data.nextBefore as string | null;
        if (before == null) break;
      }
      expect(seen).toEqual([...t].reverse());
    });

    it("finds only the person's own, and treats someone else's account or category as missing", async () => {
      const { me, wallet, coffee } = await withHistory();
      const stranger = person('stranger');
      expect(await found(stranger, 'q=kopi')).toEqual([]);
      expect(await found(stranger, '')).toEqual([]);
      expect(await search(stranger, `account=${wallet}`)).toEqual({
        status: 404,
        data: { error: 'Account not found' },
      });
      expect(await search(stranger, `category=${coffee}`)).toEqual({
        status: 404,
        data: { error: 'Category not found' },
      });
      expect((await search(me, `account=${rowId()}`)).status).toBe(404);
    });

    it('finds words up to 100 characters long, and % _ and \\ as themselves', async () => {
      const { me, wallet } = await withHistory();
      const [long, sale, abc, slash] = [rowId(), rowId(), rowId(), rowId()];
      const words = 'y'.repeat(100);
      const res = await send(me, [
        add(long, wallet, 100, { date: '2025-09-10', note: `${'x'.repeat(30)}${words}` }),
        add(sale, wallet, 100, { date: '2025-09-11', note: '100% off_today' }),
        add(abc, wallet, 100, { date: '2025-09-12', note: 'abc' }),
        add(slash, wallet, 100, { date: '2025-09-13', note: 'a\\b' }),
      ]);
      expect(res.status).toBe(200);
      expect(await found(me, `q=${words}`)).toEqual([long]);
      expect(await found(me, `q=${encodeURIComponent('Y'.repeat(100))}`)).toEqual([long]);
      expect(await found(me, `q=${encodeURIComponent('%')}`)).toEqual([sale]);
      expect(await found(me, 'q=_')).toEqual([sale]);
      expect(await found(me, `q=${encodeURIComponent('% off_')}`)).toEqual([sale]);
      // Neither stands for other characters
      expect(await found(me, 'q=a_c')).toEqual([]);
      expect(await found(me, `q=${encodeURIComponent('a%c')}`)).toEqual([]);
      expect(await found(me, `q=${encodeURIComponent('a\\b')}`)).toEqual([slash]);
      // 100 of them, as many as can be asked for
      expect(await found(me, `q=${encodeURIComponent('%'.repeat(100))}`)).toEqual([]);
    });

    it('filters by kind: spending, income, transfers, or several of them', async () => {
      const { me, wallet, t } = await withHistory();
      expect(await found(me, 'kind=expense')).toEqual([t[7], t[6], t[3], t[2], t[1], t[0]]);
      expect(await found(me, 'kind=income')).toEqual([t[8], t[4]]);
      expect(await found(me, 'kind=transfer')).toEqual([t[5]]);
      expect(await found(me, 'kind=expense,income')).toEqual(
        [...t].reverse().filter((id) => id !== t[5]),
      );
      // With the other filters and words
      expect(await found(me, `account=${wallet}&kind=transfer`)).toEqual([t[5]]);
      expect(await found(me, 'kind=income&q=8')).toEqual([t[8]]);
      expect(await search(me, 'kind=spending')).toEqual({
        status: 400,
        data: { error: 'Give kinds from expense, income and transfer' },
      });
    });

    /** What a page says matches beyond it */
    const restOf = (res: { data: Record<string, unknown> }) => ({
      rest: res.data.rest,
      restOfLastDay: res.data.restOfLastDay,
    });
    const none = { entries: 0, spentCents: 0, receivedCents: 0 };

    it('says nothing is left beyond the last page', async () => {
      const { me } = await withHistory();
      const res = await search(me);
      expect(res.data.nextBefore).toBeNull();
      expect(restOf(res)).toEqual({ rest: none, restOfLastDay: null });
    });

    it("says what matches beyond a page, and what of it is on that page's last day", async () => {
      const { me, wallet } = await withHistory();
      // Three more on the 7th, saved after the rest, so newer that day than KOPI KING
      const more = [rowId(), rowId(), rowId()];
      const res0 = await send(
        me,
        more.map((id) => add(id, wallet, 100, { date: '2025-09-07' })),
      );
      expect(res0.status).toBe(200);
      // The 9th, the 8th and one of the three on the 7th
      const res = await search(me, 'limit=3');
      expect(res.status).toBe(200);
      expect(res.data.transactions.map((x: { date: string }) => x.date)).toEqual([
        '2025-09-09',
        '2025-09-08',
        '2025-09-07',
      ]);
      // Beyond it: two of the three and KOPI KING on the 7th, then the 6th to the 1st (the
      // transfer found, but neither spent nor received)
      expect(restOf(res)).toEqual({
        rest: {
          entries: 9,
          spentCents: 200 + 1_200 + 800 + 8_000 + 850 + 800,
          receivedCents: 100_000,
        },
        restOfLastDay: { date: '2025-09-07', entries: 3, spentCents: 1_400, receivedCents: 0 },
      });
    });

    it('counts beyond a page by the same filters, and only the person’s own', async () => {
      const { me, t } = await withHistory();
      const res = await search(me, `category=${other}&limit=1`);
      expect(res.data.transactions.map((x: { id: string }) => x.id)).toEqual([t[7]]);
      expect(restOf(res)).toEqual({
        rest: { entries: 2, spentCents: 1_200 + 800, receivedCents: 0 },
        restOfLastDay: { date: '2025-09-08', ...none },
      });
      const income = await search(me, 'kind=income&limit=1');
      expect(restOf(income)).toEqual({
        rest: { entries: 1, spentCents: 0, receivedCents: 100_000 },
        restOfLastDay: { date: '2025-09-09', ...none },
      });
      // Someone else sees none of it
      const stranger = person('stranger');
      expect(restOf(await search(stranger, 'limit=1'))).toEqual({
        rest: none,
        restOfLastDay: null,
      });
    });

    it('adds up page by page to the same whole, under every filter, ties on a day included', async () => {
      const { me, wallet, coffee } = await withHistory();
      // Three saved together on the 7th: the same day and time saved, told apart by id
      const res0 = await send(
        me,
        [rowId(), rowId(), rowId()].map((id) =>
          add(id, wallet, 300, { date: '2025-09-07', categoryId: other }),
        ),
      );
      expect(res0.status).toBe(200);
      type Sum = { entries: number; spentCents: number; receivedCents: number };
      const addUp = (sum: Sum, rows: { kind: string; amountCents: number }[]) => {
        for (const x of rows) {
          sum.entries++;
          if (x.kind === 'expense') sum.spentCents += x.amountCents;
          if (x.kind === 'income') sum.receivedCents += x.amountCents;
        }
        return sum;
      };
      for (const filter of [
        '',
        'q=kopi',
        `account=${wallet}`,
        `category=${other}`,
        `category=${coffee}`,
        'kind=expense,income',
        'kind=transfer',
        'from=2025-09-03&to=2025-09-07',
        `account=${wallet}&kind=expense&from=2025-09-04`,
      ]) {
        const all = await search(me, `${filter}&limit=200`);
        const whole = addUp({ entries: 0, spentCents: 0, receivedCents: 0 }, all.data.transactions);
        const sum = { entries: 0, spentCents: 0, receivedCents: 0 };
        const seen: string[] = [];
        let before: string | null = null;
        for (let pages = 0; pages < 20; pages++) {
          const query: string = `${filter}&limit=1${before == null ? '' : `&before=${before}`}`;
          const res = await search(me, query);
          expect(res.status).toBe(200);
          addUp(sum, res.data.transactions);
          seen.push(...(res.data.transactions as { id: string }[]).map((x) => x.id));
          const rest = res.data.rest as Sum;
          expect({
            entries: sum.entries + rest.entries,
            spentCents: sum.spentCents + rest.spentCents,
            receivedCents: sum.receivedCents + rest.receivedCents,
          }).toEqual(whole);
          before = res.data.nextBefore as string | null;
          if (before == null) break;
        }
        expect(seen).toEqual((all.data.transactions as { id: string }[]).map((x) => x.id));
        expect(sum).toEqual(whole);
      }
    });

    it('pages through a date range with just the entries and cursor for Home', async () => {
      const { me, t } = await withHistory();
      const range = 'rowsOnly=1&from=2025-09-04&to=2025-09-07&limit=2';
      const first = await search(me, range);
      expect(first.data).toEqual({
        transactions: [t[6], t[5]].map((id) => expect.objectContaining({ id })),
        nextBefore: expect.any(String),
      });
      const next = await search(me, `${range}&before=${first.data.nextBefore}`);
      expect(next.data).toEqual({
        transactions: [t[4], t[3]].map((id) => expect.objectContaining({ id })),
        nextBefore: null,
      });
    });

    it("never counts someone else's, even on the same days", async () => {
      const { me } = await withHistory();
      // The 9th, 8th and 7th on the page; the 6th to the 1st beyond it
      const before = {
        page: {
          rest: { entries: 6, spentCents: 800 + 8_000 + 850 + 800, receivedCents: 100_000 },
          restOfLastDay: { date: '2025-09-07', ...none },
        },
        days: 4,
      };
      expect(restOf(await search(me, 'limit=3'))).toEqual(before.page);
      const stranger = person('stranger');
      const theirs = rowId();
      const res = await send(stranger, [
        addAccount(theirs, 'cash', 0, 'Theirs'),
        add(rowId(), theirs, 4_321, { date: '2025-09-07' }),
        add(rowId(), theirs, 1_234, { date: '2025-09-09' }),
        add(rowId(), theirs, 999, { date: '2025-09-01' }),
      ]);
      expect(res.status).toBe(200);
      expect(restOf(await search(me, 'limit=3'))).toEqual(before.page);
      expect((await search(me, 'from=2025-09-03&to=2025-09-07')).data.elsewhere).toBe(before.days);
    });

    it('says on the first page whether the person has any entry at all, theirs alone', async () => {
      const { me } = await withHistory();
      // However narrow the search, and whatever matches it
      expect((await search(me, 'q=nothing-like-this')).data.anywhere).toBe(true);
      const first = await search(me, 'limit=1');
      expect(first.data.anywhere).toBe(true);
      const second = await search(me, `limit=1&before=${first.data.nextBefore}`);
      expect(second.status).toBe(200);
      expect('anywhere' in second.data).toBe(false);
      // Someone with none, beside someone with many
      expect((await search(person('stranger'))).data.anywhere).toBe(false);
    });

    it('says how many match outside the days asked for, on the first page only', async () => {
      const { me } = await withHistory();
      const days = 'from=2025-09-03&to=2025-09-07';
      expect((await search(me, days)).data.elsewhere).toBe(4);
      expect((await search(me, `q=kopi&${days}`)).data.elsewhere).toBe(2);
      expect((await search(me, `kind=transfer&${days}`)).data.elsewhere).toBe(0);
      expect((await search(me, 'from=2025-09-08')).data.elsewhere).toBe(7);
      expect((await search(me, 'to=2025-09-01')).data.elsewhere).toBe(8);
      // Not asked for days, or a later page: not said
      expect('elsewhere' in (await search(me, 'q=kopi')).data).toBe(false);
      const first = await search(me, `${days}&limit=1`);
      const second = await search(me, `${days}&limit=1&before=${first.data.nextBefore}`);
      expect(second.status).toBe(200);
      expect('elsewhere' in second.data).toBe(false);
      // Someone else's are never counted
      expect((await search(person('stranger'), days)).data.elsewhere).toBe(0);
    });

    it.each([
      ['an unknown kind', 'kind=spending'],
      ['a kind named twice', 'kind=income,income'],
      ['a day that is not a day', 'from=2025-02-30'],
      ['a to that is not a day', 'to=yesterday'],
      ['too many at a time', 'limit=201'],
      ['none at a time', 'limit=0'],
      ['an unknown place to carry on from', 'before=nowhere'],
      ['words longer than 100 characters', `q=${'a'.repeat(101)}`],
    ])('refuses %s', async (_what, query) => {
      const { me } = await withHistory();
      const res = await search(me, query);
      expect(res.status).toBe(400);
      expect(typeof res.data.error).toBe('string');
    });
  });

  describe('changing many transactions at once', () => {
    const [other, otherIncome] = ['Other', 'Other income'].map(
      (name) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id,
    );
    const categoriesOf = async (who: string, account: string) =>
      Object.fromEntries((await listed(who, account)).map((t) => [t.id, t.categoryId]));

    /** A Wallet (RM 100) with three things spent in Other, one on Food and one received */
    async function withSpending() {
      const { me, wallet } = await withWallet();
      const spent = [rowId(), rowId(), rowId()];
      const [lunch, pay] = [rowId(), rowId()];
      expect(
        (
          await send(me, [
            ...spent.map((id, i) => add(id, wallet, 100 * (i + 1), { categoryId: other })),
            add(lunch, wallet, 1_000),
            add(pay, wallet, 5_000, { kind: 'income', categoryId: salary }),
          ])
        ).status,
      ).toBe(200);
      return { me, wallet, spent, lunch, pay };
    }

    it('moves many to another category in one change, balances as they were', async () => {
      const { me, wallet, spent, lunch, pay } = await withSpending();
      const before = await balances(me);
      const res = await send(me, [
        { op: 'recategoriseTransactions', ids: spent, categoryId: food },
      ]);
      expect(res).toEqual({ status: 200, data: { ok: true } });
      expect(await categoriesOf(me, wallet)).toEqual({
        [spent[0]]: food,
        [spent[1]]: food,
        [spent[2]]: food,
        [lunch]: food,
        [pay]: salary,
      });
      expect(await balances(me)).toEqual(before);
      // Undo: one change per category they came from
      expect(
        (await send(me, [{ op: 'recategoriseTransactions', ids: spent, categoryId: other }]))
          .status,
      ).toBe(200);
      expect((await categoriesOf(me, wallet))[spent[1]]).toBe(other);
    });

    it('deletes many in one change, and Undo adds each again with its own id', async () => {
      const { me, wallet, spent, lunch, pay } = await withSpending();
      expect((await balances(me))[wallet]).toBe(10_000 - 600 - 1_000 + 5_000);
      const res = await send(me, [{ op: 'removeTransactions', ids: [...spent, pay] }]);
      expect(res).toEqual({ status: 200, data: { ok: true } });
      expect((await listed(me, wallet)).map((t) => t.id)).toEqual([lunch]);
      expect((await balances(me))[wallet]).toBe(10_000 - 1_000);
      const again = await send(
        me,
        spent.map((id, i) => add(id, wallet, 100 * (i + 1), { categoryId: other })),
      );
      expect(again.status).toBe(200);
      expect((await listed(me, wallet)).map((t) => t.id).sort()).toEqual([...spent, lunch].sort());
      expect((await balances(me))[wallet]).toBe(10_000 - 600 - 1_000);
    });

    it('counts a change sent again after its answer was lost once', async () => {
      const { me, wallet, spent } = await withSpending();
      const id = rowId();
      const remove = { op: 'removeTransactions', ids: spent };
      expect((await send(me, [remove], [id])).status).toBe(200);
      expect(await send(me, [remove], [id])).toEqual({ status: 200, data: { ok: true } });
      expect((await balances(me))[wallet]).toBe(10_000 - 1_000 + 5_000);
      // The same id with another change is refused
      expect((await send(me, [{ ...remove, ids: [spent[0]] }], [id])).status).toBe(409);
    });

    it('takes up to 500 in one change', async () => {
      const { me, wallet } = await withWallet();
      const ids = Array.from({ length: 500 }, () => rowId());
      for (let at = 0; at < ids.length; at += 200) {
        const res = await send(
          me,
          ids.slice(at, at + 200).map((id) => add(id, wallet, 1, { categoryId: other })),
        );
        expect(res.status).toBe(200);
      }
      expect(
        (await send(me, [{ op: 'recategoriseTransactions', ids, categoryId: food }])).status,
      ).toBe(200);
      expect((await send(me, [{ op: 'removeTransactions', ids }])).status).toBe(200);
      expect((await balances(me))[wallet]).toBe(10_000);
    });

    it.each<[string, (s: Awaited<ReturnType<typeof withSpending>>) => unknown, number, string]>([
      [
        'more than 500 at once',
        () => ({
          op: 'removeTransactions',
          ids: Array.from({ length: 501 }, () => rowId()),
        }),
        400,
        'Change up to 500 transactions at once',
      ],
      [
        'more than 500 to move at once',
        () => ({
          op: 'recategoriseTransactions',
          ids: Array.from({ length: 501 }, () => rowId()),
          categoryId: food,
        }),
        400,
        'Change up to 500 transactions at once',
      ],
      [
        'none at all',
        () => ({ op: 'removeTransactions', ids: [] }),
        400,
        'Name at least one transaction',
      ],
      [
        'the same one twice',
        (s) => ({ op: 'removeTransactions', ids: [s.spent[0], s.spent[0]] }),
        400,
        'Name each transaction once',
      ],
      [
        'ids that are not a list',
        (s) => ({ op: 'removeTransactions', ids: s.spent[0] }),
        400,
        'Name the transactions as a list of ids',
      ],
      [
        'one that does not exist',
        (s) => ({ op: 'removeTransactions', ids: [...s.spent, rowId()] }),
        404,
        'Transaction not found',
      ],
      [
        'a category that does not exist',
        (s) => ({ op: 'recategoriseTransactions', ids: s.spent, categoryId: rowId() }),
        404,
        'Category not found',
      ],
      [
        'income moved into a spending category',
        (s) => ({ op: 'recategoriseTransactions', ids: [s.spent[0], s.pay], categoryId: food }),
        409,
        'Income goes in an income category',
      ],
      [
        'spending moved into an income category',
        (s) => ({ op: 'recategoriseTransactions', ids: s.spent, categoryId: otherIncome }),
        409,
        'Spending goes in a spending category',
      ],
      [
        'an unknown field',
        (s) => ({ op: 'removeTransactions', ids: s.spent, categoryId: food }),
        400,
        'Unknown field categoryId',
      ],
    ])('refuses %s and changes nothing', async (_what, make, status, error) => {
      const setup = await withSpending();
      const { me, wallet } = setup;
      const before = { balances: await balances(me), list: await listed(me, wallet) };
      const res = await send(me, [make(setup)]);
      expect(res).toEqual({ status, data: { error } });
      expect(await balances(me)).toEqual(before.balances);
      expect(await listed(me, wallet)).toEqual(before.list);
    });

    it('says how many can be changed at once', async () => {
      const { me } = await withSpending();
      const res = await send(me, [
        { op: 'removeTransactions', ids: Array.from({ length: 501 }, () => rowId()) },
      ]);
      expect(res).toEqual({
        status: 400,
        data: { error: 'Change up to 500 transactions at once' },
      });
    });

    it('refuses an archived category, and a transfer given a category', async () => {
      const { me, wallet, spent } = await withSpending();
      const bank = rowId();
      const transfer = rowId();
      await send(me, [addAccount(bank, 'bank', 0, 'Bank'), move(transfer, wallet, bank, 100)]);
      await send(me, [{ op: 'archiveCategory', id: food, archived: true }]);
      const before = await listed(me, wallet);
      expect(
        (await send(me, [{ op: 'recategoriseTransactions', ids: spent, categoryId: food }])).status,
      ).toBe(409);
      await send(me, [{ op: 'archiveCategory', id: food, archived: false }]);
      expect(
        (
          await send(me, [
            { op: 'recategoriseTransactions', ids: [spent[0], transfer], categoryId: food },
          ])
        ).status,
      ).toBe(400);
      expect(await listed(me, wallet)).toEqual(before);
    });

    it("treats someone else's transactions as missing, and changes none of them", async () => {
      const { me, wallet, spent } = await withSpending();
      const stranger = person('stranger');
      await send(stranger, [addAccount(rowId())]);
      expect((await send(stranger, [{ op: 'removeTransactions', ids: spent }])).status).toBe(404);
      expect(
        (await send(stranger, [{ op: 'recategoriseTransactions', ids: spent, categoryId: food }]))
          .status,
      ).toBe(404);
      expect((await listed(me, wallet)).map((t) => t.id)).toHaveLength(5);
    });
  });

  // "Ask for a time" (owner decision D20): an entry may carry a time of day on the person's
  // own clock (08:12), shown with it and sorting by it within its day; with none it's as
  // before. The export writes it beside the date.
  describe('times on entries', () => {
    it('keeps a time given, and none when none is, whatever Ask for a time says', async () => {
      const { me, wallet } = await withWallet();
      // The setting is Add's question alone: the server keeps a time it's given
      expect((await api.call(me, 'GET', '/api/me')).data.settings.askForTime).toBe(false);
      const [timed, plain] = [rowId(), rowId()];
      expect(
        (await send(me, [add(timed, wallet, 800, { time: '08:12' }), add(plain, wallet, 500)]))
          .status,
      ).toBe(200);
      const byId = Object.fromEntries((await listed(me, wallet)).map((t) => [t.id, t]));
      expect(byId[timed]).toMatchObject({ date: DAY, time: '08:12' });
      expect(byId[plain]).toMatchObject({ date: DAY, time: null });
    });

    it.each([['8:12'], ['24:00'], ['12:60'], ['08:12:00'], [812], ['']])(
      'refuses a time it cannot read (%s), and saves nothing in the batch',
      async (time) => {
        const { me, wallet } = await withWallet();
        const res = await send(me, [
          add(rowId(), wallet, 500),
          add(rowId(), wallet, 800, { time }),
        ]);
        expect(res).toEqual({ status: 400, data: { error: 'Invalid time' } });
        expect(await listed(me, wallet)).toEqual([]);
      },
    );

    it('changes a time, and takes it away', async () => {
      const { me, wallet } = await withWallet();
      const coffee = rowId();
      await send(me, [add(coffee, wallet, 800)]);
      expect(
        (await send(me, [{ op: 'updateTransaction', id: coffee, time: '21:40' }])).status,
      ).toBe(200);
      expect((await listed(me, wallet))[0]).toMatchObject({ time: '21:40' });
      expect((await send(me, [{ op: 'updateTransaction', id: coffee, time: null }])).status).toBe(
        200,
      );
      expect((await listed(me, wallet))[0]).toMatchObject({ time: null });
      expect((await send(me, [{ op: 'updateTransaction', id: coffee, time: '9pm' }])).data).toEqual(
        { error: 'Invalid time' },
      );
    });

    /** Four on one day, saved out of order: 07:05, 20:12, none, 12:30; one the day before */
    async function aDay() {
      const { me, wallet } = await withWallet();
      const [breakfast, dinner, untimed, lunch, before] = [
        rowId(),
        rowId(),
        rowId(),
        rowId(),
        rowId(),
      ];
      // One batch each, so each is saved after the one before
      for (const change of [
        add(breakfast, wallet, 100, { time: '07:05' }),
        add(dinner, wallet, 100, { time: '20:12' }),
        add(untimed, wallet, 100),
        add(lunch, wallet, 100, { time: '12:30' }),
        add(before, wallet, 100, { date: '2025-10-13', time: '23:59' }),
      ]) {
        expect((await send(me, [change])).status).toBe(200);
      }
      return { me, wallet, order: [dinner, lunch, breakfast, untimed, before] };
    }

    it("lists a day's entries by their time, latest first, those with none after", async () => {
      const { me, wallet, order } = await aDay();
      expect((await listed(me, wallet)).map((t) => t.id)).toEqual(order);
      const month = await page(me, 'month=2025-10');
      expect((month.data.transactions as { id: string }[]).map((t) => t.id)).toEqual(order);
      const found = await api.call(me, 'GET', '/api/search?');
      expect((found.data.transactions as { id: string }[]).map((t) => t.id)).toEqual(order);
    });

    it('pages through them one at a time in the same order, none twice or skipped', async () => {
      const { me, wallet, order } = await aDay();
      for (const query of [`account=${wallet}`, 'month=2025-10']) {
        const seen: string[] = [];
        let before: string | null = null;
        do {
          const res = await page(
            me,
            `${query}&limit=1${before == null ? '' : `&before=${encodeURIComponent(before)}`}`,
          );
          expect(res.status).toBe(200);
          seen.push(...(res.data.transactions as { id: string }[]).map((t) => t.id));
          before = res.data.nextBefore as string | null;
        } while (before != null && seen.length < 10);
        expect(seen).toEqual(order);
      }
      const seen: string[] = [];
      let before: string | null = null;
      do {
        const res = await api.call(
          me,
          'GET',
          `/api/search?limit=1${before == null ? '' : `&before=${encodeURIComponent(before)}`}`,
        );
        expect(res.status).toBe(200);
        seen.push(...(res.data.transactions as { id: string }[]).map((t) => t.id));
        before = res.data.nextBefore as string | null;
      } while (before != null && seen.length < 10);
      expect(seen).toEqual(order);
    });

    /**
     * Ties at every place a page can end: two at the same time saved apart (A then B), two at
     * the same time saved together (C and E, the id decides), two with no time saved apart
     * (U1 then U2), and one with no time the day before (P)
     */
    async function ties() {
      const { me, wallet } = await withWallet();
      const [a, b, c, e, u1, u2, p] = Array.from({ length: 7 }, () => rowId());
      for (const changes of [
        [add(a, wallet, 100, { time: '09:00' })],
        [add(b, wallet, 100, { time: '09:00' })],
        [add(c, wallet, 100, { time: '08:00' }), add(e, wallet, 100, { time: '08:00' })],
        [add(u1, wallet, 100)],
        [add(u2, wallet, 100)],
        [add(p, wallet, 100, { date: '2025-10-13' })],
      ]) {
        expect((await send(me, changes)).status).toBe(200);
      }
      return { me, wallet, order: [b, a, e, c, u2, u1, p] };
    }

    /** Every id a read gives, a page of `limit` at a time, as the app carries on */
    async function pageThrough(me: string, path: string, limit: number) {
      const seen: string[] = [];
      let before: string | null = null;
      for (let pages = 0; pages < 20; pages++) {
        const res = await api.call(
          me,
          'GET',
          `${path}&limit=${limit}${before == null ? '' : `&before=${encodeURIComponent(before)}`}`,
        );
        expect(res.status).toBe(200);
        seen.push(...(res.data.transactions as { id: string }[]).map((t) => t.id));
        before = res.data.nextBefore as string | null;
        if (before == null) break;
      }
      return seen;
    }

    it.each([1, 2])(
      'pages through ties %s at a time, in order, none twice or skipped',
      async (limit) => {
        const { me, wallet, order } = await ties();
        expect(await pageThrough(me, `/api/transactions?account=${wallet}`, limit)).toEqual(order);
        expect(await pageThrough(me, '/api/transactions?month=2025-10', limit)).toEqual(order);
        expect(await pageThrough(me, '/api/search?', limit)).toEqual(order);
      },
    );

    it('refuses a place to carry on from written before times (day, saved, id)', async () => {
      const { me, wallet } = await ties();
      const old = `${DAY}_${Date.now()}_${'c'.repeat(16)}`;
      for (const path of [`/api/transactions?account=${wallet}`, '/api/search?']) {
        const res = await api.call(me, 'GET', `${path}&before=${encodeURIComponent(old)}`);
        expect(res).toEqual({ status: 400, data: { error: 'Unknown place to carry on from' } });
      }
    });

    it('writes the time beside the date in the export', async () => {
      const { me, wallet } = await withWallet();
      const [timed, plain] = [rowId(), rowId()];
      await send(me, [
        add(timed, wallet, 800, { time: '08:12', date: '2025-10-01' }),
        add(plain, wallet, 500, { date: '2025-10-02' }),
      ]);
      const res = await api.raw(me, 'GET', '/api/export');
      const text = new TextDecoder().decode(await res.arrayBuffer());
      const lines = text.split('\r\n');
      expect(lines[0]).toBe(
        'Date,Time,Kind,Account,To account,Amount,Currency,Category,Parent category,Payee,Note,Id',
      );
      expect(lines).toContain(`2025-10-01,08:12,Spent,Wallet,,8.00,MYR,Food,,,,${timed}`);
      expect(lines).toContain(`2025-10-02,,Spent,Wallet,,5.00,MYR,Food,,,,${plain}`);
    });
  });
});

describe('recurring', () => {
  let ids = 0;
  /** A fresh row id, as the app makes them: 16 hex characters */
  const rowId = () => (++ids).toString(16).padStart(16, 'f');
  const send = (who: string, changes: unknown[], changeIds = changes.map(() => rowId())) =>
    api.call(who, 'POST', '/api/changes', { changes, ids: changeIds });
  const addAccount = (id: string, name = 'Maybank', kind = 'bank', openingCents = 300_000) => ({
    op: 'addAccount',
    account: { id, name, kind, openingCents },
  });
  const bills = DEFAULT_CATEGORIES.find((c) => c.name === 'Bills')!.id;
  const salary = DEFAULT_CATEGORIES.find((c) => c.name === 'Salary')!.id;
  /** A bill repeating monthly on the 1st, set up from a payment on 1 Oct 2025 */
  const repeat = (
    id: string,
    accountId: string,
    amountCents = 120_000,
    more: Record<string, unknown> = {},
  ) => ({
    op: 'addRecurring',
    recurring: {
      id,
      kind: 'expense',
      accountId,
      toAccountId: null,
      amountCents,
      categoryId: bills,
      payee: 'Rent',
      schedule: 'monthly',
      day: 1,
      startDate: '2025-10-01',
      ...more,
    },
  });
  /** The transaction Log it makes for an occurrence due on `date` */
  const logged = (
    id: string,
    accountId: string,
    date: string,
    more: Record<string, unknown> = {},
  ) => ({
    id,
    kind: 'expense',
    accountId,
    toAccountId: null,
    amountCents: 120_000,
    categoryId: bills,
    payee: 'Rent',
    note: null,
    date,
    ...more,
  });
  const ledger = async (who: string) => {
    const res = await api.call(who, 'GET', '/api/accounts');
    expect(res.status).toBe(200);
    return res.data as {
      accounts: { id: string; balanceCents: number }[];
      recurring?: { id: string; nextDue: string; [k: string]: unknown }[];
    };
  };
  const repeating = async (who: string) => (await ledger(who)).recurring ?? [];
  const nextDue = async (who: string, id: string) =>
    (await repeating(who)).find((r) => r.id === id)?.nextDue;
  const balance = async (who: string, account: string) =>
    (await ledger(who)).accounts.find((a) => a.id === account)?.balanceCents;
  const listed = async (who: string, account: string) => {
    const res = await api.call(who, 'GET', `/api/transactions?account=${account}`);
    expect(res.status).toBe(200);
    return res.data.transactions as { id: string; [k: string]: unknown }[];
  };

  /** A person with Maybank holding RM 3,000 and Rent repeating on it */
  async function withRent() {
    const me = person('me');
    const [bank, rent] = [rowId(), rowId()];
    expect(await send(me, [addAccount(bank), repeat(rent, bank)])).toEqual({
      status: 200,
      data: { ok: true },
    });
    return { me, bank, rent };
  }

  it('sets one up, listed with the ledger and next due after the day it was set up from, recording nothing', async () => {
    const me = person('me');
    const bank = rowId();
    await send(me, [addAccount(bank)]);
    // None yet: the ledger answers as it always did
    expect(await ledger(me)).not.toHaveProperty('recurring');

    const rent = rowId();
    expect(await send(me, [repeat(rent, bank, 120_000, { payee: '  Rent ' })])).toEqual({
      status: 200,
      data: { ok: true },
    });
    expect(await repeating(me)).toEqual([
      {
        id: rent,
        kind: 'expense',
        accountId: bank,
        toAccountId: null,
        amountCents: 120_000,
        categoryId: bills,
        payee: 'Rent',
        schedule: 'monthly',
        day: 1,
        startDate: '2025-10-01',
        nextDue: '2025-11-01',
        archived: false,
        // Saved with its day passed (2025, by the server's clock), it asks first (D19)
        amountVaries: false,
        askFirst: true,
      },
    ]);
    // Nothing moved: no transaction, the balance as it was
    expect(await balance(me, bank)).toBe(300_000);
    expect(await listed(me, bank)).toEqual([]);
    // Someone else never sees it
    expect(await ledger(person('other'))).not.toHaveProperty('recurring');
  });

  it.each([
    [
      'monthly on the 31st, from 31 Jan',
      'monthly',
      31,
      '2025-01-31',
      ['2025-02-28', '2025-03-31', '2025-04-30'],
    ],
    [
      'monthly on the 31st in a leap year',
      'monthly',
      31,
      '2024-01-31',
      ['2024-02-29', '2024-03-31', '2024-04-30'],
    ],
    [
      'monthly on the 30th',
      'monthly',
      30,
      '2025-01-30',
      ['2025-02-28', '2025-03-30', '2025-04-30'],
    ],
    [
      'monthly on the 15th',
      'monthly',
      15,
      '2025-10-15',
      ['2025-11-15', '2025-12-15', '2026-01-15'],
    ],
    // Weekly days run from 1 (Monday) to 7 (Sunday); 13 Oct 2025 was a Monday
    ['weekly on Mondays', 'weekly', 1, '2025-10-13', ['2025-10-20', '2025-10-27', '2025-11-03']],
    ['weekly on Sundays', 'weekly', 7, '2025-10-13', ['2025-10-19', '2025-10-26', '2025-11-02']],
    [
      'weekly on Wednesdays, across a year',
      'weekly',
      3,
      '2025-12-24',
      ['2025-12-31', '2026-01-07', '2026-01-14'],
    ],
  ])(
    'falls due %s, each skip moving it to the next',
    async (_what, schedule, day, startDate, dues) => {
      const me = person('me');
      const [bank, item] = [rowId(), rowId()];
      await send(me, [addAccount(bank), repeat(item, bank, 1_000, { schedule, day, startDate })]);
      expect(await nextDue(me, item)).toBe(dues[0]);
      for (const [i, due] of dues.slice(0, -1).entries()) {
        expect(await send(me, [{ op: 'skipRecurring', id: item, due }])).toEqual({
          status: 200,
          data: { ok: true },
        });
        expect(await nextDue(me, item)).toBe(dues[i + 1]);
      }
      // Skipping records nothing
      expect(await listed(me, bank)).toEqual([]);
      expect(await balance(me, bank)).toBe(300_000);
    },
  );

  it('logs one: the transaction and the next due date in one batch, counted once when sent again', async () => {
    const { me, bank, rent } = await withRent();
    const t = rowId();
    const log = {
      op: 'logRecurring',
      id: rent,
      due: '2025-11-01',
      transaction: logged(t, bank, '2025-11-01'),
    };
    const changeId = rowId();
    expect(await send(me, [log], [changeId])).toEqual({ status: 200, data: { ok: true } });
    expect(await balance(me, bank)).toBe(300_000 - 120_000);
    expect(await listed(me, bank)).toEqual([
      {
        ...logged(t, bank, '2025-11-01'),
        time: null,
        createdAt: expect.any(Number),
        // From Scheduled, this occurrence's (D8), nothing to check
        scheduled: { recurringId: rent, due: '2025-11-01', toCheck: false },
      },
    ]);
    expect(await nextDue(me, rent)).toBe('2025-12-01');

    // Its answer lost and sent again: saved once, moved on once
    expect(await send(me, [log], [changeId])).toEqual({ status: 200, data: { ok: true } });
    expect(await balance(me, bank)).toBe(300_000 - 120_000);
    expect(await listed(me, bank)).toHaveLength(1);
    expect(await nextDue(me, rent)).toBe('2025-12-01');

    // A read naming it says the balances and the next due date hold it already, together
    const named = await api.call(me, 'GET', '/api/accounts', undefined, {
      'X-Pending-Changes': changeId,
    });
    expect(named.data).toMatchObject({
      alreadySaved: [changeId],
      accounts: [expect.objectContaining({ id: bank, balanceCents: 180_000 })],
      recurring: [expect.objectContaining({ id: rent, nextDue: '2025-12-01' })],
    });
  });

  it('refuses logging or skipping an occurrence that was logged or skipped already, saving nothing', async () => {
    const { me, bank, rent } = await withRent();
    await send(me, [
      {
        op: 'logRecurring',
        id: rent,
        due: '2025-11-01',
        transaction: logged(rowId(), bank, '2025-11-01'),
      },
    ]);
    // Another device logs the same one: refused, not logged twice
    const again = await send(me, [
      {
        op: 'logRecurring',
        id: rent,
        due: '2025-11-01',
        transaction: logged(rowId(), bank, '2025-11-01'),
      },
    ]);
    expect(again).toEqual({ status: 409, data: { error: 'That was logged or skipped already' } });
    expect(await send(me, [{ op: 'skipRecurring', id: rent, due: '2025-11-01' }])).toEqual({
      status: 409,
      data: { error: 'That was logged or skipped already' },
    });
    expect(await listed(me, bank)).toHaveLength(1);
    expect(await nextDue(me, rent)).toBe('2025-12-01');
  });

  it('logs income and transfers too: a transfer moves both balances and no total', async () => {
    const me = person('me');
    const [bank, card, pay, cardPayment] = [rowId(), rowId(), rowId(), rowId()];
    await send(me, [
      addAccount(bank),
      addAccount(card, 'Visa', 'card', -50_000),
      repeat(pay, bank, 500_000, {
        kind: 'income',
        categoryId: salary,
        payee: 'Salary',
        day: 25,
        startDate: '2025-10-25',
      }),
      repeat(cardPayment, bank, 30_000, {
        kind: 'transfer',
        toAccountId: card,
        categoryId: null,
        payee: 'Card payment',
        day: 28,
        startDate: '2025-10-28',
      }),
    ]);
    expect(
      (
        await send(me, [
          {
            op: 'logRecurring',
            id: pay,
            due: '2025-11-25',
            transaction: logged(rowId(), bank, '2025-11-25', {
              kind: 'income',
              amountCents: 500_000,
              categoryId: salary,
              payee: 'Salary',
            }),
          },
          {
            op: 'logRecurring',
            id: cardPayment,
            due: '2025-11-28',
            transaction: logged(rowId(), bank, '2025-11-28', {
              kind: 'transfer',
              toAccountId: card,
              amountCents: 30_000,
              categoryId: null,
              payee: 'Card payment',
            }),
          },
        ])
      ).status,
    ).toBe(200);
    expect(await balance(me, bank)).toBe(300_000 + 500_000 - 30_000);
    expect(await balance(me, card)).toBe(-50_000 + 30_000);
    expect(await nextDue(me, pay)).toBe('2025-12-25');
    expect(await nextDue(me, cardPayment)).toBe('2025-12-28');
    const totals = await api.call(me, 'GET', '/api/summary?month=2025-11');
    expect(totals.data).toMatchObject({ incomeCents: 500_000, spentCents: 0 });
  });

  it('changes what it records and when it falls, and Undo of a log puts both back', async () => {
    const { me, bank, rent } = await withRent();
    expect(
      await send(me, [
        { op: 'updateRecurring', id: rent, amountCents: 125_000, payee: 'Rent and parking' },
      ]),
    ).toEqual({ status: 200, data: { ok: true } });
    expect((await repeating(me))[0]).toMatchObject({
      amountCents: 125_000,
      payee: 'Rent and parking',
      nextDue: '2025-11-01',
    });
    // A new day comes with when it's next due, which falls on it
    expect(
      await send(me, [{ op: 'updateRecurring', id: rent, day: 5, nextDue: '2025-11-05' }]),
    ).toEqual({ status: 200, data: { ok: true } });
    expect((await repeating(me))[0]).toMatchObject({ day: 5, nextDue: '2025-11-05' });
    expect(await send(me, [{ op: 'updateRecurring', id: rent, day: 6 }])).toEqual({
      status: 400,
      data: { error: 'Say when it is next due' },
    });
    expect(
      await send(me, [
        { op: 'updateRecurring', id: rent, schedule: 'weekly', day: 1, nextDue: '2025-11-05' },
      ]),
    ).toEqual({ status: 400, data: { error: 'Next due has to fall on its schedule' } });
    expect(await send(me, [{ op: 'updateRecurring', id: rent, kind: 'income' }])).toEqual({
      status: 400,
      data: { error: "A kind can't be changed" },
    });

    // Log it, then Undo: the transaction deleted and the occurrence due again
    const t = rowId();
    await send(me, [
      {
        op: 'logRecurring',
        id: rent,
        due: '2025-11-05',
        transaction: logged(t, bank, '2025-11-05', { amountCents: 125_000 }),
      },
    ]);
    expect(await nextDue(me, rent)).toBe('2025-12-05');
    expect(
      await send(me, [
        { op: 'removeTransaction', id: t },
        { op: 'updateRecurring', id: rent, nextDue: '2025-11-05' },
      ]),
    ).toEqual({ status: 200, data: { ok: true } });
    expect(await nextDue(me, rent)).toBe('2025-11-05');
    expect(await balance(me, bank)).toBe(300_000);
  });

  it('stops one and brings it back; a stopped one is listed but never logged or skipped', async () => {
    const { me, bank, rent } = await withRent();
    expect(await send(me, [{ op: 'archiveRecurring', id: rent, archived: true }])).toEqual({
      status: 200,
      data: { ok: true },
    });
    expect(await repeating(me)).toEqual([expect.objectContaining({ id: rent, archived: true })]);
    expect(
      await send(me, [
        {
          op: 'logRecurring',
          id: rent,
          due: '2025-11-01',
          transaction: logged(rowId(), bank, '2025-11-01'),
        },
      ]),
    ).toEqual({ status: 409, data: { error: 'That no longer repeats' } });
    expect(await send(me, [{ op: 'skipRecurring', id: rent, due: '2025-11-01' }])).toEqual({
      status: 409,
      data: { error: 'That no longer repeats' },
    });
    expect(await listed(me, bank)).toEqual([]);
    await send(me, [{ op: 'archiveRecurring', id: rent, archived: false }]);
    expect(await repeating(me)).toEqual([
      expect.objectContaining({ id: rent, archived: false, nextDue: '2025-11-01' }),
    ]);
  });

  it.each([
    ['an unknown schedule', { schedule: 'yearly' }, 400, 'Repeat monthly or weekly'],
    ['a day of the month past 31', { day: 32 }, 400, 'Pick a day of the month from 1 to 31'],
    ['a day of the month of 0', { day: 0 }, 400, 'Pick a day of the month from 1 to 31'],
    [
      'a weekday past 7',
      { schedule: 'weekly', day: 8 },
      400,
      'Pick a day of the week from 1 (Monday) to 7 (Sunday)',
    ],
    ['a day that is not a whole number', { day: 1.5 }, 400, 'Pick a day of the month from 1 to 31'],
    ['no amount', { amountCents: 0 }, 400, 'An amount is more than 0 and up to 10,000,000'],
    [
      'a start that is not a day',
      { startDate: '2025-02-30' },
      400,
      'Give a day from 2000 up to a year from today',
    ],
    [
      'spending in an income category',
      { categoryId: salary },
      409,
      'Spending goes in a spending category',
    ],
    ['income in a spending category', { kind: 'income' }, 409, 'Income goes in an income category'],
    ['a field it does not have', { note: 'x' }, 400, 'Unknown field note'],
  ])('refuses setting one up with %s', async (_what, more, status, error) => {
    const me = person('me');
    const bank = rowId();
    await send(me, [addAccount(bank)]);
    expect(await send(me, [repeat(rowId(), bank, 120_000, more)])).toEqual({
      status,
      data: { error },
    });
    expect(await repeating(me)).toEqual([]);
  });

  it('refuses one on an archived account, or one with an id already used', async () => {
    const { me, bank, rent } = await withRent();
    expect(await send(me, [repeat(rent, bank)])).toEqual({
      status: 409,
      data: { error: 'That repeating item already exists' },
    });
    await send(me, [{ op: 'archiveAccount', id: bank, archived: true }]);
    expect(await send(me, [repeat(rowId(), bank)])).toEqual({
      status: 409,
      data: { error: 'Maybank is archived' },
    });
  });

  it("treats someone else's account and repeating items as missing, and changes none of them", async () => {
    const { me, bank, rent } = await withRent();
    const stranger = person('stranger');
    const theirs = rowId();
    await send(stranger, [addAccount(theirs)]);
    expect(await send(stranger, [repeat(rowId(), bank)])).toEqual({
      status: 404,
      data: { error: 'Account not found' },
    });
    const notFound = { status: 404, data: { error: 'Repeating item not found' } };
    expect(
      await send(stranger, [
        {
          op: 'logRecurring',
          id: rent,
          due: '2025-11-01',
          transaction: logged(rowId(), theirs, '2025-11-01'),
        },
      ]),
    ).toEqual(notFound);
    expect(await send(stranger, [{ op: 'skipRecurring', id: rent, due: '2025-11-01' }])).toEqual(
      notFound,
    );
    expect(await send(stranger, [{ op: 'updateRecurring', id: rent, amountCents: 1 }])).toEqual(
      notFound,
    );
    expect(await send(stranger, [{ op: 'archiveRecurring', id: rent, archived: true }])).toEqual(
      notFound,
    );
    expect(await repeating(me)).toEqual([
      expect.objectContaining({
        id: rent,
        amountCents: 120_000,
        nextDue: '2025-11-01',
        archived: false,
      }),
    ]);
    expect(await repeating(stranger)).toEqual([]);
  });

  it('saves a log all or nothing with the rest of its batch', async () => {
    const { me, bank, rent } = await withRent();
    const res = await send(me, [
      {
        op: 'logRecurring',
        id: rent,
        due: '2025-11-01',
        transaction: logged(rowId(), bank, '2025-11-01'),
      },
      { op: 'updateRecurring', id: rowId(), amountCents: 1 },
    ]);
    expect(res).toEqual({ status: 404, data: { error: 'Repeating item not found' } });
    expect(await listed(me, bank)).toEqual([]);
    expect(await nextDue(me, rent)).toBe('2025-11-01');
    expect(await balance(me, bank)).toBe(300_000);
  });

  it('holds up to 200 repeating items a person, stopped ones included', async () => {
    const me = person('me');
    const bank = rowId();
    const items = Array.from({ length: 200 }, () => repeat(rowId(), bank, 100));
    expect((await send(me, [addAccount(bank), ...items.slice(0, 100)])).status).toBe(200);
    expect((await send(me, items.slice(100))).status).toBe(200);
    await send(me, [{ op: 'archiveRecurring', id: items[0].recurring.id, archived: true }]);
    expect(await send(me, [repeat(rowId(), bank, 100)])).toEqual({
      status: 409,
      data: { error: 'You can have up to 200 repeating items, stopped ones included' },
    });
    expect(await repeating(me)).toHaveLength(200);
  });
  it.each([
    ['1 cent', 1],
    ['the largest amount', 1_000_000_000],
  ])('takes an amount of %s, setting one up and changing it', async (_what, cents) => {
    const { me, bank, rent } = await withRent();
    const other = rowId();
    expect((await send(me, [repeat(other, bank, cents)])).status).toBe(200);
    expect((await send(me, [{ op: 'updateRecurring', id: rent, amountCents: cents }])).status).toBe(
      200,
    );
    expect((await repeating(me)).map((r) => r.amountCents)).toEqual([cents, cents]);
  });

  it.each([
    ['past the largest amount', 1_000_000_001],
    ['part of a cent', 80.5],
  ])('refuses an amount %s, setting one up and changing it', async (_what, cents) => {
    const { me, bank, rent } = await withRent();
    const refused = {
      status: 400,
      data: { error: 'An amount is more than 0 and up to 10,000,000' },
    };
    expect(await send(me, [repeat(rowId(), bank, cents)])).toEqual(refused);
    expect(await send(me, [{ op: 'updateRecurring', id: rent, amountCents: cents }])).toEqual(
      refused,
    );
    expect(await repeating(me)).toEqual([
      expect.objectContaining({ id: rent, amountCents: 120_000 }),
    ]);
  });

  it("checks a log's transaction as any added one: refused, it saves nothing and stays due", async () => {
    const { me, bank, rent } = await withRent();
    const stranger = person('stranger');
    const theirs = rowId();
    await send(stranger, [addAccount(theirs)]);
    const cases: [Record<string, unknown>, number, string][] = [
      [{ amountCents: 0 }, 400, 'An amount is more than 0 and up to 10,000,000'],
      [{ categoryId: salary }, 409, 'Spending goes in a spending category'],
      [{ accountId: theirs }, 404, 'Account not found'],
      // Logged on the day it was due, never another
      [{ date: '2025-11-02' }, 400, 'A repeating item is logged on the day it was due'],
    ];
    for (const [more, status, error] of cases) {
      const res = await send(me, [
        {
          op: 'logRecurring',
          id: rent,
          due: '2025-11-01',
          transaction: logged(rowId(), bank, '2025-11-01', more),
        },
      ]);
      expect(res).toEqual({ status, data: { error } });
    }
    expect(await listed(me, bank)).toEqual([]);
    expect(await nextDue(me, rent)).toBe('2025-11-01');
    expect(await balance(me, bank)).toBe(300_000);
  });

  it.each([
    [
      'a transfer going nowhere',
      { kind: 'transfer', categoryId: null },
      400,
      'Pick the account it goes to',
    ],
    [
      'a transfer to the same account',
      { kind: 'transfer', categoryId: null, toAccountId: 'SAME' },
      400,
      'Move it between two different accounts',
    ],
    [
      'a transfer with a category',
      { kind: 'transfer', toAccountId: 'CARD' },
      400,
      'A transfer has no category',
    ],
    [
      'a transfer to an archived account',
      { kind: 'transfer', categoryId: null, toAccountId: 'ARCHIVED' },
      409,
      'Old card is archived',
    ],
    [
      "a transfer to someone else's account",
      { kind: 'transfer', categoryId: null, toAccountId: 'THEIRS' },
      404,
      'Account not found',
    ],
    [
      'spending going to another account',
      { toAccountId: 'CARD' },
      400,
      'Only a transfer goes to another account',
    ],
  ])('refuses setting up %s', async (_what, more, status, error) => {
    const me = person('me');
    const stranger = person('stranger');
    const [bank, card, archived, theirs] = [rowId(), rowId(), rowId(), rowId()];
    await send(stranger, [addAccount(theirs)]);
    await send(me, [
      addAccount(bank),
      addAccount(card, 'Visa', 'card', 0),
      addAccount(archived, 'Old card', 'card', 0),
      { op: 'archiveAccount', id: archived, archived: true },
    ]);
    const ends: Record<string, string> = {
      SAME: bank,
      CARD: card,
      ARCHIVED: archived,
      THEIRS: theirs,
    };
    const given = Object.fromEntries(
      Object.entries(more).map(([k, v]) => [k, typeof v === 'string' && v in ends ? ends[v] : v]),
    );
    expect(await send(me, [repeat(rowId(), bank, 30_000, given)])).toEqual({
      status,
      data: { error },
    });
    expect(await repeating(me)).toEqual([]);
  });

  it('starts from any day a transaction can be on: up to a year ahead, but not past it', async () => {
    const me = person('me');
    const bank = rowId();
    await send(me, [addAccount(bank)]);
    const DAY_MS = 24 * 60 * 60 * 1000;
    const utcDay = (days: number) =>
      new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
    const tomorrow = utcDay(1);
    const item = rowId();
    expect(
      await send(me, [
        repeat(item, bank, 1_000, {
          schedule: 'monthly',
          day: Number(tomorrow.slice(8)),
          startDate: tomorrow,
        }),
      ]),
    ).toEqual({ status: 200, data: { ok: true } });
    expect((await repeating(me))[0]).toMatchObject({ startDate: tomorrow });
    expect(await send(me, [repeat(rowId(), bank, 1_000, { startDate: utcDay(369) })])).toEqual({
      status: 400,
      data: { error: 'Give a day from 2000 up to a year from today' },
    });
  });

  it.each([
    ['not a real day', '2025-02-30'],
    ['before 2000', '1999-12-01'],
    ['off its schedule', '2025-11-06'],
    ['not a day at all', 'soon'],
  ])('refuses a next due date %s', async (_what, day) => {
    const { me, rent } = await withRent();
    expect(await send(me, [{ op: 'updateRecurring', id: rent, nextDue: day }])).toEqual({
      status: 400,
      data: { error: 'Next due has to fall on its schedule' },
    });
    expect(await nextDue(me, rent)).toBe('2025-11-01');
  });

  it('refuses logging or skipping one whose account is archived', async () => {
    const { me, bank, rent } = await withRent();
    await send(me, [{ op: 'archiveAccount', id: bank, archived: true }]);
    const archived = { status: 409, data: { error: 'Maybank is archived' } };
    expect(
      await send(me, [
        {
          op: 'logRecurring',
          id: rent,
          due: '2025-11-01',
          transaction: logged(rowId(), bank, '2025-11-01'),
        },
      ]),
    ).toEqual(archived);
    expect(await send(me, [{ op: 'skipRecurring', id: rent, due: '2025-11-01' }])).toEqual(
      archived,
    );
    expect(await nextDue(me, rent)).toBe('2025-11-01');
  });

  it('refuses a next due date more than a year ahead', async () => {
    const { me, rent } = await withRent();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const utc = (at: number) => new Date(at).toISOString().slice(0, 10);
    // The first of a month from 13 months ahead: on Rent's schedule, but too far
    const far = new Date(Date.now() + 400 * DAY_MS);
    const tooFar = `${utc(far.getTime()).slice(0, 7)}-01`;
    expect(await send(me, [{ op: 'updateRecurring', id: rent, nextDue: tooFar }])).toEqual({
      status: 400,
      data: { error: 'Next due has to be within a year' },
    });
    expect(await send(me, [{ op: 'updateRecurring', id: rent, nextDue: '9999-12-01' }])).toEqual({
      status: 400,
      data: { error: 'Next due has to be within a year' },
    });
    expect(await nextDue(me, rent)).toBe('2025-11-01');
  });

  it('counts a skip sent again once', async () => {
    const { me, rent } = await withRent();
    const changeId = rowId();
    const skip = { op: 'skipRecurring', id: rent, due: '2025-11-01' };
    expect(await send(me, [skip], [changeId])).toEqual({ status: 200, data: { ok: true } });
    expect(await send(me, [skip], [changeId])).toEqual({ status: 200, data: { ok: true } });
    expect(await nextDue(me, rent)).toBe('2025-12-01');
  });

  describe('set up with its next due date given', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const utc = (at: number) => new Date(at).toISOString().slice(0, 10);

    it('takes a next due date on its schedule, after today or before it, and works it out when none is given', async () => {
      const me = person('me');
      const bank = rowId();
      await send(me, [addAccount(bank)]);
      // The 1st of a month about six weeks ahead: on Rent's schedule, within a year
      const ahead = `${utc(Date.now() + 45 * DAY_MS).slice(0, 7)}-01`;
      const [soon, late, plain] = [rowId(), rowId(), rowId()];
      expect(
        await send(me, [
          repeat(soon, bank, 120_000, { nextDue: ahead }),
          // Sent from a device that was offline for a while: its day has passed, still taken
          repeat(late, bank, 120_000, { nextDue: '2025-09-01' }),
          // From an app from before nextDue was given: worked out from the day it was set up from
          repeat(plain, bank),
        ]),
      ).toEqual({ status: 200, data: { ok: true } });
      expect(await nextDue(me, soon)).toBe(ahead);
      expect(await nextDue(me, late)).toBe('2025-09-01');
      expect(await nextDue(me, plain)).toBe('2025-11-01');
      expect((await repeating(me)).find((r) => r.id === soon)).toMatchObject({
        startDate: '2025-10-01',
        schedule: 'monthly',
        day: 1,
      });
    });

    it.each([
      ['off its schedule', '2025-11-02', 'Next due has to fall on its schedule'],
      ['weekly, on another weekday', '2025-10-14', 'Next due has to fall on its schedule'],
      ['not a real day', '2025-02-30', 'Next due has to fall on its schedule'],
      ['before 2000', '1999-12-01', 'Next due has to fall on its schedule'],
      ['not a day at all', 'soon', 'Next due has to fall on its schedule'],
      // null is not "none given": it's refused, not worked out
      ['null', null, 'Next due has to fall on its schedule'],
      ['a number', 20251101, 'Next due has to fall on its schedule'],
      ['empty', '', 'Next due has to fall on its schedule'],
      ['more than a year ahead', '9999-12-01', 'Next due has to be within a year'],
    ] as [string, unknown, string][])(
      'refuses a next due date %s, saving nothing',
      async (what, day, error) => {
        const me = person('me');
        const bank = rowId();
        await send(me, [addAccount(bank)]);
        // 13 October 2025 was a Monday: weekly on Mondays, so a Tuesday is off it
        const more = what.startsWith('weekly')
          ? { schedule: 'weekly', day: 1, startDate: '2025-10-13', nextDue: day }
          : { nextDue: day };
        expect(await send(me, [repeat(rowId(), bank, 1_000, more)])).toEqual({
          status: 400,
          data: { error },
        });
        expect(await repeating(me)).toEqual([]);
      },
    );

    it('still refuses a field it does not know, next due given or not', async () => {
      const me = person('me');
      const bank = rowId();
      await send(me, [addAccount(bank)]);
      expect(
        await send(me, [repeat(rowId(), bank, 1_000, { nextDue: '2025-11-01', colour: 'red' })]),
      ).toEqual({ status: 400, data: { error: 'Unknown field colour' } });
      expect(await repeating(me)).toEqual([]);
    });

    it('refuses a next due date a year and a month ahead', async () => {
      const me = person('me');
      const bank = rowId();
      await send(me, [addAccount(bank)]);
      const tooFar = `${utc(Date.now() + 400 * DAY_MS).slice(0, 7)}-01`;
      expect(await send(me, [repeat(rowId(), bank, 1_000, { nextDue: tooFar })])).toEqual({
        status: 400,
        data: { error: 'Next due has to be within a year' },
      });
      expect(await repeating(me)).toEqual([]);
    });
  });

  describe('in the export file', () => {
    const HEADER =
      'Date,Time,Kind,Account,To account,Amount,Currency,Category,Parent category,Payee,Note,Id\r\n';
    const download = async (who: string) => {
      const res = await api.raw(who, 'GET', '/api/export');
      expect(res.status).toBe(200);
      return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer());
    };

    it('writes each running item after the opening balances, in order, and leaves stopped ones out', async () => {
      const me = person('me');
      const [bank, card] = [rowId(), rowId()];
      const [rent, gym, pay, topUp, paid] = [rowId(), rowId(), rowId(), rowId(), rowId()];
      await send(me, [
        addAccount(bank),
        addAccount(card, 'Visa', 'card', 0),
        // Set up before Rent, though due after it and with a later id: written first
        repeat(pay, bank, 500_000, {
          kind: 'income',
          categoryId: salary,
          payee: 'Employer',
          day: 25,
          startDate: '2025-10-25',
        }),
        repeat(rent, bank),
        repeat(gym, bank, 9_900, { payee: 'Gym' }),
        // Weekly on Wednesdays: 24 December 2025 was one
        repeat(topUp, bank, 30_000, {
          kind: 'transfer',
          toAccountId: card,
          categoryId: null,
          payee: null,
          schedule: 'weekly',
          day: 3,
          startDate: '2025-12-24',
        }),
        { op: 'addTransaction', transaction: logged(paid, bank, '2025-10-01') },
      ]);
      await send(me, [{ op: 'archiveRecurring', id: gym, archived: true }]);
      // Someone else's are never in it
      const other = person('other');
      const theirs = rowId();
      await send(other, [addAccount(theirs), repeat(rowId(), theirs)]);

      const added = new Date().toISOString().slice(0, 10);
      expect(await download(me)).toBe(
        '﻿' +
          HEADER +
          `${added},,Opening balance,Maybank,,3000.00,MYR,,,,,${bank}\r\n` +
          `${added},,Opening balance,Visa,,0.00,MYR,,,,,${card}\r\n` +
          `2025-11-25,,Repeating received,Maybank,,5000.00,MYR,Salary,,Employer,"Monthly, day 25",${pay}\r\n` +
          `2025-11-01,,Repeating spent,Maybank,,1200.00,MYR,Bills,,Rent,"Monthly, day 1",${rent}\r\n` +
          `2025-12-31,,Repeating transfer,Maybank,Visa,300.00,MYR,,,,"Weekly, day 3",${topUp}\r\n` +
          `2025-10-01,,Spent,Maybank,,1200.00,MYR,Bills,,Rent,,${paid}\r\n`,
      );
      // The dialog's counts are of transactions, accounts and categories, as before
      expect((await api.call(me, 'GET', '/api/export/summary')).data).toEqual({
        transactions: 1,
        firstDate: '2025-10-01',
        lastDate: '2025-10-01',
        accounts: 2,
        categories: 10,
      });
    });

    it('writes at most 200, in the order they were set up', async () => {
      const me = person('me');
      const bank = rowId();
      await send(me, [addAccount(bank)]);
      // More than a person can set up, written straight to the database
      await api.sql(
        `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 200)
         INSERT INTO recurring (email, id, kind, account_id, amount_cents, category_id, schedule,
                                day, start_date, next_due, position, created_at, updated_at)
         SELECT ?, printf('%016x', i), 'expense', ?, 100, ?, 'monthly', 1, '2025-10-01',
                '2025-11-01', i, 0, 0 FROM n`,
        me,
        bank,
        bills,
      );
      const lines = (await download(me)).split('\r\n').filter((l) => l.includes('Repeating'));
      expect(lines.map((l) => l.split(',').at(-1))).toEqual(
        Array.from({ length: 200 }, (_, i) => i.toString(16).padStart(16, '0')),
      );
    });
  });
});

describe('deleting a category', () => {
  let ids = 0;
  /** A fresh row id, as the app makes them: 16 hex characters */
  const rowId = () => (++ids).toString(16).padStart(16, 'd');
  const send = (who: string, changes: unknown[], changeIds = changes.map(() => rowId())) =>
    api.call(who, 'POST', '/api/changes', { changes, ids: changeIds });
  const named = (name: string) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id;
  const [food, fun, other, otherIncome, salary] = [
    'Food',
    'Fun',
    'Other',
    'Other income',
    'Salary',
  ].map(named);
  const MONTH = new Date().toISOString().slice(0, 7);
  const DAY = `${MONTH}-01`;
  const del = (id: string) => ({ op: 'deleteCategory', id });
  const entry = (id: string, accountId: string, categoryId: string, kind = 'expense') => ({
    op: 'addTransaction',
    transaction: {
      id,
      kind,
      accountId,
      amountCents: 500,
      categoryId,
      payee: null,
      note: null,
      date: DAY,
    },
  });

  /** A wallet with two entries in Food and one in Fun, a bill in Food and Food's budget */
  async function withFood() {
    const me = person('me');
    const wallet = rowId();
    const [a, b, c, bill] = [rowId(), rowId(), rowId(), rowId()];
    const res = await send(me, [
      {
        op: 'addAccount',
        account: { id: wallet, name: 'Wallet', kind: 'cash', openingCents: 10_000 },
      },
      entry(a, wallet, food),
      entry(b, wallet, food),
      entry(c, wallet, fun),
      {
        op: 'addRecurring',
        recurring: {
          id: bill,
          kind: 'expense',
          accountId: wallet,
          toAccountId: null,
          amountCents: 900,
          categoryId: food,
          payee: 'Mamak',
          schedule: 'monthly',
          day: 28,
          startDate: DAY,
        },
      },
      {
        op: 'setBudget',
        categoryId: food,
        fromMonth: MONTH,
        amountCents: 30_000,
        carryOver: false,
      },
    ]);
    expect(res).toEqual({ status: 200, data: { ok: true } });
    return { me, wallet, entries: [a, b, c], bill };
  }
  const ledger = async (who: string) =>
    (await api.call(who, 'GET', '/api/accounts')).data as {
      accounts: { id: string; balanceCents: number }[];
      categories: { id: string }[];
      recurring?: { id: string; categoryId: string }[];
    };
  const categoriesOf = async (who: string, wallet: string) => {
    const res = await api.call(who, 'GET', `/api/transactions?account=${wallet}`);
    return (res.data.transactions as { id: string; categoryId: string }[])
      .map((t) => t.categoryId)
      .sort();
  };

  it('moves its entries and scheduled items to Other, drops its budget, balances as they were', async () => {
    const { me, wallet } = await withFood();
    const before = await ledger(me);
    expect(await send(me, [del(food)])).toEqual({ status: 200, data: { ok: true } });
    const after = await ledger(me);
    expect(after.categories.some((c) => c.id === food)).toBe(false);
    expect(after.accounts).toEqual(before.accounts);
    expect(after.recurring?.map((r) => r.categoryId)).toEqual([other]);
    expect(await categoriesOf(me, wallet)).toEqual([fun, other, other].sort());
    const summary = await api.call(me, 'GET', `/api/summary?month=${MONTH}`);
    expect(summary.data.budgets ?? []).toEqual([]);
    expect(summary.data.spentByCategory).toEqual(
      expect.arrayContaining([expect.objectContaining({ categoryId: other, entries: 2 })]),
    );
  });

  it("moves income to Other income, and sent again after a lost answer it's counted once", async () => {
    const me = person('me');
    const wallet = rowId();
    const pay = rowId();
    await send(me, [
      {
        op: 'addAccount',
        account: { id: wallet, name: 'Wallet', kind: 'cash', openingCents: 0 },
      },
      entry(pay, wallet, salary, 'income'),
    ]);
    const cid = rowId();
    expect((await send(me, [del(salary)], [cid])).status).toBe(200);
    expect(await send(me, [del(salary)], [cid])).toEqual({ status: 200, data: { ok: true } });
    expect(await categoriesOf(me, wallet)).toEqual([otherIncome]);
  });

  it('saves all or nothing: a refusal later in the batch keeps the category and its entries', async () => {
    const { me, wallet } = await withFood();
    const res = await send(me, [del(food), del(other)]);
    expect(res).toEqual({
      status: 409,
      data: { error: "Other is where a deleted category's entries go, so it stays" },
    });
    expect((await ledger(me)).categories.some((c) => c.id === food)).toBe(true);
    expect(await categoriesOf(me, wallet)).toEqual([food, food, fun].sort());
  });

  it.each<[string, (ids: { theirs: string; coffee: string }) => unknown[], number, string]>([
    [
      'Other',
      () => [del(other)],
      409,
      "Other is where a deleted category's entries go, so it stays",
    ],
    [
      'Other income',
      () => [del(otherIncome)],
      409,
      "Other income is where a deleted category's entries go, so it stays",
    ],
    [
      'one with subcategories',
      () => [del(food)],
      409,
      'Food has subcategories. Delete or move them first.',
    ],
    ["someone else's category", ({ theirs }) => [del(theirs)], 404, 'Category not found'],
    ['one already deleted', ({ coffee }) => [del(coffee), del(coffee)], 404, 'Category not found'],
    [
      'a change after it that names it',
      ({ coffee }) => [del(coffee), { op: 'updateCategory', id: coffee, name: 'Kopi' }],
      404,
      'Category not found',
    ],
    ['a field it does not know', () => [{ ...del(fun), extra: 1 }], 400, 'Unknown field extra'],
  ])('refuses %s, saving nothing', async (_what, changes, status, error) => {
    const me = person('me');
    const theirs = rowId();
    const coffee = rowId();
    await send(person('other'), [
      {
        op: 'addCategory',
        category: { id: theirs, name: 'Theirs', kind: 'expense', parentId: null },
      },
    ]);
    await send(me, [
      {
        op: 'addCategory',
        category: { id: coffee, name: 'Coffee', kind: 'expense', parentId: food },
      },
    ]);
    const before = await ledger(me);
    expect(await send(me, changes({ theirs, coffee }))).toEqual({ status, data: { error } });
    expect(await ledger(me)).toEqual(before);
  });

  it("refuses a kind's last listed category, and a later batch naming a deleted one", async () => {
    const me = person('me');
    await send(me, [{ op: 'archiveCategory', id: otherIncome, archived: true }]);
    expect(await send(me, [del(salary)])).toEqual({
      status: 409,
      data: { error: 'Salary is your last income category' },
    });
    expect((await send(me, [del(fun)])).status).toBe(200);
    expect(await send(me, [{ op: 'archiveCategory', id: fun, archived: true }])).toEqual({
      status: 404,
      data: { error: 'Category not found' },
    });
  });

  it('deletes a default with the first change, which saves the rest, and it stays gone', async () => {
    const me = person('me');
    expect((await send(me, [del(fun)])).status).toBe(200);
    const saved = (await ledger(me)).categories.map((c) => c.id);
    expect(saved).toHaveLength(DEFAULT_CATEGORIES.length - 1);
    expect(saved).not.toContain(fun);
    await send(me, [
      {
        op: 'addCategory',
        category: { id: rowId(), name: 'Gifts', kind: 'expense', parentId: null },
      },
    ]);
    expect((await ledger(me)).categories.map((c) => c.id)).not.toContain(fun);
  });
});
