import { For, Show, createMemo, createUniqueId } from 'solid-js'

import { getWeekOptions } from '@/lib/views'
import { parseWeekKey, sameWeek, weekKey, type Week } from '@/lib/weeks'

type WeekSelectProps = {
  value: Week | null
  onChange: (week: Week | null) => void
  currentWeek: Week
  class?: string
  disabled?: boolean
  helper?: string
  id?: string
  label?: string
  /** `compact` hides the label visually, for use inside a todo's actions. */
  variant?: 'compact' | 'full'
}

export default function WeekSelect(props: WeekSelectProps) {
  const generatedId = createUniqueId()
  const id = () => props.id ?? generatedId
  const compact = () => props.variant === 'compact'
  const currentWeek = createMemo(() => props.currentWeek, { equals: sameWeek })
  const selectedWeek = createMemo(() => props.value, { equals: sameWeek })
  const options = createMemo(() => getWeekOptions(currentWeek(), selectedWeek()))

  return (
    <div class={[compact() ? 'min-w-36' : 'w-full max-w-56', props.class]}>
      <label
        for={id()}
        class={[
          'mb-1.5 block text-tiny font-semibold tracking-label-wider text-on-surface-variant uppercase',
          { 'sr-only': compact() },
        ]}
      >
        {props.label ?? 'Week'}
      </label>
      <select
        id={id()}
        value={weekKey(selectedWeek())}
        disabled={props.disabled}
        class={[
          "week-select w-full cursor-pointer appearance-none rounded-2xl border border-outline-variant/10 bg-surface-container-highest bg-[url('data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23a8abb0%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpolyline%20points%3D%226%209%2012%2015%2018%209%22%3E%3C%2Fpolyline%3E%3C%2Fsvg%3E')] bg-size-[1rem] bg-position-[right_0.75rem_center] bg-no-repeat px-4 pr-10 text-on-surface transition-all duration-200 hover:border-outline-variant/20 focus:border-primary/40 focus:ring-2 focus:ring-primary/15 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60",
          compact() ? 'min-h-10 py-2 text-caption' : 'min-h-11 py-3 text-control',
        ]}
        onChange={(event) => {
          props.onChange(parseWeekKey(event.currentTarget.value))
        }}
      >
        <For each={options()} keyed={(option) => weekKey(option.value)}>
          {(option) => <option value={weekKey(option().value)}>{option().label}</option>}
        </For>
      </select>
      <Show when={props.helper}>
        {(helper) => <p class="mt-2 text-caption leading-5 text-on-surface-variant">{helper()}</p>}
      </Show>
    </div>
  )
}
