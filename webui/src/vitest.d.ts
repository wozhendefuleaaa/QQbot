/// <reference types="vitest/globals" />

// 让 TS 认识 @testing-library/jest-dom 的自定义匹配器。
// setup 里是运行时 expect.extend，类型要单独声明。
import type { TestingLibraryMatchers } from '@testing-library/jest-dom/matchers';

declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface Assertion<T = any> extends TestingLibraryMatchers<T, void> {}
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface AsymmetricMatchersContaining extends TestingLibraryMatchers<any, void> {}
}
