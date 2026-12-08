const test = require('node:test');
const assert = require('node:assert/strict');
const { RateLimiter } = require('../server/lib/rateLimiter');

function fakeClock() {
  let time = 0;
  return {
    now: () => time,
    sleep: async (milliseconds) => { time += milliseconds; },
  };
}

test('serializes queued work and spaces request starts', async () => {
  const clock = fakeClock();
  const limiter = new RateLimiter({ intervalMs: 400, ...clock });
  const starts = [];
  let active = 0;
  let maxActive = 0;

  const results = await Promise.all([1, 2, 3].map((value) => limiter.run(async () => {
    starts.push(clock.now());
    active += 1;
    maxActive = Math.max(maxActive, active);
    await clock.sleep(50);
    active -= 1;
    return value * 10;
  })));

  assert.deepEqual(results, [10, 20, 30]);
  assert.deepEqual(starts, [0, 450, 900]);
  assert.equal(maxActive, 1);
  assert.deepEqual(limiter.getStats(), {
    intervalMs: 400,
    maxRequestsPerSecond: 2.5,
    pending: 0,
    active: 0,
    completed: 3,
  });
});

test('a rejected task does not block later tasks', async () => {
  const clock = fakeClock();
  const limiter = new RateLimiter({ intervalMs: 400, ...clock });
  const first = limiter.run(async () => { throw new Error('boom'); });
  const second = limiter.run(async () => 'ok');

  await assert.rejects(first, /boom/);
  assert.equal(await second, 'ok');
  assert.equal(limiter.getStats().completed, 2);
});

test('postpone extends the next allowed start time', async () => {
  const clock = fakeClock();
  const limiter = new RateLimiter({ intervalMs: 400, ...clock });
  await limiter.run(async () => undefined);
  limiter.postpone(2000);
  let startedAt;
  await limiter.run(async () => { startedAt = clock.now(); });
  assert.equal(startedAt, 2000);
});
