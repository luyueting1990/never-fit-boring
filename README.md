# Never Fit Boring

Measurement-aware virtual fitting room for vintage and secondhand fashion.
See the product concept (v0.1, Dec 2026) for the full plan.

## Status: Phase 1 — shared foundation

- `src/lib/measure.ts`: unit (in/cm) and flat/circumference normalization; profile and garment types
- `src/lib/fit.ts`: deterministic fit engine with ease per zone, stretch allowance, outerwear layering, fit preference, favorite-garment comparison, confidence and an explicit list of unknowns
- `src/lib/extract.ts`: free rule-based extraction from pasted listing text (P2P, waist, hips, length, shoulder, sleeve, inseam, rise, stretch, material). An LLM extractor can replace it later if it returns the same shape.
- `src/components/FittingRoom.tsx`: profile → garment → live fit report. The profile is stored in localStorage for now and moves to Supabase in the next step.

No paid APIs are used yet.

## Run

```bash
npm install
npm run dev     # http://localhost:3000
npm test        # fit engine + extraction tests
```

## Next

1. Supabase: auth, profiles, private photo upload
2. Try-on provider bake-off (FASHN vs alternatives) on real vintage garments
3. Points ledger (5 welcome points, server-side debits, refund on failed generation)
