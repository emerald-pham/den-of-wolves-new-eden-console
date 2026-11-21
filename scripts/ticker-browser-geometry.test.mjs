import assert from 'node:assert/strict';
import test from 'node:test';
import { assessTickerGeometry } from './ticker-browser-geometry.mjs';
import * as tickerGeometry from './ticker-browser-geometry.mjs';

const frame = { left: 100, right: 200, width: 100 };
const initialPosition = {
  id: 'edge-group',
  left: frame.right,
  right: frame.right + 100,
  width: 100,
  frame,
  startX: frame.width,
  elapsed: 0,
};

function createSamples({
  visibleJumpAt = -1,
  startupCompositorDisplacement = 0,
  teleportAtStart = 0,
  reflowAt = -1,
  reflowJumpAt = -1,
  reflowJumpPx = 0,
  reflowJumpTrack = 'offscreen-group',
  reflowSecondJumpAt = -1,
  reflowSecondJumpPx = reflowJumpPx,
} = {}) {
  return Array.from({ length: 36 }, (_, sampleIndex) => {
    const frameIndex = sampleIndex + 1;
    const elapsed = frameIndex * (1_000 / 60);
    const edgeLeft = initialPosition.left + 0.8 - (48 * elapsed / 1_000) -
      (frameIndex === visibleJumpAt ? 8 : 0) -
      (frameIndex === 1 ? teleportAtStart : 0) +
      (frameIndex === 1 ? startupCompositorDisplacement : 0) +
      (frameIndex >= 2 && startupCompositorDisplacement > 0 ? 0.8 : 0);
    const startupLeft = 250 - (48 * Math.max(0, elapsed - (2 * 1_000 / 60)) / 1_000) +
      (reflowJumpTrack === 'offscreen-group' && reflowJumpAt >= 0 && sampleIndex >= reflowJumpAt
        ? reflowJumpPx
        : 0) +
      (reflowJumpTrack === 'offscreen-group' && reflowSecondJumpAt >= 0 && sampleIndex >= reflowSecondJumpAt
        ? reflowSecondJumpPx
        : 0);
    const edgeLeftWithReflow = edgeLeft +
      (reflowJumpTrack === 'edge-group' && reflowJumpAt >= 0 && sampleIndex >= reflowJumpAt
        ? reflowJumpPx
        : 0) +
      (reflowJumpTrack === 'edge-group' && reflowSecondJumpAt >= 0 && sampleIndex >= reflowSecondJumpAt
        ? reflowSecondJumpPx
        : 0);
    const visibleLeft = 150 - (48 * elapsed / 1_000) +
      (reflowJumpTrack === 'visible-group' && reflowJumpAt >= 0 && sampleIndex >= reflowJumpAt
        ? reflowJumpPx
        : 0) +
      (reflowJumpTrack === 'visible-group' && reflowSecondJumpAt >= 0 && sampleIndex >= reflowSecondJumpAt
        ? reflowSecondJumpPx
        : 0);
    const sampleFrame = reflowAt >= 0 && sampleIndex >= reflowAt
      ? { left: frame.left, right: frame.right - 10, width: frame.width - 10 }
      : frame;
    return {
      elapsed,
      frame: sampleFrame,
      groups: [
        { id: 'edge-group', left: edgeLeftWithReflow, right: edgeLeftWithReflow + 100, width: 100 },
        { id: 'offscreen-group', left: startupLeft, right: startupLeft + 100, width: 100 },
        ...(reflowJumpTrack === 'visible-group'
          ? [{ id: 'visible-group', left: visibleLeft, right: visibleLeft + 100, width: 100 }]
          : []),
      ],
    };
  });
}

function createInitialEdgeStartSamples(firstStep = 0.8, stationaryIntervals = 2, initialOffset = 0) {
  return Array.from({ length: 24 }, (_, sampleIndex) => {
    const elapsed = (sampleIndex + 1) * (1_000 / 60);
    const left = sampleIndex <= stationaryIntervals
      ? initialPosition.left + initialOffset
      : initialPosition.left + initialOffset - firstStep -
        ((sampleIndex - stationaryIntervals - 1) * 0.8);
    return {
      elapsed,
      frame,
      groups: [{ id: initialPosition.id, left, right: left + initialPosition.width, width: initialPosition.width }],
    };
  });
}

test('allows one offscreen first-frame compositor sample and checks entry motion', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createSamples({ startupCompositorDisplacement: 4.8 }),
  });

  assert.equal(result.initialEdgeValid, true);
  assert.equal(result.initialSampleEdgeValid, true);
  assert.equal(result.movedTowardViewport, true);
  assert.equal(result.entryTransitionObserved, true);
  assert.equal(result.ignoredOffscreenFirstFrameSamples, 1);
  assert.ok(result.ignoredMountDelayTracks.includes('offscreen-group'));
  assert.equal(result.speedStable, true);
});

