import { registerPlugin } from '@capacitor/core';
import type { PardaisPipPlugin } from './definitions';
export * from './definitions';
export const PardaisPip = registerPlugin<PardaisPipPlugin>('PardaisPip');
