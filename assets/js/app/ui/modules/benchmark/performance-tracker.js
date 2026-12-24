/**
 * @fileoverview Rolling frame-time statistics for the live benchmark panel.
 *
 * This module is intentionally independent of the optional report, analyzer,
 * GPU-timer, and synthetic-generator graph in `dev/benchmark.js`. A live
 * renderer must be able to activate measurement without asking its busy main
 * thread to parse every developer-only benchmark facility first.
 *
 * @module app/ui/modules/benchmark/performance-tracker
 */

/**
 * Performance Statistics Tracker
 *
 * Tracks frame timing statistics using a circular buffer for O(1) insertions.
 * Provides comprehensive metrics including percentiles, jank detection,
 * standard deviation, and performance budget tracking.
 */
const OVER_BUDGET_FLAG = 1;
const JANK_FLAG = 2;

export class PerformanceTracker {
  /**
   * @param {Object} options - Configuration options
   * @param {number} options.maxSamples - Maximum samples to keep (default: 120)
   * @param {number} options.targetFrameTime - Target frame time in ms for budget tracking (default: 16.67 for 60fps)
   * @param {number} options.jankThreshold - Multiplier for detecting jank frames (default: 1.5x average)
   * @param {number} options.warmupFrames - Number of initial frames to skip (default: 3)
   */
  constructor(options = {}) {
    this.maxSamples = options.maxSamples ?? 120;
    this.targetFrameTime = options.targetFrameTime ?? 16.67; // 60fps target
    this.jankThreshold = options.jankThreshold ?? 1.5;
    this.warmupFrames = options.warmupFrames ?? 3;

    // Circular buffer for O(1) insertions
    this._buffer = new Float64Array(this.maxSamples);
    // Per-sample jank / over-budget flags, so the window counts can drop a
    // sample's contribution when it is evicted with its frame time.
    this._flags = new Uint8Array(this.maxSamples);
    this._head = 0;
    this._count = 0;

    // Frame tracking
    this.lastTime = 0;
    this.running = false;
    this._paused = false;
    this._frameNumber = 0;
    this._warmupComplete = false;

    // Cumulative stats (for efficiency)
    this._sum = 0;
    this._sumSquares = 0;
    this._min = Infinity;
    this._max = -Infinity;

    // Jank tracking (counts cover the same rolling window as the samples)
    this._jankFrames = 0;
    this._consecutiveJanks = 0;
    this._maxConsecutiveJanks = 0;

    // Budget tracking
    this._overBudgetFrames = 0;

    // Historical snapshots for trend analysis
    this._history = [];
    this._historyMaxSize = 60; // Keep last 60 snapshots
    this._lastSnapshotTime = 0;
    this._snapshotInterval = 1000; // Snapshot every 1 second
  }

  /**
   * Start tracking frames
   */
  start() {
    this.reset();
    this.lastTime = performance.now();
    this.running = true;
  }

  /**
   * Reset all statistics
   */
  reset() {
    this._buffer.fill(0);
    this._flags.fill(0);
    this._head = 0;
    this._count = 0;
    this._sum = 0;
    this._sumSquares = 0;
    this._min = Infinity;
    this._max = -Infinity;
    this._frameNumber = 0;
    this._warmupComplete = false;
    this._paused = false;
    this._jankFrames = 0;
    this._consecutiveJanks = 0;
    this._maxConsecutiveJanks = 0;
    this._overBudgetFrames = 0;
    this._history = [];
    this._lastSnapshotTime = 0;
  }

  /**
   * Record a frame and return current statistics
   * @param {{drawn?: boolean}} [frame] - `drawn` false: the viewer left this
   *   animation frame undrawn (`getFrameScheduleState().rested`), so it is
   *   part of the next one's time
   * @returns {Object|null} Current statistics or null if not running
   */
  recordFrame({ drawn = true } = {}) {
    if (!this.running) return null;
    if (this._paused || !drawn) return this.getStats();

    const now = performance.now();
    const frameTime = now - this.lastTime;
    this.lastTime = now;
    this._frameNumber++;

    // Skip warmup frames (usually have initialization overhead)
    if (this._frameNumber <= this.warmupFrames) {
      return this.getStats();
    }
    this._warmupComplete = true;

    // Only finite, positive browser-rendered intervals are measurements.
    // Slow visible frames remain truthful measurements at any duration.
    if (!Number.isFinite(frameTime) || frameTime < 0.1) {
      return this.getStats();
    }

    // Calculate jank threshold BEFORE adding the current frame
    // This prevents the current frame from affecting its own jank detection
    const prevCount = this._count;
    const prevAvg = prevCount > 0 ? this._sum / prevCount : this.targetFrameTime;
    const jankThreshold = prevAvg * this.jankThreshold;

    const isOverBudget = frameTime > this.targetFrameTime;
    // Detect jank using the previous average (before this frame was added)
    const isJank = frameTime > jankThreshold;

    // Add to circular buffer; the window counts follow the samples in it.
    this._addSample(
      frameTime,
      (isOverBudget ? OVER_BUDGET_FLAG : 0) | (isJank ? JANK_FLAG : 0)
    );

    if (isJank) {
      this._consecutiveJanks++;
      this._maxConsecutiveJanks = Math.max(this._maxConsecutiveJanks, this._consecutiveJanks);
    } else {
      this._consecutiveJanks = 0;
    }

    // Take periodic snapshots for trend analysis
    if (now - this._lastSnapshotTime > this._snapshotInterval && this._count >= 10) {
      this._takeSnapshot(now);
    }

    return this.getStats();
  }

  /**
   * Pause without discarding collected measurements.
   *
   * Call this when rendering is suspended, such as while the document is
   * hidden, so the suspension interval is not reported as frame time.
   */
  pause() {
    if (!this.running) return;
    this._paused = true;
  }