test('rejects a speed jump during or after visible entry', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createSamples({ visibleJumpAt: 8 }),
  });

  assert.equal(result.entryTransitionObserved, true);
  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('constant-speed')));
});

function createAnimationClockEntrySamples(visibleJumpPx = 0, { startupWallGapMs = 30 } = {}) {
  return Array.from({ length: 24 }, (_, sampleIndex) => {
    const animationTimeMs = sampleIndex * (1_000 / 60);
    const elapsed = sampleIndex === 0
      ? 10
      : 10 + startupWallGapMs + ((sampleIndex - 1) * (1_000 / 60));
    const left = initialPosition.left - (48 * animationTimeMs / 1_000) -
      (sampleIndex === 1 ? visibleJumpPx : 0);
    return {
      elapsed,
      frame,
      groups: [{
        id: initialPosition.id,
        left,
        right: left + initialPosition.width,
        width: initialPosition.width,
        animationTimeMs,
      }],
    };
  });
}

function createOffscreenStartupGapSamples(firstLeft, secondLeft) {
  return Array.from({ length: 24 }, (_, sampleIndex) => {
    const animationTimeMs = sampleIndex * (1_000 / 60);
    const elapsed = sampleIndex === 0
      ? 10
      : 143.3 + ((sampleIndex - 1) * (1_000 / 60));
    const left = sampleIndex === 0
      ? firstLeft
      : secondLeft - ((sampleIndex - 1) * 0.8);
    return {
      elapsed,
      frame,
      groups: [{
        id: initialPosition.id,
        left,
        right: left + initialPosition.width,
        width: initialPosition.width,
        animationTimeMs,
      }],
    };
  });
}

function createReflowStartupClockSamples(firstAnimationTimeMs) {
  return Array.from({ length: 24 }, (_, sampleIndex) => {
    const elapsed = sampleIndex === 0
      ? 10
      : 143.3 + ((sampleIndex - 1) * (1_000 / 60));
    const left = sampleIndex === 0
      ? 205.5
      : 199.1 - ((sampleIndex - 1) * 0.8);
    const sampleFrame = sampleIndex === 0
      ? frame
      : { left: frame.left, right: frame.right - 10, width: frame.width - 10 };
    return {
      elapsed,
      frame: sampleFrame,
      groups: [{
        id: initialPosition.id,
        left,
        right: left + initialPosition.width,
        width: initialPosition.width,
        animationTimeMs: sampleIndex === 0
          ? firstAnimationTimeMs
          : 16.567 + ((sampleIndex - 1) * (1_000 / 60)),
      }],
    };
  });
}

function createMissingClockIdleStartSamples() {
  return Array.from({ length: 24 }, (_, sampleIndex) => {
    const left = sampleIndex <= 1
      ? initialPosition.left
      : initialPosition.left - 0.8 - ((sampleIndex - 2) * 0.8);
    const animationTimeMs = sampleIndex === 0
      ? null
      : (sampleIndex - 1) * (1_000 / 60);
    const elapsed = 10 + (sampleIndex * (1_000 / 60));
    return {
      elapsed,
      frame,
      groups: [{
        id: initialPosition.id,
        left,
        right: left + initialPosition.width,
        width: initialPosition.width,
        animationTimeMs,
      }],
    };
  });
}

function createMissingAfterClockStartsSamples() {
  return Array.from({ length: 24 }, (_, sampleIndex) => {
    const left = sampleIndex <= 3
      ? initialPosition.left
      : initialPosition.left - 0.8 - ((sampleIndex - 4) * 0.8);
    const animationTimeMs = sampleIndex === 2
      ? null
      : (sampleIndex + 1) * (1_000 / 60);
    const elapsed = 10 + (sampleIndex * (1_000 / 60));
    return {
      elapsed,
      frame,
      groups: [{
        id: initialPosition.id,
        left,
        right: left + initialPosition.width,
        width: initialPosition.width,
        animationTimeMs,
      }],
    };
  });
}

test('measures the offscreen-to-visible interval against the CSS animation clock', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createAnimationClockEntrySamples(),
    requireAnimationClock: true,
  });

  assert.equal(result.entryTransitionObserved, true);
  assert.equal(result.speedStable, true);
});

