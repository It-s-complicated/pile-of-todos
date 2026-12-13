export default function Logo() {
  return (
    <div
      class="shrink-0 font-headline leading-none max-[23rem]:hidden"
      role="img"
      aria-label='The logo for "Pile of Todos"'
    >
      <p class="mb-1 text-3xl font-extrabold text-primary trim-both-cap-alphabetic">Pile</p>
      <p class="flex items-baseline justify-center gap-1 text-[0.48rem] font-semibold tracking-label text-on-surface-variant">
        <span class="trim-both-cap-alphabetic">of</span>
        <span class="text-[0.62rem] tracking-label text-primary trim-both-cap-alphabetic">
          Todos
        </span>
      </p>
    </div>
  )
}
