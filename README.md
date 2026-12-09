# Snowflake Vibes

A small drawing app for experimenting with symmetry by drawing snowflakes.

**▶ Play it here: [gabe2010.github.io/SnowflakeDrawing](https://gabe2010.github.io/SnowflakeDrawing/)**

> **Made with AI:** every line of code in this project was written by AI
> ([Claude Code](https://claude.com/claude-code))

- 2–9 arms of rotational symmetry, with optional mirroring
- Round pen (pressure-sensitive with Apple Pencil / stylus) and eraser
- Square canvas of any size from 128 to 4096 px; the drawing is stored as
  vector strokes, so changing size re-renders it sharply
- Undo / redo (Clear can be undone too), PNG export, autosave in the browser
- **3D print**: turns the snowflake into an STL (50 mm across, 2.5 mm thick, with an
  8 mm hanging ring (5.5 mm hole) centred at the top) for earrings or tree decorations, with a
  3D preview. Only the largest connected piece is kept, and lines thinner than
  1 mm are widened to 1 mm so they print strongly.
- Asks you to name your snowflake when saving; the name becomes the file name

## Running

The finished app is a plain static website (HTML, CSS and JavaScript) and runs
in any modern browser. It is hosted on GitHub Pages and rebuilt automatically on
every push to `main` (see `.github/workflows/deploy.yml`), so you only need to
install anything if you want to work on the code.

### Developing locally

Needs [Node.js](https://nodejs.org) 20 or newer.

```sh
npm install
npm run dev      # dev server; also reachable from an iPad on the same Wi-Fi
npm run build    # production build into dist/
```

## Keyboard

| Key | Action |
| --- | --- |
| ⌘/Ctrl Z, ⇧⌘/Ctrl Z | Undo, redo |
| ⌘/Ctrl S | Save PNG |
| P / E | Pen / eraser |
| [ / ] | Smaller / bigger pen |
| 2–9 | Number of arms |
| M / G | Toggle mirror / guides |

## Code map

- `src/main.ts`: UI wiring, pointer input, persistence, export
- `src/render.ts`: stroke outlines (perfect-freehand) and the symmetry transforms
- `src/history.ts`: undo/redo
- `src/types.ts`: data model
- `src/name.ts`: "Name your snowflake" dialog used when saving
- `src/model/geometry.ts`: strokes → 2D printable outline (clipper2-ts), ring placement
- `src/model/mesh.ts`: outline → extruded triangle mesh
- `src/model/viewer.ts`: 3D preview dialog (three.js) and STL download
