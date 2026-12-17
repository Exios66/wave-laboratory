import { describe, expectTypeOf, it } from 'vitest';
import type { CameraProbe } from '../sim/types';
import type { LabRendererApi } from './api';

describe('the renderer API', () => {
  it('hands the worker its camera probe with the crest focus for spray', () => {
    expectTypeOf<
      ReturnType<LabRendererApi['cameraProbePoint']>
    >().toEqualTypeOf<CameraProbe | null>();
  });
});
