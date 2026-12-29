## `formations`

Path: `formations.types[]`

Defines formation types, their icons, and stat multipliers.

## Formation fields

Each formation is an object with:

- **`id`** (string, required): formation identifier (e.g. `"column"`).
- **`title`** (string, optional): display title. If provided, may be merged into i18n as `formation.<id>`.
- **`icon`** (string, optional): icon shown in UI: an image URL (`.svg`, `.png`, ...; relative URLs are resolved against the resource pack) or an emoji / short string.
- **`multipliers`** (object, optional): stat multipliers applied while the formation is active.
- **`tags`** (string array, optional): `cant_attack` (no attacks while moving), `cant_move` (the unit leaves the formation before it moves).
- **`params`** (object, optional): `changeMinutes` (game minutes to enter or leave, 1 by default; the formation applies from the start, its recovery bonus after the setup) and `fatigueRecoveryMult` (does not stack with an environment bonus, the larger one applies).

## `multipliers`

Supported stat keys:

- `damage`
- `takeDamageMod`
- `speed`
- `attackRange`
- `visionRange`

Values must be numeric; non-numeric values are ignored.

## Example

```json
{
  "formations": {
    "types": [
      { "id": "default", "title": "Default", "multipliers": {} },
      { "id": "column", "title": "Column", "icon": "/assets/icons/formation/column.svg", "multipliers": { "takeDamageMod": 16.0 } }
    ]
  }
}
```

