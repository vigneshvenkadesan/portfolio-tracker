import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildSessionCookieOptions,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  parseCookieHeader,
  verifyPassword,
} from './crypto.ts';
import { repository } from '../db/repository.ts';

describe('auth crypto primitives', () => {
  it('hashes passwords with unique salts and verifies accurately', () => {
    const hash1 = hashPassword('StrongPass#2027');
    const hash2 = hashPassword('StrongPass#2027');

    assert.ok(hash1.startsWith('scrypt$'));
    assert.notEqual(hash1, hash2, 'each hash must use a random salt');
    assert.equal(verifyPassword('StrongPass#2027', hash1), true);
    assert.equal(verifyPassword('WrongPass#2027', hash1), false);
    assert.equal(verifyPassword('StrongPass#2027', null), false);
    assert.equal(verifyPassword('StrongPass#2027', 'invalid-format'), false);
  });

  it('generates opaque tokens and deterministic SHA-256 digests', () => {
    const t1 = generateOpaqueToken();
    const t2 = generateOpaqueToken();
    assert.notEqual(t1, t2);
    assert.ok(t1.length >= 32);

    const h1 = hashToken(t1);
    const h2 = hashToken(t1);
    assert.equal(h1, h2);
    assert.equal(h1.length, 64);
    assert.notEqual(h1, t1);
  });

  it('parses cookies safely and sets HttpOnly SameSite=Lax cookie options', () => {
    const header = 'foo=bar; glidepath_session=abc%2B123; other=baz';
    assert.equal(parseCookieHeader(header, 'glidepath_session'), 'abc+123');
    assert.equal(parseCookieHeader(header, 'missing'), null);
    assert.equal(parseCookieHeader(null, 'glidepath_session'), null);

    const opts = buildSessionCookieOptions(3600);
    assert.equal(opts.httpOnly, true);
    assert.equal(opts.sameSite, 'lax');
    assert.equal(opts.path, '/');
    assert.equal(opts.maxAge, 3600);
  });
});

describe('multi-user repository isolation (local fallback)', () => {
  const userA = `test-owner-a-${Date.now()}`;
  const userB = `test-owner-b-${Date.now()}`;

  it('isolates goals and investments strictly by ownerId', async () => {
    const goalA = await repository.createGoal({
      ownerId: userA,
      name: 'User A Retirement',
      type: 'RETIREMENT',
      startYear: 2027,
      targetYear: 2045,
      baseTargetNeed: 5000000,
      initialMonthlySip: 10000,
    });
    const goalB = await repository.createGoal({
      ownerId: userB,
      name: 'User B Education',
      type: 'EDUCATION',
      startYear: 2027,
      targetYear: 2038,
      baseTargetNeed: 2000000,
      initialMonthlySip: 8000,
    });

    const invA = await repository.createInvestment({
      ownerId: userA,
      date: '2027-01-05',
      goalId: goalA._id,
      fundHouse: 'Parag Parikh',
      fundType: 'EQUITY',
      category: 'Flexi Cap',
      schemeName: 'PPFAS Flexi Cap',
      folioNumber: 'ISO-A-1',
      isin: '',
      transactionType: 'SIP',
      amount: 10000,
      units: 100,
      nav: 100,
      accountHolder: 'User A',
      notes: '',
      source: 'MANUAL',
    });

    try {
      const goalsA = await repository.listGoals(userA);
      const goalsB = await repository.listGoals(userB);
      assert.equal(goalsA.some((g) => g._id === goalA._id), true);
      assert.equal(goalsA.some((g) => g._id === goalB._id), false);
      assert.equal(goalsB.some((g) => g._id === goalB._id), true);
      assert.equal(goalsB.some((g) => g._id === goalA._id), false);

      // Cross-user read/update/delete must fail
      assert.equal(await repository.getGoal(goalB._id, userA), null);
      assert.equal(await repository.updateGoal(goalB._id, { name: 'Hacked' }, userA), null);
      assert.equal(await repository.deleteGoal(goalB._id, userA), false);

      // Investment isolation
      const invsB = await repository.listInvestments(undefined, userB);
      assert.equal(invsB.some((i) => i._id === invA._id), false);
      assert.equal(await repository.deleteInvestment(invA._id, userB), false);
      assert.equal(await repository.updateInvestment(invA._id, { amount: 999999 }, userB), null);

      // Dashboard isolation
      const dashB = await repository.getDashboardSummary(userB);
      assert.equal(dashB.goalSummaries.some((g) => g.goalId === goalA._id), false);
    } finally {
      await repository.resetToSeedData(userA);
      const afterResetB = await repository.listGoals(userB);
      assert.equal(afterResetB.some((g) => g._id === goalB._id), true, 'resetting A must not delete B');
      await repository.resetToSeedData(userB);
    }
  });
});
