const defaultSleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

class RateLimiter {
  constructor({ intervalMs = 400, now = Date.now, sleep = defaultSleep } = {}) {
    if (!Number.isFinite(intervalMs) || intervalMs < 0) {
      throw new TypeError('intervalMs must be a non-negative finite number.');
    }
    this.intervalMs = intervalMs;
    this.now = now;
    this.sleep = sleep;
    this.tail = Promise.resolve();
    this.nextStartAt = 0;
    this.pending = 0;
    this.active = 0;
    this.completed = 0;
  }

  postpone(milliseconds) {
    if (!Number.isFinite(milliseconds) || milliseconds < 0) return;
    this.nextStartAt = Math.max(this.nextStartAt, this.now() + milliseconds);
  }

  run(task) {
    if (typeof task !== 'function') {
      return Promise.reject(new TypeError('task must be a function.'));
    }

    this.pending += 1;
    const result = this.tail.then(async () => {
      this.pending -= 1;
      const wait = Math.max(0, this.nextStartAt - this.now());
      if (wait > 0) await this.sleep(wait);

      this.active += 1;
      try {
        return await task();
      } finally {
        this.active -= 1;
        this.completed += 1;
        this.nextStartAt = this.now() + this.intervalMs;
      }
    });

    // A rejected request must never block the queue behind it.
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }

  getStats() {
    return {
      intervalMs: this.intervalMs,
      maxRequestsPerSecond: this.intervalMs === 0 ? null : 1 / (this.intervalMs / 1000),
      pending: this.pending,
      active: this.active,
      completed: this.completed,
    };
  }
}

module.exports = { RateLimiter };
