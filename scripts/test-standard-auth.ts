/**
 * Auth regression suite. Run against a disposable database:
 *   npm run test:auth   (sets NODE_ENV=test so no real email is sent and codes are returned)
 */
import app from '../server/index';
import { db, client } from '../server/db';
import { authOtps, users } from '../server/db/schema';
import { eq } from 'drizzle-orm';

const json = (body: unknown) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body)
});

function expect(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
  console.log(`✓ ${message}`);
}

async function testStandardAuth() {
  console.log('🫧 Bubl auth regression suite\n');

  const stamp = Date.now();
  const testUsername = `traveler_${stamp.toString().slice(-6)}`;
  const testEmail = `traveler_${stamp}@bubl.test`;
  const testPassword = 'StrongPassword!2026';
  const createdUserIds: string[] = [];

  try {
    // 1. Signup code request + cooldown
    const otpRes = await app.request('/api/auth/otp/request', json({ email: testEmail, purpose: 'signup' }));
    const otpJson = await otpRes.json();
    expect(otpJson.success && otpJson.testCode, 'signup code issued');
    const signupCode: string = otpJson.testCode;

    const againRes = await app.request('/api/auth/otp/request', json({ email: testEmail, purpose: 'signup' }));
    expect(againRes.status === 429, 'second code request within 60s is throttled (429)');

    // 2. Wrong guesses lock the code after 5 attempts
    const wrong = signupCode === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const r = await app.request(
        '/api/auth/register-simple',
        json({ nickname: testUsername, email: testEmail, password: testPassword, code: wrong })
      );
      if (r.status !== 400) throw new Error(`wrong code attempt ${i + 1} returned ${r.status}`);
    }
    const lockedRes = await app.request(
      '/api/auth/register-simple',
      json({ nickname: testUsername, email: testEmail, password: testPassword, code: signupCode })
    );
    expect(lockedRes.status === 400, 'correct code rejected after 5 wrong attempts (locked)');

    // 3. Fresh code (bypass cooldown by ageing the previous one) and successful signup
    await db.delete(authOtps).where(eq(authOtps.email, testEmail));
    const freshJson = await (await app.request('/api/auth/otp/request', json({ email: testEmail, purpose: 'signup' }))).json();
    const regRes = await app.request(
      '/api/auth/register-simple',
      json({ nickname: testUsername, email: testEmail, password: testPassword, code: freshJson.testCode })
    );
    const regJson = await regRes.json();
    expect(regJson.success && regJson.data?.token, 'signup with valid code succeeds');
    createdUserIds.push(regJson.data.user.id);
    const token: string = regJson.data.token;

    // 4. Code reuse is rejected
    const reuseRes = await app.request(
      '/api/auth/register-simple',
      json({ nickname: `${testUsername}_b`, email: `b_${testEmail}`, password: testPassword, code: freshJson.testCode })
    );
    expect(reuseRes.status === 400, 'used/foreign code is rejected');

    // 5. Password login by username and by email
    const byName = await (await app.request('/api/auth/login', json({ identifier: testUsername, password: testPassword }))).json();
    expect(byName.success, 'password login by username');
    const byEmail = await (await app.request('/api/auth/login', json({ identifier: testEmail, password: testPassword }))).json();
    expect(byEmail.success, 'password login by email');
    const bad = await app.request('/api/auth/login', json({ identifier: testUsername, password: 'nope' }));
    expect(bad.status === 401, 'wrong password returns 401');

    // 6. Sessions live in the database (survive restarts) and are revocable
    const meRes = await app.request('/api/me', { headers: { Authorization: `Bearer ${token}` } });
    expect(meRes.status === 200, '/api/me accepts a database-backed session token');
    await app.request('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    const afterLogout = await app.request('/api/me', { headers: { Authorization: `Bearer ${token}` } });
    expect(afterLogout.status === 401, 'token is rejected after logout');

    // 7. Google sign-in rejects unverified credentials (the old email-only payload is refused too)
    const legacy = await app.request('/api/auth/google', json({ email: testEmail, name: 'Impostor' }));
    expect(legacy.status === 400, 'legacy {email} Google payload is refused');
    const forged = await app.request('/api/auth/google', json({ credential: 'eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.' }));
    expect([401, 503].includes(forged.status), `forged Google credential is refused (${forged.status})`);

    console.log('\n🎉 All auth checks passed.');
  } finally {
    for (const id of createdUserIds) {
      await db.delete(users).where(eq(users.id, id));
    }
    await db.delete(authOtps).where(eq(authOtps.email, testEmail));
  }
}

testStandardAuth()
  .then(async () => {
    await client.end();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('❌ Test failed:', err);
    await client.end();
    process.exit(1);
  });