test('allows a long offscreen startup gap when position matches CSS animation time', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createAnimationClockEntrySamples(0, { startupWallGapMs: 133.3 }),
    requireAnimationClock: true,
  });

  assert.equal(result.initialSampleEdgeValid, true);
  assert.equal(result.entryTransitionObserved, true);
  assert.equal(result.speedStable, true);
});

test('rejects an out-of-range offscreen startup step despite a matching long rAF gap', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createOffscreenStartupGapSamples(204, 202),
    requireAnimationClock: true,
  });

  assert.equal(result.initialSampleEdgeValid, true);
  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('constant-speed')));
});

test('rejects an offscreen edge step outside CSS-clock speed during startup catch-up', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createOffscreenStartupGapSamples(201.5, 200),
    requireAnimationClock: true,
  });

  assert.equal(result.initialSampleEdgeValid, true);
  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('constant-speed')));
});

test('rejects a negative CSS clock during a bounded startup reflow', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createReflowStartupClockSamples(-0.1),
    requireAnimationClock: true,
  });

  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('animation currentTime')));
});

test('rejects nonfinite or missing CSS clock endpoints during moving reflow', () => {
  const nonfinite = createReflowStartupClockSamples(Number.POSITIVE_INFINITY);
  const missing = createReflowStartupClockSamples(null);
  const missingCurrent = createReflowStartupClockSamples(0);
  missingCurrent[1].groups[0].animationTimeMs = null;
  const negativeCurrent = createReflowStartupClockSamples(0);
  negativeCurrent[1].groups[0].animationTimeMs = -0.1;
  const nonfiniteCurrent = createReflowStartupClockSamples(0);
  nonfiniteCurrent[1].groups[0].animationTimeMs = Number.POSITIVE_INFINITY;

  for (const samples of [nonfinite, missing, missingCurrent, negativeCurrent, nonfiniteCurrent]) {
    const result = assessTickerGeometry({ initialPosition, samples, requireAnimationClock: true });
    assert.equal(result.speedStable, false);
    assert.ok(result.failures.some((failure) => failure.includes('animation currentTime')));
  }
});

test('allows a missing CSS clock only while stationary and offscreen before start', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createMissingClockIdleStartSamples(),
    requireAnimationClock: true,
  });

  assert.equal(result.movedTowardViewport, true);
  assert.equal(result.entryTransitionObserved, true);
  assert.equal(result.speedStable, true);
});

test('rejects a missing CSS clock after it has advanced while still offscreen', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createMissingAfterClockStartsSamples(),
    requireAnimationClock: true,
  });

  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('animation currentTime')));
});

test('rejects a visible movement jump during the long offscreen startup gap', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createAnimationClockEntrySamples(8, { startupWallGapMs: 133.3 }),
    requireAnimationClock: true,
  });

  assert.equal(result.initialSampleEdgeValid, true);
  assert.equal(result.entryTransitionObserved, true);
  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('constant-speed')));
});

test('rejects a second long rAF gap after the one offscreen startup catch-up', () => {
  const samples = createAnimationClockEntrySamples().map((sample, sampleIndex) => ({
    ...sample,
    elapsed: sample.elapsed + (sampleIndex >= 5 ? 133.3 : 0),
  }));
  const result = assessTickerGeometry({ initialPosition, samples, requireAnimationClock: true });

  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('discontinuous animation currentTime')));
});

test('rejects a visible entry jump that disagrees with the CSS animation clock', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createAnimationClockEntrySamples(8),
    requireAnimationClock: true,
  });

  assert.equal(result.entryTransitionObserved, true);
  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('constant-speed')));
});

test('fails closed on missing, negative, or discontinuous CSS animation time', () => {
  const missing = createAnimationClockEntrySamples();
  missing[1].groups[0].animationTimeMs = null;
  const negative = createAnimationClockEntrySamples();
  negative[1].groups[0].animationTimeMs = -1;
  const discontinuous = createAnimationClockEntrySamples();
  discontinuous[2].groups[0].animationTimeMs += 80;

  for (const samples of [missing, negative, discontinuous]) {
    const result = assessTickerGeometry({
      initialPosition,
      samples,
      requireAnimationClock: true,
    });
    assert.equal(result.speedStable, false);
    assert.ok(result.failures.some((failure) => failure.includes('animation currentTime')));
  }
});

test('allows one bounded offscreen currentTime rebase during measured frame reflow', () => {
  const samples = createSamples({ reflowAt: 3, reflowJumpAt: 4, reflowJumpPx: -1.6 })
    .map((sample, sampleIndex) => ({
      ...sample,
      groups: sample.groups.map((group) => ({
        ...group,
        animationTimeMs: sample.elapsed - (
          group.id === 'offscreen-group' && sampleIndex >= 4 ? 80 : 0
        ),
      })),
    }));
  const result = assessTickerGeometry({
    initialPosition,
    samples,
    requireAnimationClock: true,
  });

  assert.equal(result.speedStable, true);
});

