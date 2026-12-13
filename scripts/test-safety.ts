/**
 * Safety regression suite: the server must enforce every rule the UI shows.
 * Run against a disposable database:
 *   npm run test:safety   (sets NODE_ENV=test)
 */
import crypto from 'crypto';
import app from '../server/app';
import { db, client } from '../server/db';
import {
  users,
  bubbles,
  bubbleHobbies,
  burstLogs,
  messages,
  userHobbies,
  userUnlockedTypes,
  moderationWarnings
} from '../server/db/schema';
import { createSession } from '../server/services/sessionService';
import { and, eq, inArray } from 'drizzle-orm';

function expect(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
  console.log(`✓ ${message}`);
}

const createdUserIds: string[] = [];

async function makeUser(name: string, profileComplete = true) {
  const id = `user_test_${crypto.randomBytes(6).toString('hex')}`;
  const today = new Date().toISOString().split('T')[0];
  await db.insert(users).values({
    id,
    email: `${id}@bubl.test`,
    nickname: `${name}_${id.slice(-6)}`,
    latitude: 55.95,
    longitude: -3.19,
    dailyBurstsResetDate: today,
    lastDewRefillDate: today,
    profileCompletedAt: profileComplete ? new Date() : null
  });
  await db.insert(userUnlockedTypes).values([
    { id: `ut_${id}_thought`, userId: id, bubbleType: 'thought' },
    { id: `ut_${id}_echo`, userId: id, bubbleType: 'echo' }
  ]);
  createdUserIds.push(id);
  const token = await createSession(id);
  return { id, token };
}

type U = Awaited<ReturnType<typeof makeUser>>;

