# Known Issues (Phase 0)

- **Leverage risk card** sometimes shows "계산 대기 중" – likely due to missing ATR/stop‑loss data propagation.
- **Field name mismatches** between `leverageEngine.js` and UI rendering.
- **Potential re‑connection gaps** in WebSocket handling.

These items are referenced in `audit-report.md` and will be addressed in later phases (Phase 2 for WebSocket reconnection, Phase 1 for UI data binding adjustments, etc.).