test('allows one bounded offscreen correction in the changed-width interval', () => {
  const samples = createSamples({ reflowAt: 3, reflowJumpAt: 3, reflowJumpPx: -7.2 })
    .map((sample, sampleIndex) => ({
      ...sample,
      groups: sample.groups.map((group) => ({
        ...group,
        animationTimeMs: sample.elapsed + (
          group.id === 'offscreen-group' && sampleIndex >= 3 ? 150 : 0
        ),
      })),
    }));
  const result = assessTickerGeometry({
    initialPosition,
    samples,
    requireAnimationClock: true,
  });

  assert.equal(result.speedStable, true);
});

test('does not spend two offscreen correction waivers across both reflow intervals', () => {
  const samples = createSamples({
    reflowAt: 3,
    reflowJumpAt: 3,
    reflowJumpPx: -7.2,
    reflowSecondJumpAt: 4,
    reflowSecondJumpPx: -1.6,
  }).map((sample, sampleIndex) => ({
    ...sample,
    groups: sample.groups.map((group) => ({
      ...group,
      animationTimeMs: sample.elapsed + (
        group.id === 'offscreen-group' && sampleIndex === 3 ? 150 : 0
      ),
    })),
  }));
  const result = assessTickerGeometry({ initialPosition, samples, requireAnimationClock: true });

  assert.equal(result.speedStable, false);
  assert.equal(result.checkedVelocitySampleCount, 68, 'the first reflow interval should retain its valid animation-clock sample');
  assert.ok(result.failures.some((failure) => failure.includes('offscreen-group has missing, negative, or reset animation currentTime')));
});

test('does not waive a reflow correction while the physical group is visible', () => {
  const visibleStart = {
    id: 'visible-group',
    left: 150 - (48 * (1_000 / 60) / 1_000),
    right: 250 - (48 * (1_000 / 60) / 1_000),
    width: 100,
    frame,
    startX: 50,
  };
  const result = assessTickerGeometry({
    initialPosition,
    samples: createSamples({
      reflowAt: 3,
      reflowJumpAt: 3,
      reflowJumpPx: -1.6,
      reflowJumpTrack: 'visible-group',
    }),
    initialPositions: [initialPosition, visibleStart],
  });

  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('visible-group constant-speed')));
});

test('rejects a correction beyond the measured frame-width change in either reflow interval', () => {
  for (const reflowJumpAt of [3, 4]) {
    const result = assessTickerGeometry({
      initialPosition,
      samples: createSamples({ reflowAt: 3, reflowJumpAt, reflowJumpPx: -12 }),
    });

    assert.equal(result.speedStable, false);
    assert.ok(result.failures.some((failure) => failure.includes('offscreen-group constant-speed')));
  }
});

test('checks a non-anchor group speed after it enters the frame', () => {
  const secondStart = {
    id: 'second-group',
    left: 208,
    right: 308,
    width: 100,
    frame,
    startX: 208,
  };
  const samples = Array.from({ length: 24 }, (_, sampleIndex) => {
    const frameIndex = sampleIndex + 1;
    const elapsed = frameIndex * (1_000 / 60);
    const anchorLeft = initialPosition.left + 0.8 - (48 * elapsed / 1_000);
    const secondLeft = secondStart.left - (48 * elapsed / 1_000) - (frameIndex >= 14 ? 8 : 0);
    return {
      elapsed,
      frame,
      groups: [
        { id: 'edge-group', left: anchorLeft, right: anchorLeft + 100, width: 100 },
        { id: 'second-group', left: secondLeft, right: secondLeft + 100, width: 100 },
      ],
    };
  });
  const result = assessTickerGeometry({
    initialPosition,
    initialPositions: [initialPosition, secondStart],
    samples,
  });

  assert.equal(result.entryTransitionObserved, true);
  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('second-group constant-speed')));
});

test('rejects alternating adjacent-frame jumps hidden by a two-frame average', () => {
  const samples = Array.from({ length: 36 }, (_, sampleIndex) => {
    const elapsed = (sampleIndex + 1) * (1_000 / 60);
    const baseline = initialPosition.left - (48 * elapsed / 1_000);
    const left = sampleIndex === 0
      ? initialPosition.left
      : sampleIndex === 1
        ? baseline
        : baseline + (sampleIndex % 2 === 0 ? 4 : -4);
    return {
      elapsed,
      frame,
      groups: [{ id: initialPosition.id, left, right: left + 100, width: 100 }],
    };
  });
  const result = assessTickerGeometry({ initialPosition, samples });

  assert.equal(result.initialSampleEdgeValid, true);
  assert.equal(result.entryTransitionObserved, true);
  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('constant-speed')));
});

