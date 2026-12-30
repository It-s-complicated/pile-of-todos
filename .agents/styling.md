# Styling Guidelines

## Tailwind CSS

- Tailwind CSS v4 with `@tailwindcss/vite` plugin
- Use `@theme` directive in style.css for custom colors
- All styling via utility classes in templates
- No CSS files in components directory. Styles utilities can't express
  (keyframes, the customizable `.week-select` picker) live in
  `src/style.css`.

## Validation

- Browser todo labels: 1 to 500 characters after trimming, any text (links and
  Unicode included). The server enforces this in
  `src/lib/todo-mutation-intent.ts`; the composer (`src/components/NewTodoForm.tsx`)
  validates on submit with `todoLabelSchema` without `maxlength` so shared text
  over 500 characters stays editable, inline edits (`src/components/TodoItem.tsx`)
  use `maxlength={500}`, and `src/lib/todo-store.ts` enforces 1 to 500 characters.
- MCP limits supplied labels to 250 characters. Updates that omit the label
  must still work on existing longer todos.

## Fonts

- Fraunces (headlines) and Atkinson Hyperlegible Next (body) load from
  Google Fonts via `<link>` tags in `src/Document.tsx`.