  /**
   * Resume after a suspension without recording the elapsed suspension gap.
   */
  resume() {
    if (!this.running || !this._paused) return;
    this.lastTime = performance.now();
    this._paused = false;
  }

  /**
   * Add a sample to the circular buffer
   * @private
   */
  _addSample(frameTime, flags) {
    // Track if we need to recalculate min/max
    let needsMinMaxRecalc = false;

    // Remove oldest value from cumulative stats if buffer is full
    if (this._count === this.maxSamples) {
      const oldValue = this._buffer[this._head];
      this._sum -= oldValue;
      this._sumSquares -= oldValue * oldValue;
      const oldFlags = this._flags[this._head];
      if (oldFlags & OVER_BUDGET_FLAG) this._overBudgetFrames--;
      if (oldFlags & JANK_FLAG) this._jankFrames--;

      // If we're removing the current min or max, we need to recalculate
      // Use small epsilon for floating point comparison
      if (Math.abs(oldValue - this._min) < 0.001 || Math.abs(oldValue - this._max) < 0.001) {
        needsMinMaxRecalc = true;
      }
    } else {
      this._count++;
    }

    // Add new value
    this._buffer[this._head] = frameTime;
    this._flags[this._head] = flags;
    if (flags & OVER_BUDGET_FLAG) this._overBudgetFrames++;
    if (flags & JANK_FLAG) this._jankFrames++;
    this._head = (this._head + 1) % this.maxSamples;

    // Update cumulative stats
    this._sum += frameTime;
    this._sumSquares += frameTime * frameTime;

    // Recalculate min/max if needed, otherwise just update incrementally
    if (needsMinMaxRecalc) {
      this._recalculateMinMax();
    } else {
      if (frameTime < this._min) this._min = frameTime;
      if (frameTime > this._max) this._max = frameTime;
    }
  }

  /**
   * Recalculate min/max from current buffer contents
   * @private
   */
  _recalculateMinMax() {
    this._min = Infinity;
    this._max = -Infinity;

    const start = this._count === this.maxSamples ? this._head : 0;
    for (let i = 0; i < this._count; i++) {
      const value = this._buffer[(start + i) % this.maxSamples];
      if (value < this._min) this._min = value;
      if (value > this._max) this._max = value;
    }
  }

  /**
   * Get all samples as a sorted array
   * @private
   */
  _getSortedSamples() {
    const samples = [];
    const start = this._count === this.maxSamples ? this._head : 0;
    for (let i = 0; i < this._count; i++) {
      samples.push(this._buffer[(start + i) % this.maxSamples]);
    }
    return samples.sort((a, b) => a - b);
  }

  /**
   * Take a snapshot for trend analysis
   * @private
   */
  _takeSnapshot(now) {
    const stats = this.getStats();
    this._history.push({
      timestamp: now,
      fps: stats.fps,
      avgFrameTime: stats.avgFrameTime,
      p95FrameTime: stats.p95FrameTime,
      jankPercent: stats.jankPercent
    });

    // Trim history
    if (this._history.length > this._historyMaxSize) {
      this._history.shift();
    }

    this._lastSnapshotTime = now;
  }

  /**
   * Stop tracking
   */
  stop() {
    this.running = false;
    this._paused = false;
  }

  /**
   * Get comprehensive statistics (all values as numbers for consistency)
   * @returns {Object} Statistics object
   */
  getStats() {
    if (this._count === 0) {
      return {
        fps: 0,
        avgFrameTime: 0,
        minFrameTime: 0,
        maxFrameTime: 0,
        medianFrameTime: 0,
        p95FrameTime: 0,
        p99FrameTime: 0,
        stdDev: 0,
        variance: 0,
        samples: 0,
        jankFrames: 0,
        jankPercent: 0,
        maxConsecutiveJanks: 0,
        overBudgetFrames: 0,
        overBudgetPercent: 0,
        budgetMs: this.targetFrameTime,
        warmupComplete: this._warmupComplete
      };
    }

    const sorted = this._getSortedSamples();
    const avg = this._sum / this._count;

    // Calculate standard deviation
    const variance = (this._sumSquares / this._count) - (avg * avg);
    const stdDev = Math.sqrt(Math.max(0, variance));

    // Recalculate accurate min/max from samples
    const min = sorted[0];
    const max = sorted[sorted.length - 1];

    // Percentiles
    const p50Idx = Math.floor(sorted.length * 0.50);
    const p95Idx = Math.floor(sorted.length * 0.95);
    const p99Idx = Math.floor(sorted.length * 0.99);

    return {
      // Primary metrics (all numbers)
      fps: Math.round(1000 / avg),
      avgFrameTime: avg,
      minFrameTime: min,
      maxFrameTime: max,
      medianFrameTime: sorted[p50Idx] ?? 0,
      p95FrameTime: sorted[p95Idx] ?? max,
      p99FrameTime: sorted[p99Idx] ?? max,

      // Statistical measures
      stdDev: stdDev,
      variance: variance,

      // Sample info
      samples: this._count,
      warmupComplete: this._warmupComplete,

      // Jank metrics
      jankFrames: this._jankFrames,
      jankPercent: this._count > 0 ? (this._jankFrames / this._count) * 100 : 0,
      maxConsecutiveJanks: this._maxConsecutiveJanks,

      // Budget metrics
      overBudgetFrames: this._overBudgetFrames,
      overBudgetPercent: this._count > 0 ? (this._overBudgetFrames / this._count) * 100 : 0,
      budgetMs: this.targetFrameTime,

      // Trend data
      history: this._history.length > 0 ? this._history : null
    };
  }
}