test('allows one sub-1.5px first motion sample at the offscreen edge after mount delay', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createInitialEdgeStartSamples(1.5, 2, 1.5),
  });

  assert.equal(result.entryTransitionObserved, true);
  assert.deepEqual(result.ignoredInitialEdgeStepTracks, [initialPosition.id]);
  assert.equal(result.speedStable, true);
});

test('rejects a larger first motion jump at the offscreen edge after mount delay', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createInitialEdgeStartSamples(8),
  });

  assert.equal(result.entryTransitionObserved, true);
  assert.deepEqual(result.ignoredInitialEdgeStepTracks, []);
  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('constant-speed')));
});

test('rejects an offscreen mount delay after the bounded startup window', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createInitialEdgeStartSamples(0.8, 4),
  });

  assert.equal(result.ignoredMountDelayTracks.includes(initialPosition.id), true);
  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('constant-speed sample 0.00px/s')));
});

test('does not excuse a stationary first interval after the track is visible', () => {
  const visibleFrame = { left: 0, right: 200, width: 200 };
  const visibleStart = {
    id: 'visible-mount-delay', left: 200, right: 300, width: 100,
    frame: visibleFrame, startX: 200,
  };
  const samples = Array.from({ length: 24 }, (_, sampleIndex) => {
    const elapsed = (sampleIndex + 1) * (1_000 / 60);
    const left = sampleIndex < 2 ? 197 : 197 - (48 * (elapsed - (2 * 1_000 / 60)) / 1_000);
    return {
      elapsed,
      frame: visibleFrame,
      groups: [{ id: visibleStart.id, left, right: left + 100, width: 100 }],
    };
  });
  const result = assessTickerGeometry({ initialPosition: visibleStart, samples });

  assert.deepEqual(result.ignoredMountDelayTracks, []);
  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('constant-speed')));
});

test('rejects a first compositor jump that crosses into the frame', () => {
  const samples = Array.from({ length: 24 }, (_, sampleIndex) => {
    const elapsed = (sampleIndex + 1) * (1_000 / 60);
    const left = sampleIndex === 0
      ? initialPosition.left + 6
      : sampleIndex === 1
        ? initialPosition.left - 2
        : initialPosition.left - 2 - (48 * (elapsed - (2 * 1_000 / 60)) / 1_000);
    return {
      elapsed,
      frame,
      groups: [{ id: initialPosition.id, left, right: left + 100, width: 100 }],
    };
  });
  const result = assessTickerGeometry({ initialPosition, samples });

  assert.equal(result.initialSampleEdgeValid, true);
  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('constant-speed')));
});

test('does not waive an initial step after the ticker has entered the frame', () => {
  const visibleFrame = { left: 0, right: 100, width: 100 };
  const visibleStart = {
    id: 'visible-first-step', left: 100, right: 200, width: 100,
    frame: visibleFrame, startX: 100,
  };
  const samples = Array.from({ length: 24 }, (_, sampleIndex) => {
    const elapsed = (sampleIndex + 1) * (1_000 / 60);
    const left = sampleIndex === 0
      ? 100
      : 98.5 - ((sampleIndex - 1) * 0.8);
    return {
      elapsed,
      frame: visibleFrame,
      groups: [{ id: visibleStart.id, left, right: left + 100, width: 100 }],
    };
  });
  const result = assessTickerGeometry({ initialPosition: visibleStart, samples });

  assert.equal(result.initialSampleEdgeValid, true);
  assert.equal(result.entryTransitionObserved, true);
  assert.equal(result.ignoredOffscreenFirstFrameSamples, 0);
  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('constant-speed')));
});

test('allows one offscreen correction frame after the initial container reflow', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createSamples({ reflowAt: 3, reflowJumpAt: 4, reflowJumpPx: -1.6 }),
  });

  assert.equal(result.speedStable, true);
  assert.equal(result.entryTransitionObserved, true);
});

test('rejects another offscreen jump after the container reflow settles', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createSamples({ reflowAt: 3, reflowJumpAt: 7, reflowJumpPx: -1.6 }),
  });

  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('constant-speed')));
});

test('rejects an offscreen teleport larger than the initial frame-width correction', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createSamples({ reflowAt: 3, reflowJumpAt: 4, reflowJumpPx: 500 }),
  });

  assert.equal(result.entryTransitionObserved, true);
  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => (
    failure.includes('offscreen-group constant-speed')
  )));
});

