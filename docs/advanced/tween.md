---
title: Tween & Animation
description: Declarative value interpolation for smooth animations.
---

# Tween & Animation

Tweens are the standard way to animate numeric values, vectors, and colors in GWEN. Instead of manually managing animation state, you declare a start value, end value, and duration—the engine handles interpolation and applies an easing curve.

## The Basics

Create a tween inside a system using `useTween()`:

```ts
import { useTween } from '@gwenjs/core/tween'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

export const FadeSystem = defineSystem(() => {
  const opacity = useTween<number>({
    duration: 0.5,
    easing: 'easeInOut',
  })

  onUpdate(() => {
    // opacity.value updates automatically each frame
    mesh.material.opacity = opacity.value

    // Start the tween when a condition is met
    if (shouldFade && !opacity.playing) {
      opacity.play({ from: 1, to: 0 })
    }
  })
})
```

The tween automatically interpolates between `from` and `to` over `duration` seconds. The `easing` function shapes the curve—in this case, `easeInOut` starts slow, speeds up in the middle, then slows again.

### Available Easings

GWEN includes standard easing functions:

| Easing | Curve | Use Case |
|---|---|---|
| `linear` | Constant speed | UI transitions, steady motion |
| `easeIn` | Slow start | Focused emphasis |
| `easeOut` | Slow end | Natural decay |
| `easeInOut` | Slow start and end | Smooth UI animations |
| `easeInBack` | Slight overshoot at start | Bouncy entrances |
| `easeOutBack` | Slight overshoot at end | Bouncy exits |
| `easeInBounce` | Bouncy start | Impact effects |
| `easeOutBounce` | Bouncy end | Landing effects |

You can also provide a custom easing function: `(t: number) => number` where `t` ranges from 0 to 1.

## Sequencing Animations

`useSequence` chains tweens, timed waits and functions into a single ordered sequence. Useful for intro animations, cutscenes, or any multi-step flow:

```typescript
import { useTween, useSequence } from '@gwenjs/core/tween'
import { defineSystem } from '@gwenjs/core/system'
import { onStart } from '@gwenjs/core/actor'

export const IntroSystem = defineSystem(() => {
  const fadeIn  = useTween<number>({ duration: 0.4, easing: 'easeOutQuad' })
  const moveUp  = useTween<number>({ duration: 0.6, easing: 'easeInOutCubic' })
  const fadeOut = useTween<number>({ duration: 0.3, easing: 'easeInQuad' })

  const seq = useSequence([
    { tween: fadeIn,  from: 0,   to: 1   },  // fade in
    { wait: 0.5 },                             // hold for 0.5s
    { tween: moveUp,  from: 0,   to: -80 },  // move up
    { tween: fadeOut, from: 1,   to: 0   },  // fade out
  ])

  onStart(() => {
    seq.play()
    seq.onComplete(() => console.log('intro done'))
  })
})
```

Each step type:
- `{ tween: TweenHandle, from: T, to: T }` — plays the tween and advances when complete
- `{ wait: number }` — waits `wait` seconds; `{ wait: 0 }` waits for the next update

A step may also be a function, called with no argument. Nothing starts before `play()`. `play()` restarts from the first step and `reset()` stops, also from a step or `onComplete`. `pause()` stops too: there is no resume. A step that calls `play()` with no wait or tween before it restarts on the next update. A step that throws stops the sequence.

