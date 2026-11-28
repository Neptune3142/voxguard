import '@testing-library/jest-dom/vitest';

// jsdom lacks ResizeObserver (used by Recharts' ResponsiveContainer) and canvas.
class RO { observe() {} unobserve() {} disconnect() {} }
(globalThis as any).ResizeObserver = (globalThis as any).ResizeObserver ?? RO;
// jsdom has no canvas; drawing is a no-op in tests.
(HTMLCanvasElement.prototype as any).getContext = () => null;