test('rejects a first actual rAF sample that teleported away from the expected offscreen edge', () => {
  const result = assessTickerGeometry({
    initialPosition,
    samples: createSamples({ teleportAtStart: 8 }),
  });

  assert.equal(result.initialEdgeValid, true);
  assert.equal(result.initialSampleEdgeValid, false);
  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('first actual rAF sample')));
});

test('fails closed when the physical track did not start at the offscreen edge', () => {
  const result = assessTickerGeometry({
    initialPosition: { ...initialPosition, left: initialPosition.left - 12, startX: frame.width - 12 },
    samples: createSamples(),
  });

  assert.equal(result.initialEdgeValid, false);
  assert.ok(result.failures.some((failure) => failure.includes('offscreen edge')));
});

test('requires actual rAF samples to show the offscreen-to-visible entry', () => {
  const teleportedSamples = Array.from({ length: 12 }, (_, sampleIndex) => {
    const elapsed = 1_000 + sampleIndex * (1_000 / 60);
    const left = 152 - sampleIndex * 0.8;
    return {
      elapsed,
      frame,
      groups: [{ id: 'edge-group', left, right: left + 100, width: 100 }],
    };
  });
  const result = assessTickerGeometry({ initialPosition, samples: teleportedSamples });

  assert.equal(result.initialEdgeValid, true);
  assert.equal(result.entryTransitionObserved, false);
  assert.ok(result.failures.some((failure) => failure.includes('entry transition')));
});

// Start-up frames recorded by CI on GitHub Free 2-vCPU runners (refs #500).
// Run 43687934479 (press/pending/normal/844x390/short-geometry) supplied the
// frame, group widths, starts, the first three rAF timestamps and the 0.014 ms
// clock start. Run 44671150141 (press/*/normal/844x390/initial-geometry)
// supplied the unpositioned first frame: both groups at the track origin with
// width 1342.3125 and currentTime -0.05 ms. Later samples continue at the
// observed 48 px/s on the CSS clock.
const ciFrame = { left: 0, right: 350.421875, width: 350.421875 };
const ciGroupWidth = 988;
const ciStarts = [
  { id: 'ci-group-0', startX: 350.421875 },
  { id: 'ci-group-1', startX: 1338.421875 },
].map((start) => ({
  ...start,
  left: start.startX,
  right: start.startX + ciGroupWidth,
  width: ciGroupWidth,
  frame: ciFrame,
  elapsed: 0,
}));
const ciSpeedPxPerMs = 48 / 1_000;

function ciPositionedSample(elapsed, animationTimeMs) {
  const offset = ciSpeedPxPerMs * Math.max(0, animationTimeMs);
  return {
    elapsed,
    frame: ciFrame,
    groups: ciStarts.map((start) => ({
      id: start.id,
      left: start.left - offset,
      right: start.right - offset,
      width: ciGroupWidth,
      animationTimeMs,
    })),
  };
}

function ciUnpositionedSample(elapsed) {
  return {
    elapsed,
    frame: ciFrame,
    groups: ciStarts.map((start) => ({
      id: start.id,
      left: 0,
      right: 1342.3125,
      width: 1342.3125,
      animationTimeMs: -0.04999999994614868,
    })),
  };
}

function createCiClockStartSamples({ startedClockMs = 0.014000000028602244 } = {}) {
  const samples = [ciPositionedSample(985.4, 0), ciPositionedSample(1052, 0)];
  for (let index = 0; index < 28; index += 1) {
    samples.push(ciPositionedSample(1085.4 + (index * 16.7), startedClockMs + (index * 16.7)));
  }
  return samples;
}

function createCiRunningSamples(firstElapsed = 985.4) {
  return Array.from({ length: 30 }, (_, index) => (
    ciPositionedSample(firstElapsed + (index * 16.7), index * 16.7)
  ));
}

function assessCiSamples(samples) {
  return assessTickerGeometry({
    initialPosition: ciStarts[0],
    initialPositions: ciStarts,
    samples,
    requireAnimationClock: true,
  });
}

test('accepts a CSS clock that starts from 0 by a fraction of a millisecond while idle at the offscreen edge', () => {
  const result = assessCiSamples(createCiClockStartSamples());

  assert.deepEqual(result.failures, []);
  assert.equal(result.entryTransitionObserved, true);
  assert.equal(result.speedStable, true);
});

test('still rejects a CSS clock that leaps past 1 ms while the track is idle at the offscreen edge', () => {
  const result = assessCiSamples(createCiClockStartSamples({ startedClockMs: 5 }));

  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('discontinuous animation currentTime')));
});