With `{ repeat: true }` the first step follows the last one, and `onComplete` runs at the end of each cycle. A cycle that takes no game time runs once per update. The time past the end of a wait counts for the next wait, so a long pattern does not drift. A tween step ends that leftover: a wait after a tween step counts from the update that ends the tween. [Time and Pause](/essentials/time-and-pause#steps-in-order) shows a full pattern.

### Sequence API

| Method | Description |
|---|---|
| `seq.play()` | Start from step 0 (restarts if already playing) |
| `seq.pause()` | Stop at the active step (no resume) |
| `seq.reset()` | Stop and go back to step 0 |
| `seq.onComplete(cb)` | Register a callback fired when all steps finish, at each cycle with `repeat` |

::: warning
Register `onComplete` on the sequence, not on individual tween handles. Calling `seq.play()` clears `onComplete` callbacks on the tween handles internally.
:::

## Chaining Tweens

Queue multiple segments with `.to()`:

```ts
import { useTween } from '@gwenjs/core/tween'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

const AnimationSystem = defineSystem(() => {
  const position = useTween<Vec2>({ duration: 0.2 })

  onUpdate(() => {
    if (shouldStartAnimation && !position.playing) {
      position
        .play({ from: { x: 0, y: 0 }, to: { x: 100, y: 50 } })
        .to({ value: { x: 100, y: 100 }, duration: 0.3 })
        .to({ value: { x: 0, y: 100 }, duration: 0.2 })
    }
  })
})
```

Each call to `.to()` queues a follow-up animation. When the current segment finishes, the next automatically begins.

### Controlling Playback

```ts
const tween = useTween<number>({ duration: 1 })

onUpdate(() => {
  if (someCondition) {
    tween.pause()  // Freeze at current value
  } else {
    tween.play({ from: 0, to: 1 })  // Resume or start
  }

  if (otherCondition) {
    tween.reset()  // Stop and reset to initial state
  }
})
```

### Callbacks

Listen for animation milestones:

```ts
const scale = useTween<number>({ duration: 0.3 })

scale.onComplete(() => {
  console.log('Scale animation finished')
  actor.togglePhase()
})

scale.onLoop(() => {
  console.log('Looped iteration started')
})
```

### Looping and Yoyo

Repeat animations indefinitely or reverse them:

```ts
import { useTween } from '@gwenjs/core/tween'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

const BobbingSystem = defineSystem(() => {
  const bobbing = useTween<number>({
    duration: 1,
    loop: true,
    yoyo: true,  // Reverse direction after each cycle
  })

  onUpdate(() => {
    if (!bobbing.playing) {
      bobbing.play({ from: 0, to: 1 })
    }
  })
})
```

With `loop: true` and `yoyo: true`, the tween bounces back and forth: 0 → 1 → 0 → 1, etc.

## In Practice

### Enemy Spawn-In Animation

Enemies scale from 0 to 1 over 0.2 seconds when spawned:

```ts
import { usePrefab } from '@gwenjs/core/actor'
import { useEngine } from '@gwenjs/core'
import { useTween } from '@gwenjs/core/tween'
import { defineSystem, onUpdate } from '@gwenjs/core/system'
import { Scale } from './components'
import { EnemyPrefab } from './prefabs'

export const EnemySpawnSystem = defineSystem(() => {
  const engine = useEngine()
  const scale = useTween<number>({ duration: 0.2, easing: 'easeOut' })
  const enemies = usePrefab(EnemyPrefab)

  onUpdate(() => {
    if (shouldSpawns) {
      // `EnemyPrefab` has an `init` that takes `{ x, y }`
      const id = enemies.spawn({ x: 100, y: 100 })
      if (!scale.playing) {
        scale.play({ from: 0, to: 1 })
      }
      engine.addComponent(id, Scale, { x: scale.value, y: scale.value })
    }
  })
})
```

### UI Fade-In

Fade a dialog panel in when a scene starts:

```ts
import { useTween } from '@gwenjs/core/tween'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

export const DialogSystem = defineSystem(() => {
  const alpha = useTween<number>({ duration: 0.4, easing: 'easeIn' })

  onUpdate(() => {
    if (!alpha.playing) {
      alpha.play({ from: 0, to: 1 })
    }
    
    dialogPanel.opacity = alpha.value
  })
})
```

## Deep Dive

### Tween pool

A tween occupies a slot. When it finishes, the slot can be reused. The default exhaustion policy is `grow`, which allocates more slots when every slot is already claimed.

### Cancellation

If you need to stop a tween early, call `reset()`. The slot is not released automatically—future work will add lifecycle hooks to handle cleanup.

### In the build

The tween runtime ships only with a game that can run a tween: a module uses `useTween` or `useSequence`, reaches the `tween:manager` service (or may, in a call the build cannot read), or the config lists the tween module in `modules`. An easing alone does not count. `features: { tweens: true }` keeps the runtime in every build. `features: { tweens: false }` leaves it out: `useTween`, `useSequence` or the listed module then fail the build, and a service reach only warns. See [Build Flags](/advanced/build-flags).

## API Summary

| Function | Description |
|---|---|
| `useTween<T>(options)` | Create a tween inside a system; returns a `TweenHandle<T>`, or `null` if a `drop` pool is exhausted |
| `useSequence(steps, options?)` | Chain tweens, `{ wait }` and function steps in order; returns a `SequenceHandle` with `play`, `pause`, `reset`, `onComplete` |
| `tween.play(segment)` | Start animation from `from` to `to` over `duration` |
| `tween.pause()` | Freeze at current value (don't reset) |
| `tween.reset()` | Stop and reset to initial state |
| `tween.to(segment)` | Queue a follow-up animation |
| `tween.onComplete(cb)` | Called when the current segment finishes |
| `tween.onLoop(cb)` | Called each time `loop: true` cycles |
| `tween.value` | Current interpolated value (read-only) |
| `tween.playing` | Whether animation is active (read-only) |

## Next Steps

- **[Physics](/physics/physics2d-composables)** — Animate physics bodies with constraints.
- **[Scenes](/essentials/scenes)** — Learn to coordinate animations across multiple actors.
- **[Debug Mode](/advanced/debug-mode)** — Visualize tween timing in the profiler.
