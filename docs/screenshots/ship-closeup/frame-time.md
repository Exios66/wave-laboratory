# Ship close-up: frame time under SwiftShader

Median of three 40 s windows per run, runs in the order this branch, base, base, this branch. Base is the head of `claude/hero-water`. High and Ultra runs measure Tasks 1–7 (High) and Tasks 1–8 (Ultra and eight ships); Task 8 changes only Cinematic.

| Quality           | View           | This branch (fps)         | Base (fps)                | Frame time | Limit |
| ----------------- | -------------- | ------------------------- | ------------------------- | ---------- | ----- |
| High              | Bridge         | 0.926, 1.063 (mean 0.994) | 0.985, 0.975 (mean 0.980) | -1.5%      | +25%  |
| High              | Follow         | 0.893, 0.893 (mean 0.893) | 0.932, 0.970 (mean 0.951) | +6.5%      | +25%  |
| High              | Astern (orbit) | 0.829, 0.833 (mean 0.831) | 0.949, 0.957 (mean 0.953) | +14.7%     | +25%  |
| Ultra             | Bridge         | 0.486, 0.539 (mean 0.512) | 0.475, 0.525 (mean 0.500) | -2.4%      | +50%  |
| Ultra             | Follow         | 0.508, 0.521 (mean 0.514) | 0.494, 0.509 (mean 0.502) | -2.5%      | +50%  |
| Ultra             | Astern (orbit) | 0.461, 0.461 (mean 0.461) | 0.447, 0.488 (mean 0.468) | +1.4%      | +50%  |
| High, eight ships | Orbit          | 0.476, 0.466 (mean 0.471) | 0.461, 0.455 (mean 0.458) | -2.8%      | +25%  |

The Ultra and eight-ship differences are inside run-to-run noise: the two base runs at the Ultra Bridge differ by 10%. The clearest cost is the High astern view, where the dressed accommodation fills the frame (+14.7%).