test('rejects a negative CSS clock while the groups are stacked at the track origin', () => {
  const samples = [ciUnpositionedSample(968.7), ...createCiRunningSamples()];

  const result = assessCiSamples(samples);
  assert.equal(result.speedStable, false);
  assert.ok(result.failures.some((failure) => failure.includes('animation currentTime')));
  assert.ok(tickerGeometry.findTickerGroupOverlaps(samples).length > 0);
});

test('reports positioned groups that overlap while the CSS clock runs', () => {
  const samples = createCiRunningSamples();
  const overlapping = samples[12].groups[1];
  Object.assign(overlapping, { left: 10, right: 10 + ciGroupWidth });

  const overlaps = tickerGeometry.findTickerGroupOverlaps(samples);
  assert.equal(overlaps.length, 1);
  assert.equal(overlaps[0].current.id, 'ci-group-0');
});

test('still reports unpositioned overlapping groups after start-up', () => {
  const afterClockStarted = createCiRunningSamples();
  afterClockStarted.splice(5, 0, ciUnpositionedSample(afterClockStarted[4].elapsed + 8));
  const beyondStartupBound = [
    ...[0, 1, 2, 3].map((index) => ciUnpositionedSample(900 + (index * 16.7))),
    ...createCiRunningSamples(),
  ];

  for (const samples of [afterClockStarted, beyondStartupBound]) {
    assert.ok(tickerGeometry.findTickerGroupOverlaps(samples).length > 0);
    assert.equal(assessCiSamples(samples).speedStable, false);
  }
});

function ciNegativeClockSample(elapsed, lefts) {
  return {
    elapsed,
    frame: ciFrame,
    groups: ciStarts.map((start, index) => ({
      id: start.id,
      left: lefts[index],
      right: lefts[index] + ciGroupWidth,
      width: ciGroupWidth,
      animationTimeMs: -0.04999999994614868,
    })),
  };
}

// Leading start-up frames with the given CSS clocks, each painted at the
// configured starts, followed by a running clock at the observed speed.
function createCiStartupOrderSamples(leadingClocks) {
  const samples = leadingClocks.map((clock, index) => ciPositionedSample(985.4 + (index * 16.7), clock));
  const lastElapsed = samples[samples.length - 1].elapsed;
  const lastClock = leadingClocks[leadingClocks.length - 1];
  for (let index = 1; index <= 28; index += 1) {
    samples.push(ciPositionedSample(lastElapsed + (index * 16.7), lastClock + (index * 16.7)));
  }
  return samples;
}

test('accepts a CSS clock just below 0 at the configured starts during start-up', () => {
  const result = assessCiSamples(createCiStartupOrderSamples([0, 0, -0.04999999994614868]));

  assert.deepEqual(result.failures, []);
  assert.equal(result.speedStable, true);
});

test('rejects a start-up CSS clock below -1 ms or away from the configured starts', () => {
  const belowBound = createCiStartupOrderSamples([0, 0, -1.5]);
  const awayFromStarts = [ciNegativeClockSample(968.7, [0, 100]), ...createCiRunningSamples()];

  for (const samples of [belowBound, awayFromStarts]) {
    const result = assessCiSamples(samples);
    assert.equal(result.speedStable, false);
    assert.ok(result.failures.some((failure) => failure.includes('animation currentTime')));
  }
});

test('rejects a CSS clock that is still waiting to start after the third start-up interval', () => {
  const lateNegative = createCiStartupOrderSamples([0, 0, 0, 0, 0, -0.04999999994614868]);
  const lateStart = createCiStartupOrderSamples([0, 0, 0, 0, 0, 0.014000000028602244]);

  for (const samples of [lateNegative, lateStart]) {
    assert.equal(assessCiSamples(samples).speedStable, false);
  }
});

test('reports a leading negative-clock frame whose groups overlap away from the track origin', () => {
  const samples = [ciNegativeClockSample(968.7, [0, 100]), ...createCiRunningSamples()];

  assert.ok(tickerGeometry.findTickerGroupOverlaps(samples).length > 0);
});

function summarySample(elapsed, groups) {
  return {
    elapsed,
    frame: { left: 0, right: 390, width: 390 },
    groups: groups.map(([id, animationTimeMs, left]) => ({
      id,
      messageId: 'message',
      left,
      right: left + 200,
      width: 200,
      animationTimeMs,
      top: 0,
      bottom: 28,
      copyIds: [`${id}:0`],
    })),
  };
}

