import { expect, afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import * as matchers from '@testing-library/jest-dom/matchers';

// 显式 extend。直接 import '@testing-library/jest-dom/vitest' 在本仓库的
// workspace 依赖布局下拿不到同一个 expect 实例，会报 Invalid Chai property。
expect.extend(matchers);

afterEach(() => {
  cleanup();
});
