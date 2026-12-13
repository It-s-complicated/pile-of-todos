# Styling Guidelines

## Tailwind CSS

- Tailwind CSS v4 with `@tailwindcss/vite` plugin
- Use `@theme` directive in style.css for custom colors
- All styling via utility classes in templates
- No CSS files in components directory. Styles utilities can't express
  (keyframes, the customizable `.week-select` picker) live in
  `src/style.css`.

## Validation

- Todo labels: 1 to 500 characters after trimming, any text (links and
  Unicode included). The server enforces this in
  `src/lib/todo-mutation-intent.ts`; forms mirror it with `maxlength` and `todoLabelSchema`.

## Fonts

- Fraunces (headlines) and Atkinson Hyperlegible Next (body) load from
  Google Fonts via `<link>` tags in `src/Document.tsx`.