test('summarises a failed constant-track case with its first three samples before the snapshot', () => {
  const snapshot = {
    samples: [
      summarySample(1000.123, [['a', 0, 390], ['b', null, 812.46]]),
      summarySample(1016.79, [['a', 16.7, 389.2], ['b', -0.077, 812.46]]),
      summarySample(1033.45, [['a', 33.3, 388.4]]),
      summarySample(1050.12, [['a', 50, 387.6]]),
    ],
    motionAssessment: {
      failures: [
        'initial group did not move toward the viewport',
        'track a has discontinuous animation currentTime',
      ],
    },
  };

  assert.equal(tickerGeometry.formatTickerGeometryFailureSummary({
    label: 'press/ready/normal/390x844/initial-geometry',
    kind: 'track',
    snapshot,
  }), [
    'Ticker geometry failure summary',
    'case: press/ready/normal/390x844/initial-geometry',
    'kind: track (initial group did not move toward the viewport; track a has discontinuous animation currentTime)',
    'sample 1: elapsed 1000.1ms, frame 390.0px, a t=0.0ms x=390.0px, b t=n/a x=812.5px',
    'sample 2: elapsed 1016.8ms, frame 390.0px, a t=16.7ms x=389.2px, b t=-0.1ms x=812.5px',
    'sample 3: elapsed 1033.5ms, frame 390.0px, a t=33.3ms x=388.4px',
  ].join('\n'));
});

test('summarises an overlap case and says when no samples were recorded', () => {
  assert.equal(tickerGeometry.formatTickerGeometryFailureSummary({
    label: 'press/ready/normal/844x390/initial-geometry',
    kind: 'overlap',
    snapshot: { samples: [] },
  }), [
    'Ticker geometry failure summary',
    'case: press/ready/normal/844x390/initial-geometry',
    'kind: overlap',
    'samples: none recorded',
  ].join('\n'));
});

test('summarises a held-start paint failure from the held clock positions', () => {
  const held = {
    groupCount: 2,
    positions: [
      { id: 'a', currentTime: -120.54, left: 390, startX: 390 },
      { id: 'b', currentTime: null, left: 700.04, startX: 650 },
    ],
  };
  assert.equal(tickerGeometry.formatTickerGeometryFailureSummary({
    label: 'press/ready/normal/390x844/held-start',
    kind: 'held-start',
    snapshot: tickerGeometry.heldStartSummarySnapshot(held),
  }), [
    'Ticker geometry failure summary',
    'case: press/ready/normal/390x844/held-start',
    'kind: held-start',
    'sample 1: elapsed n/a, frame n/a, a t=-120.5ms x=390.0px, b t=n/a x=700.0px',
  ].join('\n'));
});

test('summarises a lifecycle failure from its first three sampled rows', () => {
  const row = (elapsed, left) => ({ elapsed, frameLeft: 10, frameRight: 400, groups: [{ id: 'x', messageId: 'press', left, right: left + 300 }] });
  const result = { rows: [row(0, 400), row(16.66, 399.2), row(33.33, 398.4), row(50, 397.6)] };
  assert.equal(tickerGeometry.formatTickerGeometryFailureSummary({
    label: 'lifecycle/press-to-red-alert',
    kind: 'exits',
    detail: 'target did not prove 2 complete left exits',
    snapshot: tickerGeometry.lifecycleSummarySnapshot(result),
  }), [
    'Ticker geometry failure summary',
    'case: lifecycle/press-to-red-alert',
    'kind: exits (target did not prove 2 complete left exits)',
    'sample 1: elapsed 0.0ms, frame 390.0px, x t=n/a x=400.0px',
    'sample 2: elapsed 16.7ms, frame 390.0px, x t=n/a x=399.2px',
    'sample 3: elapsed 33.3ms, frame 390.0px, x t=n/a x=398.4px',
  ].join('\n'));
});

test('summarises a sampling error or a moving reduced-motion ticker with no samples', () => {
  assert.equal(tickerGeometry.formatTickerGeometryFailureSummary({
    label: 'press/ready/normal/390x844/initial-geometry',
    kind: 'error',
    detail: 'ticker frame missing',
    snapshot: { reduced: false, error: 'ticker frame missing' },
  }), [
    'Ticker geometry failure summary',
    'case: press/ready/normal/390x844/initial-geometry',
    'kind: error (ticker frame missing)',
    'samples: none recorded',
  ].join('\n'));
  assert.equal(tickerGeometry.formatTickerGeometryFailureSummary({
    label: 'press/ready/reduced/390x844/initial-geometry',
    kind: 'reduced-motion',
    snapshot: { reduced: true, stationary: false },
  }), [
    'Ticker geometry failure summary',
    'case: press/ready/reduced/390x844/initial-geometry',
    'kind: reduced-motion',
    'samples: none recorded',
  ].join('\n'));
});
