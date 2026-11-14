import { useId, type JSX } from "react";
import { buttonClass } from "../shared/utils.ts";

/**
 * The button on top, the preview's rows at the bottom, the status between them taking the
 * height left: a status of any length moves neither the button nor the rows. Every row is
 * always there, "..." until a preview for this draft exists.
 */
export function ActionLayout({
  action,
  disabled,
  isDone,
  onAction,
  message,
  maturity = "...",
  fee = "...",
  cellSpace = "...",
}: Readonly<{
  action: string;
  disabled: boolean;
  isDone: boolean;
  onAction?: () => void;
  message: string;
  maturity?: string;
  fee?: string;
  cellSpace?: string;
}>): JSX.Element {
  const messageId = useId();
  const hasMessage = message !== "";

  return (
    <span className="grid h-full w-full min-w-0 grid-rows-[auto_1fr_auto] gap-y-2 sm:py-2">
      <Progress isDone={isDone}>
        <button
          className={`${buttonClass} px-2 sm:px-8`}
          onClick={onAction}
          disabled={disabled}
          aria-describedby={hasMessage ? messageId : undefined}
        >
          {action}
        </button>
      </Progress>
      <span
        id={messageId}
        aria-live="polite"
        className="flex max-w-full items-center justify-center px-3 text-center text-sm leading-tight break-words text-ickb-muted"
      >
        {message}
      </span>
      {/* Label on the left, value on the right: the values share one right edge, so their
          units line up. The labels give way first, a value is never cut. */}
      <dl className="mx-auto grid w-full max-w-md grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 px-1 leading-relaxed">
        <PreviewRow label="Ready:" value={maturity} />
        <PreviewRow label="Fee:" value={fee} />
        <PreviewRow label="Cell space:" value={cellSpace}>
          returned when collected
        </PreviewRow>
      </dl>
    </span>
  );
}

/**
 * A preview row. A note, if any, says what the label means on its own line under the row,
 * in the form's small word style: beside the label it wrapped in a phone's narrow column.
 */
function PreviewRow({
  label,
  value,
  children,
}: Readonly<{ label: string; value: string; children?: string }>): JSX.Element {
  return (
    <>
      <dt className="font-bold tracking-wider text-ickb-text">{label}</dt>
      <dd className="text-right whitespace-nowrap tabular-nums">{value}</dd>
      {children === undefined ? undefined : (
        <dd className="col-span-2 -mt-1 text-xs leading-tight font-medium text-ickb-muted">
          {children}
        </dd>
      )}
    </>
  );
}

function Progress({
  children,
  isDone,
}: Readonly<{
  children: React.ReactNode;
  isDone: boolean;
}>): JSX.Element {
  return (
    <span className="flex w-full flex-col">
      <span className="pb-1">{children}</span>
      <span
        className={`flex h-1.5 w-full flex-row overflow-hidden rounded-full bg-ickb-action/10 ${isDone ? "invisible" : ""}`}
      >
        {Array.from({ length: 21 }, (_, index) => (
          <span
            className="size-full animate-pulse bg-ickb-action/80 [animation-duration:6s] motion-reduce:animate-none"
            key={index}
            style={{ animationDelay: `${String((index - 20) * 0.15)}s` }}
          />
        ))}
      </span>
    </span>
  );
}
