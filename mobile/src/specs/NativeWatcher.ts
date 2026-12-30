import type { CodegenTypes, TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export type LensInfo = { key: string; label: string; front: boolean; degrees: number };

/** What the native side measured in one picture. The picture itself stays on the native side. */
export type FaceEvent = {
  t: number;
  face: boolean;
  light: number;
  earL: number;
  earR: number;
  mouth: number;
  camYaw: number;
  /** The face model's own scores, 0 to 1. lookDown is only reported, for tuning. */
  blink: number;
  lookDown: number;
  /** Milliseconds spent finding the face in this picture. */
  took: number;
  r: ReadonlyArray<number>;
};
export type StoppedEvent = { reason: string };

export interface Spec extends TurboModule {
  lenses(): Promise<ReadonlyArray<LensInfo>>;
  start(key: string): Promise<string>;
  stop(): void;
  alarm(kind: number): void;
  speak(text: string): void;
  chime(): void;
  readonly onFace: CodegenTypes.EventEmitter<FaceEvent>;
  readonly onStopped: CodegenTypes.EventEmitter<StoppedEvent>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('Watcher');