function call(user: U | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return app.request(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(user ? { Authorization: `Bearer ${user.token}` } : {}),
      ...headers
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

async function makeBubble(author: U, extra: Partial<typeof bubbles.$inferInsert> = {}, hobbies: string[] = []) {
  const id = `bubble_test_${crypto.randomBytes(5).toString('hex')}`;
  await db.insert(bubbles).values({
    id,
    authorId: author.id,
    title: 'Quiet morning tea',
    content: 'x'.repeat(50),
    bubbleType: 'thought',
    bubbleColor: '#EDF3F7',
    moderationStatus: 'clean',
    ...extra
  });
  if (hobbies.length) {
    await db.insert(bubbleHobbies).values(hobbies.map((h) => ({ id: `bh_${id}_${h.replace(/\s+/g, '_')}`, bubbleId: id, hobby: h })));
  }
  return id;
}

const cleanBubble = {
  title: 'Rain on the old library roof',
  content: 'I spent the afternoon listening to rain on the library skylight while reading old letters.',
  bubbleType: 'thought',
  bubbleColor: '#EDF3F7',
  hobbies: ['Literature']
};

async function run() {
  console.log('🫧 Bubl safety regression suite\n');
  const alice = await makeUser('alice');
  const bob = await makeUser('bob');
  const carol = await makeUser('carol');

  // --- Bubbles ---------------------------------------------------------------
  const aliceBubble = await makeBubble(alice);
  expect((await call(bob, 'DELETE', `/api/bubbles/${aliceBubble}`)).status === 404, "deleting someone else's bubble returns 404");
  expect((await call(null, 'DELETE', `/api/bubbles/${aliceBubble}`)).status === 401, 'deleting a bubble requires login');
  expect((await db.select().from(bubbles).where(eq(bubbles.id, aliceBubble))).length === 1, 'the bubble still exists');

  expect((await call(alice, 'POST', '/api/bubbles/burst', { bubbleId: aliceBubble })).status === 404, 'you cannot burst your own bubble');
  const burst1 = await (await call(bob, 'POST', '/api/bubbles/burst', { bubbleId: aliceBubble })).json();
  const burst2 = await (await call(bob, 'POST', '/api/bubbles/burst', { bubbleId: aliceBubble })).json();
  expect(burst1.data?.dailyBurstsRemaining === 2 && burst2.data?.alreadyBurst && burst2.data?.dailyBurstsRemaining === 2, 're-reading a bubble today costs no burst quota');

  const lockedType = await call(alice, 'POST', '/api/bubbles', { ...cleanBubble, bubbleType: 'ember' });
  expect(lockedType.status === 403, 'publishing a locked bubble type is refused');

  // --- Dev routes --------------------------------------------------------------
  process.env.NODE_ENV = 'production';
  expect((await call(alice, 'POST', '/api/dev/accelerate-winds')).status === 404, 'dev routes return 404 in production');
  process.env.NODE_ENV = 'test';
  expect((await call(null, 'POST', '/api/dev/accelerate-winds')).status === 401, 'dev routes require login');

  // --- Connections & messages ---------------------------------------------------
  const stranger = await call(carol, 'POST', `/api/orbits/${alice.id}/messages`, { body: 'Hello there' });
  expect(stranger.status === 403, 'messaging a user whose bubble you never burst is refused');

  expect((await call(bob, 'POST', `/api/orbits/${alice.id}/messages`, { body: 'Your rain bubble moved me.' })).status === 403, 'a first letter must say which burst bubble it answers');
  const first = await (await call(bob, 'POST', `/api/orbits/${alice.id}/messages`, { body: 'Your rain bubble moved me.', replyToBubbleId: aliceBubble })).json();
  expect(first.success && first.reward?.rewarded === false, 'first letter after a burst is sent, without a reply reward');

  // Replying to a burst bubble forms the pen pal on both sides
  const aliceOrbits = (await (await call(alice, 'GET', '/api/orbits')).json()).data;
  const bobInAlice = aliceOrbits.find((f: any) => f.id === bob.id);
  expect(bobInAlice && bobInAlice.status === 'active' && bobInAlice.inTransitCount === 1, 'a reply to a burst bubble forms a pen pal with one letter in flight');
  expect(bobInAlice.lastMessageSnippet === '', 'the pen-pal preview does not reveal a letter still in flight');

  // A letter in flight stays sealed for the recipient, but the sender can reread it
  const aliceSealed = (await (await call(alice, 'GET', `/api/orbits/${bob.id}/messages`)).json()).data.find((m: any) => m.id === first.data.id);
  expect(aliceSealed && aliceSealed.body === '' && !aliceSealed.isDelivered, 'the recipient cannot read a letter before it arrives');
  const bobCopy = (await (await call(bob, 'GET', `/api/orbits/${alice.id}/messages`)).json()).data.find((m: any) => m.id === first.data.id);
  expect(bobCopy && bobCopy.body === 'Your rain bubble moved me.', 'the sender can reread their own letter in flight');

  // Unrelated letters must be untouched by another user's accelerate-winds
  const carolBubble = await makeBubble(carol);
  await call(alice, 'POST', '/api/bubbles/burst', { bubbleId: carolBubble });
  const toCarol = await (await call(alice, 'POST', `/api/orbits/${carol.id}/messages`, { body: 'Lovely bubble.', replyToBubbleId: carolBubble })).json();
  await call(bob, 'POST', '/api/dev/accelerate-winds');
  const [carolMsg] = await db.select().from(messages).where(eq(messages.id, toCarol.data.id));
  expect(carolMsg.arrivalAt > Date.now(), "accelerate-winds leaves other users' letters alone");
  // Deliver bob's letter to alice
  await call(alice, 'POST', '/api/dev/accelerate-winds');
  const aliceOpened = (await (await call(alice, 'GET', `/api/orbits/${bob.id}/messages`)).json()).data.find((m: any) => m.id === first.data.id);
  expect(aliceOpened.isDelivered && aliceOpened.body === 'Your rain bubble moved me.', 'once it arrives, the letter opens for the recipient');

  const aliceBefore = (await (await call(alice, 'GET', '/api/me')).json()).data;
  const reply = await (await call(alice, 'POST', `/api/orbits/${bob.id}/messages`, { body: 'Thank you, I loved yours too.', breathEffort: 'deep' })).json();
  expect(
    reply.reward?.rewarded && reply.reward.mixtureVialMl === Math.min(100, aliceBefore.mixtureVialMl - 15 + 10),
    'a deep-breath reply to a delivered letter spends 15ml and earns +10ml'
  );
  const again = await (await call(alice, 'POST', `/api/orbits/${bob.id}/messages`, { body: 'And one more thought.' })).json();
  expect(again.success && again.reward?.rewarded === false, 'a second letter in a row earns nothing');

  // --- Handshake -----------------------------------------------------------------
  expect((await call(alice, 'POST', `/api/orbits/${bob.id}/handshake`, { action: 'approve' })).status === 409, 'approving a handshake nobody requested returns 409');
  await call(alice, 'POST', `/api/orbits/${bob.id}/handshake`, { action: 'request' });
  const media = { body: 'A photo', mediaAttachments: [{ id: 'm1', type: 'photo', url: 'data:image/png;base64,AAAA' }] };
  expect((await call(alice, 'POST', `/api/orbits/${bob.id}/messages`, media)).status === 403, 'media is refused before both sides approve');
  const bobView = (await (await call(bob, 'GET', '/api/orbits')).json()).data.find((f: any) => f.id === alice.id);
  expect(bobView.mediaHandshake.requestedByThem && !bobView.mediaHandshake.approvedByMe, 'the other side sees the request but has not approved');
  await call(bob, 'POST', `/api/orbits/${alice.id}/handshake`, { action: 'approve' });
  expect((await call(alice, 'POST', `/api/orbits/${bob.id}/messages`, media)).status === 200, 'media is allowed after both approve');

  // --- Silent removal ----------------------------------------------------------------
  await call(alice, 'POST', `/api/orbits/${bob.id}/release`);
  const aliceSees = (await (await call(alice, 'GET', '/api/orbits')).json()).data.find((f: any) => f.id === bob.id);
  const bobSees = (await (await call(bob, 'GET', '/api/orbits')).json()).data.find((f: any) => f.id === alice.id);
  expect(aliceSees.status === 'removed' && bobSees.status === 'active', 'removal is one-sided: the removed pen pal still sees "active"');
  const hidden = await (await call(bob, 'POST', `/api/orbits/${alice.id}/messages`, { body: 'Are you still there?' })).json();
  expect(hidden.success, "the removed pen pal's letter is accepted (nothing is revealed to them)");
  await call(alice, 'POST', '/api/dev/accelerate-winds');
  const aliceThread = (await (await call(alice, 'GET', `/api/orbits/${bob.id}/messages`)).json()).data;
  expect(!aliceThread.some((m: any) => m.id === hidden.data.id), 'their new letter is hidden from the remover');
  expect((await call(alice, 'POST', `/api/orbits/${bob.id}/messages`, { body: 'hi' })).status === 403, 'the remover must restore before writing again');
  expect((await call(null, 'GET', `/api/orbits/${bob.id}/messages`)).status === 401, 'reading a thread requires login');

  // --- Rewards: breath pause --------------------------------------------------------
  const breath1 = await call(carol, 'POST', '/api/users/breathe');
  const breath2 = await call(carol, 'POST', '/api/users/breathe');
  const breath2Json = await breath2.json();
  expect(breath1.status === 200 && breath2.status === 429 && breath2Json.nextBreathPauseAt > Date.now(), 'a second breath pause within 6h returns 429 with nextBreathPauseAt');
  expect((await call(carol, 'POST', '/api/me/breath-xp', { xp: 100000 })).status === 404, 'the free-XP endpoint is gone');
  const dave = await makeUser('dave');
  const racing = await Promise.all([call(dave, 'POST', '/api/users/breathe'), call(dave, 'POST', '/api/users/breathe')]);
  expect(racing.filter((r) => r.status === 200).length === 1, 'two breath pauses sent at the same moment reward only once');

  // --- Profile input -------------------------------------------------------------------
  expect((await call(carol, 'PATCH', '/api/me', { unlockedBubbleTypes: ['ember'] })).status === 400, 'unlocking a non-starter type via profile is refused');
  expect((await call(carol, 'PATCH', '/api/me', { hobbies: ['Not A Real Hobby'] })).status === 400, 'unknown hobbies are refused');
  expect((await call(carol, 'PATCH', '/api/me/avatar', { evil: true })).status === 400, 'malformed avatars are refused');

  // --- Moderation strikes -----------------------------------------------------------------
  const flagged = { ...cleanBubble, content: 'I am looking for love and someone to flirt with on quiet rainy evenings.' };
  for (let i = 1; i <= 3; i++) {
    await db.update(users).set({ lastBubblePublishedAt: null, mixtureVialMl: 100 }).where(eq(users.id, carol.id));
    const res = await (await call(carol, 'POST', '/api/bubbles', flagged)).json();
    if (!res.success || res.moderation?.approved !== false || res.moderation.warning?.warningNumber !== i) {
      throw new Error(`strike ${i} not recorded: ${JSON.stringify(res)}`);
    }
  }
  const warnings = await db.select().from(moderationWarnings).where(eq(moderationWarnings.userId, carol.id));
  const carolMe = (await (await call(carol, 'GET', '/api/me')).json()).data;
  expect(warnings.length === 3 && carolMe.suspendedUntil > Date.now() && carolMe.moderationWarningsHistory.length === 3, 'three flagged bubbles record three warnings and suspend the account');
  expect((await call(carol, 'POST', `/api/orbits/${alice.id}/messages`, { body: 'hello' })).status === 403, 'a suspended user cannot send letters');
  const flaggedInAtmosphere = (await (await call(bob, 'GET', '/api/bubbles/atmosphere')).json()).data.some((b: any) => b.authorId === carol.id && b.title === flagged.title);
  expect(!flaggedInAtmosphere, 'taken-down bubbles never drift in the atmosphere');

  // --- Profile setup ---------------------------------------------------------------------
  const newbie = await makeUser('newbie', false);
  const newbieMe = (await (await call(newbie, 'GET', '/api/me')).json()).data;
  expect(newbieMe.profileCompleted === false, 'a new account starts without a completed profile');
  expect((await call(newbie, 'POST', '/api/bubbles/burst', { bubbleId: aliceBubble })).status === 403, 'bursting is blocked until setup is finished');
  const setupBody = {
    nickname: `Newbie ${newbie.id.slice(-5)}`,
    dob: '2000-02-29',
    pronouns: 'she/her',
    location: 'Pune, Maharashtra, India',
    latitude: 18.52,
    longitude: 73.86,
    bio: 'Tea, slow mornings and old maps.',
    languages: ['English', 'Marathi'],
    exchangeInterest: 'Cartography',
    hobbies: ['Literature', 'Tea Ceremonies', 'Stargazing'],
    avatar: { skinColor: '#F5D0C5', hairStyle: 'bob', hairColor: '#3A2E2B', eyeStyle: 'calm', mouthStyle: 'calm', glassesStyle: 'none', clothingStyle: 'sweater', clothingColor: '#7A8B7B', bgTint: '#E8EFE9' },
    unlockedBubbleTypes: ['echo']
  };
  expect((await call(newbie, 'POST', '/api/me/setup', { ...setupBody, bio: 'Looking for love and someone to flirt with.' })).status === 400, 'profile text with dating talk is refused');
  const takenName = (await db.select({ nickname: users.nickname }).from(users).where(eq(users.id, alice.id)))[0].nickname;
  expect((await call(newbie, 'POST', '/api/me/setup', { ...setupBody, nickname: takenName.toUpperCase() })).status === 409, 'a name already taken (any case) is refused');
  expect((await call(newbie, 'POST', '/api/me/setup', { ...setupBody, hobbies: ['Literature'] })).status === 400, 'setup needs at least 3 hobbies');
  const setupRes = await (await call(newbie, 'POST', '/api/me/setup', setupBody)).json();
  expect(
    setupRes.success && setupRes.data.profileCompleted && setupRes.data.unlockedBubbleTypes.includes('echo') && !setupRes.data.unlockedBubbleTypes.includes('thought') && setupRes.data.age >= 26,
    'setup saves the chosen profile, starter type and age from DOB'
  );
  expect((await call(newbie, 'PATCH', '/api/me', { location: 'Somewhere', latitude: 1 })).status === 400, 'a city edit needs both coordinates');
  const moved = await (await call(newbie, 'PATCH', '/api/me', { location: 'Lisbon, Portugal', latitude: 38.72, longitude: -9.14, nickname: `Moved ${newbie.id.slice(-5)}` })).json();
  expect(moved.success && moved.data.location === 'Lisbon, Portugal' && Math.abs(moved.data.latitude - 38.72) < 0.01, 'editing the city also updates its coordinates');

  // --- Bubble types: levels, unlocks and their rules -----------------------------------------
  await db.update(users).set({ breathExp: 160 }).where(eq(users.id, dave.id));
  const daveMe = (await (await call(dave, 'GET', '/api/me')).json()).data;
  expect(daveMe.breathLevel === 2, 'Breath Level follows the rescaled thresholds (160 XP is Level 2)');
  expect(
    ['resonance', 'haiku', 'spirit'].every((t) => daveMe.unlockedBubbleTypes.includes(t)) && !daveMe.unlockedBubbleTypes.includes('ember'),
    'reaching Level 2 unlocks resonance and haiku, but not ember'
  );
  expect(['resonance', 'haiku'].every((t) => daveMe.newBubbleTypes.includes(t)), 'newly earned types are waiting to be announced');
  await call(dave, 'POST', '/api/me/bubble-types/seen', { types: daveMe.newBubbleTypes });
  expect((await (await call(dave, 'GET', '/api/me')).json()).data.newBubbleTypes.length === 0, 'announced types are not announced again');

  const resonant = await makeBubble(alice, { bubbleType: 'resonance' }, ['Ceramics']);
  const outOfTune = await call(dave, 'POST', '/api/bubbles/burst', { bubbleId: resonant });
  expect(outOfTune.status === 403 && (await outOfTune.json()).reason === 'out_of_tune', 'a resonance bubble stays shut without a shared hobby');
  await db.insert(userHobbies).values({ id: `uh_${dave.id}_ceramics`, userId: dave.id, hobby: 'Ceramics' });
  const inTune = await (await call(dave, 'POST', '/api/bubbles/burst', { bubbleId: resonant })).json();
  expect(inTune.success && inTune.data.sharedHobbies?.join() === 'Ceramics', 'with a shared hobby it opens and names what you share');

  const echoBubble = await makeBubble(alice, { bubbleType: 'echo', promptQuestion: 'What sound calms you most?' });
  await call(dave, 'POST', '/api/bubbles/burst', { bubbleId: echoBubble });
  expect(
    (await call(dave, 'POST', `/api/orbits/${alice.id}/messages`, { body: 'Rain.', replyToBubbleId: echoBubble, breathEffort: 'gentle' })).status === 400,
    'an echo reply needs a real answer'
  );
  const echoReply = await (
    await call(dave, 'POST', `/api/orbits/${alice.id}/messages`, {
      body: 'Rain on a tin roof, the slow kind that lasts all night.',
      replyToBubbleId: echoBubble,
      breathEffort: 'gentle'
    })
  ).json();
  expect(echoReply.success && echoReply.data.echoQuestion === 'What sound calms you most?', 'an answered echo carries its question with it');
  expect(echoReply.reward.breathCostMl === 0, 'a gentle breath is free');

  await db.update(users).set({ mixtureVialMl: 10 }).where(eq(users.id, dave.id));
  expect(
    (await call(dave, 'POST', `/api/orbits/${alice.id}/messages`, { body: 'Quick one.', breathEffort: 'deep' })).status === 400,
    'a deep breath is refused when the vial is too low'
  );
  expect(
    (await call(dave, 'POST', `/api/orbits/${alice.id}/messages`, { body: 'An ember?', bubbleType: 'ember', breathEffort: 'gentle' })).status === 403,
    'a locked bubl type cannot be sent'
  );
  const spirit1 = await call(dave, 'POST', `/api/orbits/${alice.id}/messages`, { body: 'Evening light for you.', bubbleType: 'spirit', breathEffort: 'gentle' });
  const spirit2 = await call(dave, 'POST', `/api/orbits/${alice.id}/messages`, { body: 'And another.', bubbleType: 'spirit', breathEffort: 'gentle' });
  expect(spirit1.status === 200 && spirit2.status === 429, 'spirit bubls are limited to one a week');
  await db.update(users).set({ lastBubblePublishedAt: null, mixtureVialMl: 100 }).where(eq(users.id, dave.id));
  expect((await call(dave, 'POST', '/api/bubbles', { ...cleanBubble, bubbleType: 'spirit' })).status === 400, 'a spirit bubl cannot be released into the sky');

  // Lantern: bubls with one pen pal on 7 different days
  const [daveConn] = await db.select({ connectionId: messages.connectionId }).from(messages).where(eq(messages.senderId, dave.id)).limit(1);
  const day = 24 * 60 * 60 * 1000;
  await db.insert(messages).values(
    Array.from({ length: 6 }, (_, i) => ({
      id: `msg_test_lantern_${dave.id}_${i}`,
      connectionId: daveConn.connectionId,
      senderId: i % 2 ? alice.id : dave.id,
      recipientId: i % 2 ? dave.id : alice.id,
      body: 'a day of bubls',
      sentAt: Date.now() - (i + 1) * day,
      deliveryDurationMs: 600_000,
      arrivalAt: Date.now() - (i + 1) * day + 600_000
    }))
  );
  const daveLantern = (await (await call(dave, 'GET', '/api/me')).json()).data;
  expect(daveLantern.unlockedBubbleTypes.includes('lantern'), 'bubls with one pen pal on 7 different days unlock the lantern');
  const [lanternRow] = await db
    .select()
    .from(userUnlockedTypes)
    .where(and(eq(userUnlockedTypes.userId, dave.id), eq(userUnlockedTypes.bubbleType, 'lantern')));
  expect(lanternRow && lanternRow.announced === false, 'the lantern waits to be announced');

  // --- CORS --------------------------------------------------------------------------------
  const evil = await app.request('/api/me', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'GET' } });
  expect(!evil.headers.get('access-control-allow-origin'), 'CORS preflight from an unknown origin gets no allow-origin header');
  const local = await app.request('/api/me', { method: 'OPTIONS', headers: { Origin: 'http://localhost:3000', 'Access-Control-Request-Method': 'GET' } });
  expect(local.headers.get('access-control-allow-origin') === 'http://localhost:3000', 'CORS allows the local web app outside production');

  console.log('\n🎉 All safety checks passed.');
}

run()
  .then(() => 0)
  .catch((err) => {
    console.error('❌ Test failed:', err);
    return 1;
  })
  .then(async (code) => {
    if (createdUserIds.length) {
      await db.delete(burstLogs).where(inArray(burstLogs.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await client.end();
    process.exit(code);
  });
